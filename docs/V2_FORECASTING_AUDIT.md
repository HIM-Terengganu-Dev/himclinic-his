# HIM Clinic Inventory System — V2 Stock Forecasting Audit & Rebuild Plan

**Status:** Phase 1 Audit Complete (Ready for Phase 3 Review & Backtesting)  
**Date:** 2026-12-22  
**Author:** Hakim (Data & Forecasting Specialist — Team Alisya)  
**Target Accuracy (V2 Phase 3 Gate):** **≥ 90%** (`1 - WAPE` verified on rolling 30-day historical holdouts)  
**Scope:** Read-only code audit of V1 forecasting (`lib/db/queries_forecasting.ts`, `components/StockForecasting.tsx`, `app/api/forecasting/route.ts`, `lib/db/queries.ts`, `lib/db/connection.ts`, `app/api/webhooks/orders/route.ts`, `docs/DATABASE_SCHEMA.md`). No application code was modified.

---

## 1. Audit of Current Forecasting Logic (V1)

### 1.1 Exact Current Formulas & Data Sources

All V1 forecasting numbers come from a single database table: **`"his_db".stock_transactions`** joined to **`"his_db".single_skus`** (via `lib/db/queries_forecasting.ts:97-173`, exposed through `app/api/forecasting/route.ts:8-39`, rendered by `components/StockForecasting.tsx`).

| Metric | Current V1 Formula | Code Reference |
|---|---|---|
| **Current Stock Position** | Latest row per SKU from `stock_transactions` ordered by `created_at DESC, id DESC` (`in_warehouse_after`, `processing_after`, `pending_consult_after`, `pending_review_after`, `backorder_after`) | `lib/db/queries_forecasting.ts:97-112` |
| **Reserved Stock** | `processing + pendingConsult + pendingReview` | `lib/db/queries_forecasting.ts:204` |
| **Available Stock** | `max(0, inWarehouse - reservedStock)` | `lib/db/queries_forecasting.ts:205` |
| **Sales Volume (`sold_Nd`)** | `SUM(ABS(quantity_change))` where `transaction_type = 'order_nv_pending_pickup' AND quantity_change < 0` in `NOW() - INTERVAL 'N days'` | `lib/db/queries_forecasting.ts:115-128` |
| **Baseline Daily Velocity** | `rawVelocity = baseSalesInWindow / windowDays` (flat calendar-day average) | `lib/db/queries_forecasting.ts:210-215` |
| **Adjusted Daily Velocity** | `dailyVelocity = rawVelocity * (1 + growthRate)` | `lib/db/queries_forecasting.ts:216` |
| **7-Day Velocity & Trend** | `dailyVelocity7d = sold_7d / 7`; `trendRatio = dailyVelocity7d / rawVelocity` (`≥1.2` accelerating, `≤0.8` slowing) | `lib/db/queries_forecasting.ts:217-229` |
| **Days of Stock Left** | `availableForPurchase / dailyVelocity` (or `999` if velocity is 0 and stock > 0) | `lib/db/queries_forecasting.ts:232-247` |
| **Estimated Stockout Date** | `new Date(Date.now() + daysOfStockLeft * 86400000).toISOString()` (only if `< 365` days) | `lib/db/queries_forecasting.ts:239-242` |
| **Lead Time Demand (LTD)** | `ceil(dailyVelocity * leadTimeDays)` (global default `14`) | `lib/db/queries_forecasting.ts:91, 250` |
| **Safety Stock (SS)** | `ceil(dailyVelocity * bufferDays)` (global default `14`) | `lib/db/queries_forecasting.ts:92, 251` |
| **Reorder Point (ROP)** | `LTD + SS` | `lib/db/queries_forecasting.ts:252` |
| **Target Stock Level (S)** | `ceil(dailyVelocity * (leadTimeDays + cycleDays) + SS)` (default `cycleDays = 30`) | `lib/db/queries_forecasting.ts:93, 253` |
| **Recommended Order Qty** | `max(0, targetStockLevel - availableForPurchase)` | `lib/db/queries_forecasting.ts:254` |
| **Status Classification** | `inactive` (0 sold & 0 stock, or 0 velocity & >0 stock), `critical_stockout` (avail ≤ 0 or daysLeft ≤ leadTimeDays), `reorder_needed` (avail ≤ ROP), `overstocked` (daysLeft > 90), `healthy` (else) | `lib/db/queries_forecasting.ts:257-276` |

### 1.2 Concrete Bugs & Accuracy Gaps Found in Code

| # | Severity | Issue | Evidence (File & Lines) | Real-World Impact |
|---|---|---|---|---|
| **G1** | **Critical** | **Lookback window fallback bug** | `lib/db/queries_forecasting.ts:90, 209-215` | `windowDays` is clamped to `7..180`, but the `if/else` only maps `14`, `60`, and `90`. Passing `windowDays=7` or `45` or `120` silently uses `sold_30d` and divides by `windowDays` (`sold_30d / 7` = **4.29× overstated**; `sold_30d / 180` = **6× understated**). |
| **G2** | **Critical** | **Out-of-stock (OOS) zero-sales distortion** | `lib/db/queries_forecasting.ts:115-128, 215` | Divides `baseSalesInWindow / windowDays` across **all** calendar days even when `in_warehouse_after = 0` or `available_for_purchase = 0`. A SKU out of stock for 10 of 30 days looks **33% slower** than reality — causing repeated under-ordering ("stockout death spiral"). |
| **G3** | **High** | **No promo/campaign spike handling (flat SMA)** | `lib/db/queries_forecasting.ts:215-216` | Every day gets identical weight. A single 1-day promo/payday spike of 80 units on a 3 units/day SKU lifts the 30-day average to `5.67/day` (**+89% over-order**), tying up cash on excess stock. |
| **G4** | **High** | **No cold-start handling for new SKUs** | `lib/db/queries_forecasting.ts:124, 215` | `first_sold_at` is queried from PostgreSQL on line 124 and **never used**. A new SKU launched 5 days ago selling 15 units (true pace `3.0/day`) is divided by `30` days → **`0.5/day`** (6× too low). |
| **G5** | **High** | **Cancelled shipped orders & returns not netted** | `lib/db/queries_forecasting.ts:118-125` vs `app/api/webhooks/orders/route.ts:2527-2635` | `handleOrderCancellation` restores `in_warehouse` when an order was already in `nv-pending-pickup`. V1 forecasting sums all negative `order_nv_pending_pickup` rows without subtracting subsequent `order_cancelled` restorations (or `refund_return`). Cancelled dispatches inflate demand forever. |
| **G6** | **High** | **Case-sensitivity mismatch skips Combo/Single deductions** | `app/api/webhooks/orders/route.ts:125-126` vs `2169-2194` | `filterValidLineItems` validates SKUs **case-insensitively**, but `handleNvPendingPickup` looks them up with **case-sensitive** `singleSkuMap.has(sku)` / `comboSkuMap.has(sku)`. Any casing mismatch passes validation yet silently drops the deduction — causing missing sales in forecasting. |
| **G7** | **Medium** | **Single vs Combo demand is combined, but untagged** | `app/api/webhooks/orders/route.ts:2188-2205, 2389-2394` | Good news: `handleNvPendingPickup` already explodes Combo SKUs into component `single_skus` when writing `stock_transactions`. **Gap:** `details` JSONB does NOT record `isComboComponent` or `comboSku` (unlike `order_processing` at line 779), making it impossible to separate organic single-SKU demand from combo promo spikes. |
| **G8** | **Medium** | **Dispatch date lag (ignores in-flight orders)** | `lib/db/queries_forecasting.ts:118-125` | Using `order_nv_pending_pickup` counts units only when Ninja Van pickup is created, not when the customer ordered. During weekends or doctor consult queues, sudden spikes appear 2–4 days late in demand velocity. |
| **G9** | **Medium** | **Global lead time & flat buffer ignore demand volatility** | `lib/db/queries_forecasting.ts:91-92, 250-254` | One global `leadTimeDays=14` and `bufferDays=14` for every SKU. `safetyStock = dailyVelocity * bufferDays` ignores day-to-day demand variance (`σ`): steady SKUs get over-buffered, erratic SKUs get under-buffered. On-order PO quantities are also not subtracted. |
| **G10** | **Medium** | **Partial-day window & timezone inconsistency** | `lib/db/queries_forecasting.ts:118-125, 240-241`; `components/StockForecasting.tsx:1015` | `lib/db/connection.ts:30` sets `Asia/Kuala_Lumpur`, so `TO_CHAR` uses MYT. However, `NOW() - INTERVAL '30 days'` cuts mid-day (including incomplete today + partial day-30). On the frontend, `toLocaleDateString('en-MY', ...)` omits `timeZone: 'Asia/Kuala_Lumpur'`. |
| **G11** | **Low** | **No dummy SKU exclusion & no self-contained trend test** | `lib/db/queries_forecasting.ts:108-112, 226-228` | Does not filter out `LOWER(COALESCE(s.description, '')) = 'dummy sku'` (unlike `queries.ts:181, 549`). Also `trendRatio` compares `7d` against `30d` (which *includes* those same 7 days), dampening real acceleration/slowdown signals. |
| **G12** | **Critical (Trust)** | **No accuracy score or backtesting** | Entire V1 forecasting stack | Neither API nor UI computes or shows forecast accuracy (`1 - WAPE`), error in units (`MAE`), or over/under-forecast bias. Management has no proof the recommendations are ≥ 90% accurate. |

---

## 2. Proposed V2 Forecasting Model (Target: ≥ 90% Accuracy)

### 2.1 Design Principles (Practical for Pharmacy / Clinic Inventory)
- **Built directly on existing PostgreSQL** (`his_db.stock_transactions`) — no external ML server needed.
- **Easy to explain in plain English** to non-technical warehouse & admin staff.
- **Honest about uncertainty**: separates clean organic pace, spike capping, OOS days, and weekday patterns.

### 2.2 Step-by-Step Formula (Plain English)

1. **Build a Clean Daily Demand History (Full MYT Calendar Days)**
   - Use the last **90 completed days** in `Asia/Kuala_Lumpur` timezone (exclude today's partial day so velocity doesn't dip every morning).
   - For each SKU and each day `d`, compute **Net Units Sold (`y_d`)**:
     - Count `ABS(quantity_change)` from `order_nv_pending_pickup` (`quantity_change < 0`).
     - Subtract any `order_cancelled` rows where `quantity_change > 0` for the same SKU/order (or refunded returns recorded as `refund_return` tied to an order).
     - Exclude SKUs where `LOWER(COALESCE(description, '')) = 'dummy sku'`.
   - *(Note: Combo SKU orders are already exploded into component `single_skus` in `stock_transactions`, so summing by `single_sku` avoids double-counting.)*

2. **Detect & Exclude Out-of-Stock (OOS) Days**
   - Reconstruct end-of-day stock for every `(sku, day)` from the latest `stock_transactions` row on or before that day (carrying forward the prior day's balance if no transaction happened).
   - Mark day `d` as **In-Stock (`in_stock_d = 1`)** if:
     - `in_warehouse_eod > 0` AND (`available_eod > 0` OR `y_d > 0`).
   - Mark day `d` as **Out-of-Stock (`in_stock_d = 0`)** if:
     - `in_warehouse_eod <= 0` AND `y_d = 0` (zero sales simply because the shelf was empty).
   - Only **In-Stock** days enter the velocity calculation! If a SKU has **< 14 in-stock days** inside the last 30 days, automatically expand lookback to 60 or 90 days (collecting the most recent **30 in-stock days**).

3. **Separate Promo / Campaign Spikes Without Blinding Real Growth**
   - On the valid in-stock days, calculate the **Median (`M`)** and **IQR** (or MAD — Median Absolute Deviation).
   - Define the **normal upper ceiling** for a single day:
     - `upper_cap = max(M + 3 × MAD × 1.4826, M × 2.5, 2)`  
     - *(For slow-moving SKUs where `M = 0`, use `P90` of non-zero days × 2.)*
   - **Important distinction — Spike vs Real Growth:**
     - **One-off spike** (1–2 isolated days above `upper_cap`, e.g., TikTok Live / Payday): **cap** those days at `upper_cap` for baseline velocity so reorder points aren't inflated, and flag them in the UI as `"Promo spike detected on YYYY-MM-DD"`.
     - **Sustained growth** (**≥ 5 of the last 10 in-stock days** are above the prior 20-day upper band, or a marked campaign is active): do **NOT** cap them — treat it as a **genuine trend shift** and let recency weighting follow it upward!

4. **Recency-Weighted Baseline (EWMA / Weighted Moving Average)**
   - Give recent in-stock days more weight than older days using **Exponential Smoothing** (or tiered weights):
     - Last 14 in-stock days: **50%** weight
     - Days 15–30 (in-stock): **30%** weight
     - Days 31–60 (in-stock): **20%** weight
   - *Equivalently, Daily EWMA on clean capped in-stock days:*  
     `level_t = α × clean_y_t + (1 - α) × level_{t-1}` (tune `α` per SKU class during backtesting; typical starting point `α = 0.20` for fast movers, `0.10` for steady/slow movers).

5. **Day-of-Week (DOW) Adjustment**
   - Only apply DOW factors for SKUs with **≥ 56 in-stock days** and **≥ 30 units/month** (so low-volume SKUs don't get noisy multipliers).
   - For each weekday `w ∈ {Mon..Sun}`:
     - `dow_factor[w] = clamp(mean_clean_y(w) / overall_mean_clean_y, 0.70, 1.35)`
   - When summing the next `H` days of forecast demand (e.g., next 14 or 30 days), multiply each future calendar day's baseline `level` by its `dow_factor[w]`.

6. **Cold-Start Handling (New SKUs with < 30 Days of History)**
   - Measure `age_days` from `first_sold_at` (or SKU `created_at`) to yesterday (MYT).
   - **0–6 days old:** Label as `"New item — collecting data"`. Do **not** run full math blindly. Use:
     - `velocity = total_sold / max(1, in_stock_age_days)` blended with a conservative admin-editable initial estimate (default: 0 if none set, capped at manual threshold).
     - Recommend ordering using `max(manual_low_stock_threshold, ceil(velocity × (lead_time + 14)))`.
   - **7–29 days old:** Use **actual in-stock age days** as denominator (`in_stock_days_since_launch`), NOT `30`. Add a **+20% uncertainty buffer** on safety stock and display badge `"Early estimate (X days data)"`.
   - **≥ 30 in-stock days:** Full V2 model (EWMA + spike guard + DOW + empirical safety stock).

7. **Variability-Aware Safety Stock, ROP & Order Quantity**
   - Instead of a flat `velocity × 14`:
     - `demand_std_dev (σ_d)` = standard deviation of daily **clean in-stock** sales over the lookback window.
     - `z` = service-level factor (**1.65** for 95% in-stock target on fast/core meds; **1.28** for 90% on slow/non-critical items).
     - `safety_stock = ceil(z × σ_d × √lead_time_days)` *(with floor `ceil(daily_velocity × min_buffer_days)` so ultra-low-variance SKUs still carry a safe minimum buffer, default `min_buffer_days = 7`)*.
   - `lead_time_demand = ceil(sum of forecasted daily demand for next lead_time_days)`
   - `reorder_point (ROP) = lead_time_demand + safety_stock`
   - `target_stock (S) = ceil(sum of forecasted daily demand for next (lead_time_days + cycle_days)) + safety_stock`
   - `recommended_order_qty = max(0, target_stock - available_stock - on_order_qty)`  
     *(rounded up to `order_multiple` / carton size once added in DB).*

### 2.3 Reference SQL (Step 1 & 2: Clean Daily Spine + OOS Flags in MYT)

```sql
-- V2 Base CTE: Completed MYT calendar days (last 90 days, excluding today)
WITH params AS (
    SELECT
        (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kuala_Lumpur') - INTERVAL '90 days')::date AS start_date,
        (date_trunc('day', NOW() AT TIME ZONE 'Asia/Kuala_Lumpur') - INTERVAL '1 day')::date  AS end_date
),
active_skus AS (
    SELECT id, sku, name, low_stock_threshold, created_at
    FROM "his_db".single_skus
    WHERE COALESCE(hidden, false) = false
      AND LOWER(COALESCE(description, '')) <> 'dummy sku'
),
calendar AS (
    SELECT generate_series(p.start_date, p.end_date, INTERVAL '1 day')::date AS day_myt
    FROM params p
),
daily_tx AS (
    SELECT
        t.sku,
        (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date AS day_myt,
        -- Gross dispatched sales (Single + already-exploded Combo components)
        SUM(CASE
            WHEN t.transaction_type = 'order_nv_pending_pickup' AND t.quantity_change < 0
            THEN ABS(t.quantity_change)
            ELSE 0
        END)::int AS gross_sold,
        -- Net out cancellations that restored shipped in_warehouse stock
        SUM(CASE
            WHEN t.transaction_type = 'order_cancelled' AND t.quantity_change > 0
            THEN t.quantity_change
            ELSE 0
        END)::int AS cancelled_restored,
        -- End-of-day stock snapshots from latest tx on that MYT day
        (ARRAY_AGG(t.in_warehouse_after ORDER BY t.created_at DESC, t.id DESC))[1] AS eod_in_warehouse,
        (ARRAY_AGG(GREATEST(0, t.in_warehouse_after - t.processing_after - t.pending_consult_after - t.pending_review_after)
                   ORDER BY t.created_at DESC, t.id DESC))[1] AS eod_available
    FROM "his_db".stock_transactions t
    CROSS JOIN params p
    WHERE (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date BETWEEN p.start_date AND p.end_date
    GROUP BY t.sku, (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date
),
opening_balance AS (
    SELECT DISTINCT ON (t.sku)
        t.sku,
        t.in_warehouse_after AS opening_in_warehouse,
        GREATEST(0, t.in_warehouse_after - t.processing_after - t.pending_consult_after - t.pending_review_after) AS opening_available
    FROM "his_db".stock_transactions t
    CROSS JOIN params p
    WHERE (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date < p.start_date
    ORDER BY t.sku, t.created_at DESC, t.id DESC
),
spine AS (
    SELECT
        s.sku,
        c.day_myt,
        EXTRACT(ISODOW FROM c.day_myt)::int AS iso_dow,
        GREATEST(0, COALESCE(d.gross_sold, 0) - COALESCE(d.cancelled_restored, 0)) AS net_sold,
        -- Carry forward last known stock balance across days with zero transactions
        COALESCE(
            MAX(d.eod_in_warehouse) FILTER (WHERE d.eod_in_warehouse IS NOT NULL)
                OVER (PARTITION BY s.sku ORDER BY c.day_myt ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
            ob.opening_in_warehouse,
            0
        ) AS eod_in_warehouse,
        COALESCE(
            MAX(d.eod_available) FILTER (WHERE d.eod_available IS NOT NULL)
                OVER (PARTITION BY s.sku ORDER BY c.day_myt ROWS BETWEEN UNBOUNDED PRECEDING AND CURRENT ROW),
            ob.opening_available,
            0
        ) AS eod_available
    FROM active_skus s
    CROSS JOIN calendar c
    LEFT JOIN daily_tx d ON d.sku = s.sku AND d.day_myt = c.day_myt
    LEFT JOIN opening_balance ob ON ob.sku = s.sku
)
SELECT
    sku,
    day_myt,
    iso_dow,
    net_sold,
    eod_in_warehouse,
    eod_available,
    CASE
        WHEN eod_in_warehouse <= 0 AND net_sold = 0 THEN false
        ELSE true
    END AS is_in_stock_day
FROM spine
ORDER BY sku, day_myt;
```

> **Note:** In PostgreSQL, `MAX(...)` over a running frame would take the highest *historical* stock, not the *most recent* non-null row. In TypeScript (recommended for V2) simply iterate each SKU's sorted 90-day rows in `O(n)` and carry `lastInWarehouse` / `lastAvailable` forward — exact, fast, and zero risk of wrong carry-forward.

### 2.4 Accuracy Metric: `1 - WAPE` (Why NOT plain MAPE)

- **Why plain MAPE fails for clinics:** If a SKU sells **0 units** on a slow day or **1 unit** instead of **2**, MAPE either divides by zero (`∞`) or reports `100%` error — making a tiny ±1 unit miss look catastrophic.
- **Recommended primary metric — Portfolio & SKU Forecast Accuracy (`1 - WAPE`):**
  ```
  WAPE     = SUM(|Actual_30d - Forecast_30d|) / SUM(Actual_30d)
  Accuracy = max(0, (1 - WAPE) × 100%)
  ```
- **Supporting metrics (stored internally, shown in tooltip / details):**
  - **Bias** = `SUM(Forecast_30d - Actual_30d) / SUM(Actual_30d)`  
    *(Positive = ordering too much; Negative = ordering too little. Target: within **±5%**.)*
  - **MAE** = `AVG(|Actual_30d - Forecast_30d|)` *(average error in units per SKU per 30 days)*.
- **How to show it honestly in V2 UI (100% Easy English):**
  - Header badge: **`Forecast Accuracy: 92% (tested on last 90 days)`** (only show green `≥ 90%` when real backtest reaches ≥ 90%!).
  - Helper text: *"Based on past sales checks: for every 100 units sold, our forecast was within ~8 units."*
  - Per-SKU badge: **`High confidence`** (≥ 30 in-stock days, steady), **`Early estimate`** (7–29 days), **`Collecting data`** (< 7 days), or **`Promo spike adjusted`** (capped spike day detected).
  - Never hide a low score — if a volatile SKU scores `76%`, show **`76% — bumpy sales, extra buffer added`**.

---

## 3. Backtesting Plan (Proving ≥ 90% Accuracy Before Phase 3 Ships)

Before enabling the V2 Forecasting dashboard for staff, Danial/Hakim will run a read-only backtest script (`scripts/backtest_forecasting.ts`, to be created during Phase 3 implementation) against live read-only PostgreSQL data.

### 3.1 Rolling 30-Day Holdout Methodology
1. Pick **3 to 6 rolling cutoff dates** spaced 14–30 days apart (e.g., `T - 90d`, `T - 60d`, `T - 30d` — using only history that *actually existed* on or before each cutoff date `C`).
2. For each cutoff date `C`:
   - **Training set:** `C - 90 days` through `C - 1 day` (strictly no future leakage).
   - **Holdout (test) window:** `C` through `C + 29 days` (the next 30 real MYT days).
   - **Eligible SKU-windows:** Only evaluate SKU-windows where the SKU was **in stock for ≥ 25 of the 30 holdout days** (or scale actuals to in-stock days: `actual_30d_adj = (net_sold / in_stock_days) × 30` and report both raw & OOS-adjusted accuracy separately).
   - Run **both** models side-by-side:
     - **Baseline (V1):** flat 30-day SMA (`sold_30d / 30 × 30`).
     - **Candidate (V2):** OOS-excluded + Spike-capped + EWMA + DOW + cold-start rules.
3. **Compare Single vs Combo-Heavy SKUs:**
   - Tag every SKU by whether it appears in any `"his_db".combo_skus.components` JSONB array:
     - Group A: **Pure Single SKUs** (never part of a combo)
     - Group B: **Combo Component SKUs** (demand = direct single + combo bundle explosions)
   - Verify **Group B accuracy ≥ Group A tolerance** to prove combo explosion math is clean.

### 3.2 Pass / Fail Gate Criteria (Phase 3 Launch Gate)
| Check | Target Threshold | Action if Below Target |
|---|---|---|
| Overall Portfolio `1 - WAPE` (30-day rolling) | **≥ 90.0%** | Tune EWMA `α` and spike cap multiplier (`2.5×` vs `3.0×`), check missing combo/cancelled data |
| Forecast Bias (`(Forecast - Actual) / Actual`) | **Within ±5.0%** | Check whether `order_cancelled` or OOS days are skewing velocity |
| Improvement vs V1 Baseline | **V2 beats V1 by ≥ 3–5 percentage points** | Document per-SKU wins & regressions |
| Combo Component SKUs (`Group B`) `1 - WAPE` | **≥ 88.0%** (no systematic undercount) | Fix webhook casing bug (G6) & verify `combo_skus.components` JSONB integrity |
| Stockout-Adjusted SKUs | **No downward death-spiral** | Verify OOS day detection against manual stock take records |

### 3.3 Output Format of Backtest Report
The script will print & save a summary table (without modifying any DB rows):
- Rolling window date range (`YYYY-MM-DD → YYYY-MM-DD`)
- `V1 Accuracy (1 - WAPE)` vs `V2 Accuracy (1 - WAPE)`
- `V1 Bias` vs `V2 Bias`
- `V1 MAE (units)` vs `V2 MAE (units)`
- Top 10 highest-error SKUs with root-cause tags (`new_sku`, `promo_spike`, `stockout`, `low_volume`, `combo_component`)

---

## 4. Database & Query Readiness (Action List for Danial Before Phase 3)

### 4.1 Schema Drift & Data Integrity Caveats
1. **`docs/DATABASE_SCHEMA.md` is out of date vs production queries:**
   - `docs/DATABASE_SCHEMA.md:133-142` lists `wc_product_id` and omits `hidden`, `low_stock_threshold`, `email_alerts_enabled` — all actively used in `lib/db/queries.ts:145, 218-220, 246, 253` and `lib/db/queries_forecasting.ts:102, 110`.
   - `single_skus` uses `woocommerce_product_id` in code, not `wc_product_id`.
2. **Webhook case-sensitivity fix (recommended before Phase 3 backtest):**
   - `app/api/webhooks/orders/route.ts:2169-2194` (`handleNvPendingPickup`) should match SKUs case-insensitively just like `filterValidLineItems` (lines 125–126) so no order dispatch is silently skipped.
3. **Tag Combo Component Deductions in `order_nv_pending_pickup`:**
   - In `app/api/webhooks/orders/route.ts:2389-2394`, add `isComboComponent` and `comboSku` (or `breakdown: [{ sourceSku, isCombo, qty }]`) to `stock_transactions.details` so V2 can show **"Sold as Single: 40 | Sold via Combo: 18"**.
4. **Historical Cancellation Check:**
   - Verify whether `order_cancelled` transactions in production store positive `quantity_change` on `nv-pending-pickup` reversals, and confirm whether `refund_return` rows ever need to be excluded from sales (damaged/lost returns vs resaleable returns).

### 4.2 Recommended Indexes (Fast < 2s V2 Dashboard & Backtesting)
Current indexes listed in `docs/DATABASE_SCHEMA.md:62-65` are single-column only (`sku`, `created_at`, `(source_type, source_id)`). Add these two non-blocking indexes (`CREATE INDEX CONCURRENTLY`) before Phase 3:

```sql
-- 1. Speeds up DISTINCT ON (sku) latest stock balance & OOS reconstruction
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stock_tx_sku_created_id_desc
ON "his_db".stock_transactions (sku, created_at DESC, id DESC);

-- 2. Partial index covering only demand-relevant transactions for forecasting & backtests
CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_stock_tx_demand_created_sku
ON "his_db".stock_transactions (created_at DESC, sku)
WHERE transaction_type IN ('order_nv_pending_pickup', 'order_cancelled', 'refund_return');
```

### 4.3 Optional Columns / Tables to Prepare (Non-Breaking, Nullable Defaults)
These are **optional** upgrades — all can safely default to `NULL` / existing global settings so **V1 keeps working 100% unchanged**:

| Table | Column / New Table | Purpose | Default / Fallback |
|---|---|---|---|
| `single_skus` | `supplier_lead_time_days INTEGER` | Real per-SKU supplier delivery time | Falls back to global UI setting (`14` days) |
| `single_skus` | `service_level_z NUMERIC(3,2)` | Target in-stock rate (`1.65` = 95%, `1.28` = 90%) | Default `1.65` |
| `single_skus` | `moq INTEGER`, `order_multiple INTEGER` | Round recommended PO qty to supplier carton/MOQ | Default `1` |
| `single_skus` | `on_order_qty INTEGER` *(or new `purchase_orders` table)* | Subtract stock already ordered & in transit from PO recommendation | Default `0` |
| New table | `forecast_campaigns` (`id`, `name`, `start_date`, `end_date`, `skus TEXT[]`, `notes`) | Explicitly mark Payday / Raya / 11.11 / TikTok Live promos so spikes are separated cleanly | Auto-detection (Median + MAD) works even when empty |

---

## 5. Summary of Files Inspected
- `docs/V2_DESIGN_SPEC.md` (lines 1–127)
- `lib/db/queries_forecasting.ts` (lines 1–354 — full file)
- `components/StockForecasting.tsx` (lines 1–1368 — full file)
- `app/api/forecasting/route.ts` (lines 1–40 — full file)
- `lib/db/connection.ts` (lines 1–54 — full file)
- `docs/DATABASE_SCHEMA.md` (lines 1–296 — full file)
- `lib/db/queries.ts` (lines 1–2344 — full file)
- `lib/db/queries_low_stock.ts` (lines 1–139 — full file)
- `app/api/webhooks/orders/route.ts` (lines 1–800, 2116–2650)
