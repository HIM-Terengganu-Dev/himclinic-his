import { query } from '@/lib/db/connection';

export interface V2ForecastParams {
  leadTimeDays?: number; // Supplier turnaround (default 14)
  safetyDays?: number;   // Minimum safety stock buffer in days (default 7)
  cycleDays?: number;    // Order coverage cycle (default 30)
  surgePct?: number;     // Optional planned demand surge % (-50 to 200, default 0)
  windowDays?: number;   // Optional base lookback reference days (7 to 180, default 30)
}

export type V2ForecastStatus = 'order_now' | 'watch' | 'healthy' | 'overstocked' | 'inactive';
export type V2Confidence = 'high' | 'early' | 'collecting';

export interface V2ForecastItem {
  sku: string;
  name: string;
  isComboComponent: boolean;
  inWarehouse: number;
  reservedStock: number;
  availableForPurchase: number;
  sold30d: number;
  inStockDays30d: number;
  oosDays30d: number;
  inStockDaysTotal: number;
  dailyVelocity: number;
  rawAvgVelocity30d: number;
  daysOfStockLeft: number | null;
  estimatedStockoutDate: string | null;
  leadTimeDemand: number;
  safetyStock: number;
  reorderPoint: number;
  targetStockLevel: number;
  recommendedOrderQty: number;
  status: V2ForecastStatus;
  confidence: V2Confidence;
  spikeDetected: boolean;
  spikeCount: number;
  spikeDates: string[];
  sustainedGrowthDetected: boolean;
  dowApplied: boolean;
  accuracyPct: number | null; // 1 - WAPE for this SKU in holdout window (null if no holdout sales)
  holdoutActual30d: number | null;
  holdoutForecast30d: number | null;
  trend: 'up' | 'steady' | 'down' | 'new' | 'inactive';
  note: string;
}

export interface V2ForecastBacktest {
  overallAccuracyPct: number | null;
  wapePct: number | null;
  biasPct: number | null;
  maeUnits: number | null;
  holdoutDays: number;
  holdoutStartDate: string;
  holdoutEndDate: string;
  skuCount: number;
  totalActualUnits: number;
  totalForecastUnits: number;
  v1BaselineAccuracyPct: number | null;
  statusLabel: string;
}

export interface V2ForecastResponse {
  success: true;
  generatedAt: string;
  timezone: 'Asia/Kuala_Lumpur';
  params: {
    leadTimeDays: number;
    safetyDays: number;
    cycleDays: number;
    surgePct: number;
    windowDays: number;
  };
  summary: {
    totalSkus: number;
    orderNowCount: number;
    watchCount: number;
    healthyCount: number;
    overstockedCount: number;
    inactiveCount: number;
    totalUnitsToOrder: number;
    totalSold30d: number;
    spikeAdjustedCount: number;
  };
  backtest: V2ForecastBacktest;
  items: V2ForecastItem[];
}

interface DailyPoint {
  day: string;      // YYYY-MM-DD (MYT)
  isoDow: number;   // 1 (Mon) .. 7 (Sun)
  netSold: number;
  eodInWarehouse: number;
  eodAvailable: number;
  isInStock: boolean;
}

interface DailyTxAgg {
  day: string;
  grossSold: number;
  cancelledRestored: number;
  eodInWarehouse: number | null;
  eodAvailable: number | null;
}

const MYT_OFFSET_MS = 8 * 60 * 60 * 1000;
const DAY_MS = 86_400_000;
const HISTORY_DAYS = 150; // 90d+ train + 30d holdout + margin
const HOLDOUT_DAYS = 30;
const TRAIN_WINDOW_DAYS = 90;

function toMytDateStr(utcMs: number): string {
  const shifted = new Date(utcMs + MYT_OFFSET_MS);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getIsoDowFromDateStr(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number);
  const jsDay = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun..6=Sat
  return jsDay === 0 ? 7 : jsDay;
}

function addDaysToDateStr(dateStr: string, days: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const ms = Date.UTC(y, m - 1, d) + days * DAY_MS;
  const dt = new Date(ms);
  const ry = dt.getUTCFullYear();
  const rm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const rd = String(dt.getUTCDate()).padStart(2, '0');
  return `${ry}-${rm}-${rd}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function percentile(values: number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = (p / 100) * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const variance = values.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (values.length - 1);
  return Math.sqrt(variance);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function round1(n: number): number {
  return Math.round(n * 10) / 10;
}

interface ModelOutput {
  dailyVelocity: number;
  dailyStdDev: number;
  confidence: V2Confidence;
  spikeDetected: boolean;
  spikeCount: number;
  spikeDates: string[];
  sustainedGrowthDetected: boolean;
  dowApplied: boolean;
  dowFactors: Record<number, number>;
  inStockDaysTotal: number;
  forecastSumForRange: (startDateStr: string, numDays: number, surgeMultiplier: number) => number;
}

/**
 * Core V2 forecasting model operating purely on completed MYT daily points
 * ending at the last day of `history` (no future leakage).
 */
function fitV2Model(
  history: DailyPoint[],
  firstSoldDate: string | null,
  createdDate: string | null
): ModelOutput {
  const defaultDow: Record<number, number> = { 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 6: 1, 7: 1 };
  const lastDay = history.length > 0 ? history[history.length - 1].day : null;

  // Determine SKU age from first sale (or creation date if never sold)
  let ageDays = history.length;
  const origin = firstSoldDate || createdDate;
  if (origin && lastDay) {
    const originMs = Date.parse(origin + 'T00:00:00Z');
    const lastMs = Date.parse(lastDay + 'T00:00:00Z');
    if (!Number.isNaN(originMs) && !Number.isNaN(lastMs) && lastMs >= originMs) {
      ageDays = Math.floor((lastMs - originMs) / DAY_MS) + 1;
    }
  }

  // Only consider days from launch onward when computing cold-start metrics
  const relevantHistory =
    origin && ageDays < history.length ? history.filter((p) => p.day >= origin) : history;

  const inStockAll = relevantHistory.filter((p) => p.isInStock);
  const inStockRecent30 = relevantHistory.slice(-30).filter((p) => p.isInStock);

  // Use last 30 in-stock days if recent 30 calendar days had < 14 in-stock days (OOS expansion)
  const samplePool =
    inStockRecent30.length >= 14
      ? relevantHistory.slice(-TRAIN_WINDOW_DAYS).filter((p) => p.isInStock)
      : inStockAll.slice(-Math.max(30, inStockRecent30.length));

  const inStockDaysTotal = inStockAll.length;

  // Cold-start tier 1: 0-6 days of history
  if (inStockDaysTotal < 7) {
    const totalSold = inStockAll.reduce((s, p) => s + p.netSold, 0);
    const vel = inStockDaysTotal > 0 ? totalSold / inStockDaysTotal : 0;
    const sigma = stdDev(inStockAll.map((p) => p.netSold));
    return {
      dailyVelocity: vel,
      dailyStdDev: sigma,
      confidence: 'collecting',
      spikeDetected: false,
      spikeCount: 0,
      spikeDates: [],
      sustainedGrowthDetected: false,
      dowApplied: false,
      dowFactors: defaultDow,
      inStockDaysTotal,
      forecastSumForRange: (_s, numDays, mult) => vel * mult * numDays,
    };
  }

  // Cold-start tier 2: 7-29 in-stock days (actual in-stock age denominator, no forced /30)
  if (inStockDaysTotal < 30) {
    const vals = inStockAll.map((p) => p.netSold);
    const totalSold = vals.reduce((s, v) => s + v, 0);
    const vel = totalSold / inStockAll.length;
    const sigma = stdDev(vals);
    return {
      dailyVelocity: vel,
      dailyStdDev: sigma,
      confidence: 'early',
      spikeDetected: false,
      spikeCount: 0,
      spikeDates: [],
      sustainedGrowthDetected: false,
      dowApplied: false,
      dowFactors: defaultDow,
      inStockDaysTotal,
      forecastSumForRange: (_s, numDays, mult) => vel * mult * numDays,
    };
  }

  // Full V2 model (>= 30 in-stock days)
  const rawSales = samplePool.map((p) => p.netSold);
  const med = median(rawSales);
  const absDevs = rawSales.map((v) => Math.abs(v - med));
  const mad = median(absDevs);
  const nonZeroSales = rawSales.filter((v) => v > 0);
  const p90NonZero = nonZeroSales.length > 0 ? percentile(nonZeroSales, 90) : 0;

  // Normal single-day upper ceiling
  const upperCap =
    med > 0 ? Math.max(med + 3 * mad * 1.4826, med * 2.5, 2) : Math.max(p90NonZero * 2, 2);

  // Check for sustained growth trend (do NOT blind real growth as a promo spike)
  let sustainedGrowthDetected = false;
  if (samplePool.length >= 30) {
    const last10 = samplePool.slice(-10).map((p) => p.netSold);
    const prior20 = samplePool.slice(-30, -10).map((p) => p.netSold);
    const priorMed = median(prior20);
    const priorMad = median(prior20.map((v) => Math.abs(v - priorMed)));
    const priorBand = Math.max(priorMed + 1.5 * priorMad * 1.4826, priorMed * 1.5, 1);
    const priorMean = prior20.reduce((a, b) => a + b, 0) / prior20.length;
    const last10Mean = last10.reduce((a, b) => a + b, 0) / last10.length;
    const daysAbove = last10.filter((v) => v > priorBand).length;
    const nonZeroRecent = last10.filter((v) => v > 0).length;

    if (daysAbove >= 5 && nonZeroRecent >= 5 && last10Mean >= priorMean * 1.5) {
      sustainedGrowthDetected = true;
    }
  }

  // Cap isolated 1-2 day promo spikes unless sustained growth is underway
  const spikeDates: string[] = [];
  const cleanPoints = samplePool.map((p) => {
    const isSpike = !sustainedGrowthDetected && p.netSold > upperCap && p.netSold >= 3;
    if (isSpike) {
      spikeDates.push(p.day);
      return { ...p, cleanSold: upperCap };
    }
    return { ...p, cleanSold: p.netSold };
  });

  // Recency-weighted baseline (EWMA on clean in-stock days)
  const overallCleanMean =
    cleanPoints.reduce((s, p) => s + p.cleanSold, 0) / Math.max(1, cleanPoints.length);
  const alpha = overallCleanMean >= 1 ? 0.2 : 0.1;

  // Seed EWMA with mean of first min(14, len) points to prevent start-bias
  const seedLen = Math.min(14, cleanPoints.length);
  let ewmaLevel =
    cleanPoints.slice(0, seedLen).reduce((s, p) => s + p.cleanSold, 0) / Math.max(1, seedLen);
  for (let i = seedLen; i < cleanPoints.length; i++) {
    ewmaLevel = alpha * cleanPoints[i].cleanSold + (1 - alpha) * ewmaLevel;
  }

  // Day-of-Week (DOW) seasonality (only when >= 56 in-stock days and >= 30 units/month)
  const estMonthly = ewmaLevel * 30;
  let dowApplied = false;
  const dowFactors: Record<number, number> = { ...defaultDow };

  if (samplePool.length >= 56 && estMonthly >= 30 && overallCleanMean > 0) {
    const buckets: Record<number, number[]> = { 1: [], 2: [], 3: [], 4: [], 5: [], 6: [], 7: [] };
    for (const p of cleanPoints) {
      buckets[p.isoDow].push(p.cleanSold);
    }
    let hasAllDays = true;
    for (let d = 1; d <= 7; d++) {
      if (buckets[d].length < 4) {
        hasAllDays = false;
        break;
      }
    }
    if (hasAllDays) {
      dowApplied = true;
      for (let d = 1; d <= 7; d++) {
        const dayMean = buckets[d].reduce((a, b) => a + b, 0) / buckets[d].length;
        const ratio = dayMean / overallCleanMean;
        dowFactors[d] = Math.max(0.7, Math.min(1.35, ratio));
      }
    }
  }

  const dailyStdDev = stdDev(cleanPoints.map((p) => p.cleanSold));

  const forecastSumForRange = (startDateStr: string, numDays: number, surgeMultiplier: number) => {
    let total = 0;
    for (let i = 0; i < numDays; i++) {
      const fDate = addDaysToDateStr(startDateStr, i);
      const dow = getIsoDowFromDateStr(fDate);
      const factor = dowApplied ? dowFactors[dow] : 1;
      total += ewmaLevel * factor * surgeMultiplier;
    }
    return total;
  };

  return {
    dailyVelocity: ewmaLevel,
    dailyStdDev,
    confidence: 'high',
    spikeDetected: spikeDates.length > 0,
    spikeCount: spikeDates.length,
    spikeDates: spikeDates.slice(-5),
    sustainedGrowthDetected,
    dowApplied,
    dowFactors,
    inStockDaysTotal,
    forecastSumForRange,
  };
}

export async function getV2ForecastingData(
  rawParams: V2ForecastParams = {}
): Promise<V2ForecastResponse> {
  const leadTimeDays = Math.max(1, Math.min(90, Math.round(rawParams.leadTimeDays ?? 14)));
  const safetyDays = Math.max(0, Math.min(60, Math.round(rawParams.safetyDays ?? 7)));
  const cycleDays = Math.max(7, Math.min(120, Math.round(rawParams.cycleDays ?? 30)));
  const surgePct = Math.max(-50, Math.min(200, Number(rawParams.surgePct ?? 0)));
  const windowDays = Math.max(7, Math.min(180, Math.round(rawParams.windowDays ?? 30)));
  const surgeMultiplier = 1 + surgePct / 100;

  // Completed MYT calendar days ending yesterday (exclude partial today)
  const todayMytStr = toMytDateStr(Date.now());
  const endDateStr = addDaysToDateStr(todayMytStr, -1);
  const startDateStr = addDaysToDateStr(endDateStr, -(HISTORY_DAYS - 1));
  const holdoutStartStr = addDaysToDateStr(endDateStr, -(HOLDOUT_DAYS - 1));
  const tomorrowMytStr = todayMytStr;

  // Build full calendar date array
  const calendarDates: string[] = [];
  for (let i = 0; i < HISTORY_DAYS; i++) {
    calendarDates.push(addDaysToDateStr(startDateStr, i));
  }

  // Run independent DB reads in parallel
  const [skusRes, comboRes, openingRes, dailyTxRes, latestRes, firstSoldRes] = await Promise.all([
    query(`
      SELECT id, sku, name, low_stock_threshold, created_at
      FROM "his_db".single_skus
      WHERE COALESCE(hidden, false) = false
        AND LOWER(COALESCE(description, '')) <> 'dummy sku'
      ORDER BY sku ASC;
    `),
    query(`
      SELECT components
      FROM "his_db".combo_skus
      WHERE COALESCE(hidden, false) = false;
    `),
    query(
      `
      SELECT DISTINCT ON (t.sku)
        t.sku,
        COALESCE(t.in_warehouse_after, 0)::int AS in_warehouse,
        GREATEST(0, COALESCE(t.in_warehouse_after, 0) - COALESCE(t.processing_after, 0) - COALESCE(t.pending_consult_after, 0) - COALESCE(t.pending_review_after, 0))::int AS available
      FROM "his_db".stock_transactions t
      WHERE (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date < $1::date
      ORDER BY t.sku, t.created_at DESC, t.id DESC;
      `,
      [startDateStr]
    ),
    query(
      `
      SELECT
        t.sku,
        TO_CHAR((t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD') AS day_myt,
        SUM(CASE
          WHEN t.transaction_type = 'order_nv_pending_pickup' AND t.quantity_change < 0
          THEN ABS(t.quantity_change)
          ELSE 0
        END)::int AS gross_sold,
        SUM(CASE
          WHEN t.transaction_type = 'order_cancelled' AND t.quantity_change > 0
          THEN t.quantity_change
          ELSE 0
        END)::int AS cancelled_restored,
        (ARRAY_AGG(COALESCE(t.in_warehouse_after, 0)::int ORDER BY t.created_at DESC, t.id DESC))[1] AS eod_in_warehouse,
        (ARRAY_AGG(GREATEST(0, COALESCE(t.in_warehouse_after, 0) - COALESCE(t.processing_after, 0) - COALESCE(t.pending_consult_after, 0) - COALESCE(t.pending_review_after, 0))::int ORDER BY t.created_at DESC, t.id DESC))[1] AS eod_available
      FROM "his_db".stock_transactions t
      WHERE (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date BETWEEN $1::date AND $2::date
      GROUP BY t.sku, (t.created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date
      ORDER BY t.sku, day_myt ASC;
      `,
      [startDateStr, endDateStr]
    ),
    query(`
      SELECT DISTINCT ON (t.sku)
        t.sku,
        COALESCE(t.in_warehouse_after, 0)::int AS in_warehouse,
        COALESCE(t.processing_after, 0)::int AS processing,
        COALESCE(t.pending_consult_after, 0)::int AS pending_consult,
        COALESCE(t.pending_review_after, 0)::int AS pending_review
      FROM "his_db".stock_transactions t
      ORDER BY t.sku, t.created_at DESC, t.id DESC;
    `),
    query(`
      SELECT
        sku,
        TO_CHAR(MIN(created_at AT TIME ZONE 'Asia/Kuala_Lumpur')::date, 'YYYY-MM-DD') AS first_sold_date
      FROM "his_db".stock_transactions
      WHERE transaction_type = 'order_nv_pending_pickup'
        AND quantity_change < 0
      GROUP BY sku;
    `),
  ]);

  // Identify SKUs that appear as components inside any combo pack
  const comboComponentSet = new Set<string>();
  for (const row of comboRes.rows) {
    try {
      const comps = Array.isArray(row.components)
        ? row.components
        : JSON.parse(row.components || '[]');
      if (Array.isArray(comps)) {
        for (const c of comps) {
          if (c?.sku) comboComponentSet.add(String(c.sku).trim().toLowerCase());
        }
      }
    } catch {
      // Ignore malformed combo JSONB
    }
  }

  const openingMap = new Map<string, { inWarehouse: number; available: number }>();
  for (const r of openingRes.rows) {
    openingMap.set(r.sku, {
      inWarehouse: Number(r.in_warehouse) || 0,
      available: Number(r.available) || 0,
    });
  }

  const latestMap = new Map<
    string,
    { inWarehouse: number; reserved: number; available: number }
  >();
  for (const r of latestRes.rows) {
    const inWarehouse = Number(r.in_warehouse) || 0;
    const reserved =
      (Number(r.processing) || 0) +
      (Number(r.pending_consult) || 0) +
      (Number(r.pending_review) || 0);
    latestMap.set(r.sku, {
      inWarehouse,
      reserved,
      available: Math.max(0, inWarehouse - reserved),
    });
  }

  const firstSoldMap = new Map<string, string>();
  for (const r of firstSoldRes.rows) {
    if (r.first_sold_date) firstSoldMap.set(r.sku, String(r.first_sold_date));
  }

  // Group daily transactions by sku -> day_myt
  const dailyMap = new Map<string, Map<string, DailyTxAgg>>();
  for (const r of dailyTxRes.rows) {
    if (!dailyMap.has(r.sku)) {
      dailyMap.set(r.sku, new Map());
    }
    dailyMap.get(r.sku)!.set(String(r.day_myt), {
      day: String(r.day_myt),
      grossSold: Number(r.gross_sold) || 0,
      cancelledRestored: Number(r.cancelled_restored) || 0,
      eodInWarehouse: r.eod_in_warehouse !== null ? Number(r.eod_in_warehouse) : null,
      eodAvailable: r.eod_available !== null ? Number(r.eod_available) : null,
    });
  }

  // Portfolio backtest accumulators
  let btTotalActual = 0;
  let btTotalForecast = 0;
  let btSumAbsErr = 0;
  let btV1SumAbsErr = 0;
  let btSkuCount = 0;

  // Summary accumulators
  let orderNowCount = 0;
  let watchCount = 0;
  let healthyCount = 0;
  let overstockedCount = 0;
  let inactiveCount = 0;
  let totalUnitsToOrder = 0;
  let totalSold30d = 0;
  let spikeAdjustedCount = 0;

  const items: V2ForecastItem[] = skusRes.rows.map((skuRow: any) => {
    const sku: string = skuRow.sku;
    const name: string = skuRow.name || sku;
    const createdDate = skuRow.created_at
      ? toMytDateStr(new Date(skuRow.created_at).getTime())
      : null;
    const firstSoldDate = firstSoldMap.get(sku) || null;
    const isComboComponent = comboComponentSet.has(sku.trim().toLowerCase());

    const stock = latestMap.get(sku) || { inWarehouse: 0, reserved: 0, available: 0 };
    const opening = openingMap.get(sku) || { inWarehouse: 0, available: 0 };
    const txByDay = dailyMap.get(sku);

    // Build exact daily spine with forward-carried EOD stock
    let lastInWh = opening.inWarehouse;
    let lastAvail = opening.available;
    const spine: DailyPoint[] = [];

    for (const dayStr of calendarDates) {
      const agg = txByDay?.get(dayStr);
      const netSold = agg ? Math.max(0, agg.grossSold - agg.cancelledRestored) : 0;
      if (agg && agg.eodInWarehouse !== null) lastInWh = agg.eodInWarehouse;
      if (agg && agg.eodAvailable !== null) lastAvail = agg.eodAvailable;

      const isInStock = !(lastInWh <= 0 && netSold === 0);
      spine.push({
        day: dayStr,
        isoDow: getIsoDowFromDateStr(dayStr),
        netSold,
        eodInWarehouse: lastInWh,
        eodAvailable: lastAvail,
        isInStock,
      });
    }

    // Recent window summary (true windowDays slice — fixes V1 bug)
    const lastWindowSlice = spine.slice(-windowDays);
    const soldInWindow = lastWindowSlice.reduce((s, p) => s + p.netSold, 0);
    const last30 = spine.slice(-30);
    const sold30d = last30.reduce((s, p) => s + p.netSold, 0);
    const inStockDays30d = last30.filter((p) => p.isInStock).length;
    const oosDays30d = 30 - inStockDays30d;
    const rawAvgVelocity30d = soldInWindow / windowDays;

    totalSold30d += sold30d;

    // 1. Fit full V2 model on complete history ending yesterday
    const model = fitV2Model(spine, firstSoldDate, createdDate);
    if (model.spikeDetected) spikeAdjustedCount++;

    const adjustedVelocity = model.dailyVelocity * surgeMultiplier;

    // 2. Rolling 30-day holdout backtest (zero future leakage)
    const trainHistory = spine.slice(0, spine.length - HOLDOUT_DAYS);
    const holdoutSlice = spine.slice(-HOLDOUT_DAYS);
    const holdoutInStockDays = holdoutSlice.filter((p) => p.isInStock).length;
    const holdoutRawActual = holdoutSlice.reduce((s, p) => s + p.netSold, 0);

    let accuracyPct: number | null = null;
    let holdoutActual30d: number | null = null;
    let holdoutForecast30d: number | null = null;

    if (holdoutInStockDays >= 20 && holdoutRawActual > 0) {
      const scaledActual =
        holdoutInStockDays === HOLDOUT_DAYS
          ? holdoutRawActual
          : (holdoutRawActual / holdoutInStockDays) * HOLDOUT_DAYS;

      const btModel = fitV2Model(trainHistory, firstSoldDate, createdDate);
      const btForecast = Math.max(0, btModel.forecastSumForRange(holdoutStartStr, HOLDOUT_DAYS, 1));

      // V1 baseline comparison: flat last-30d average prior to holdout
      const v1Train30 = trainHistory.slice(-30).reduce((s, p) => s + p.netSold, 0);

      holdoutActual30d = round1(scaledActual);
      holdoutForecast30d = round1(btForecast);

      const absErr = Math.abs(scaledActual - btForecast);
      accuracyPct = round1(Math.max(0, (1 - absErr / scaledActual) * 100));

      btTotalActual += scaledActual;
      btTotalForecast += btForecast;
      btSumAbsErr += absErr;
      btV1SumAbsErr += Math.abs(scaledActual - v1Train30);
      btSkuCount++;
    }

    // 3. Trend indicator (non-overlapping 7d vs prior 23d to avoid dampening)
    const last7 = spine.slice(-7);
    const prior23 = spine.slice(-30, -7);
    const v7 = last7.reduce((s, p) => s + p.netSold, 0) / 7;
    const vPrior = prior23.reduce((s, p) => s + p.netSold, 0) / Math.max(1, prior23.length);

    let trend: V2ForecastItem['trend'] = 'steady';
    if (model.confidence === 'collecting') {
      trend = 'new';
    } else if (sold30d === 0 && model.dailyVelocity === 0) {
      trend = 'inactive';
    } else if (vPrior > 0) {
      const ratio = v7 / vPrior;
      if (ratio >= 1.25) trend = 'up';
      else if (ratio <= 0.75) trend = 'down';
    } else if (v7 > 0) {
      trend = 'up';
    }

    // 4. Variability-aware safety stock, ROP, Target & ROQ
    const serviceZ = adjustedVelocity >= 1 ? 1.65 : 1.28; // 95% fast/core, 90% slow
    const uncertaintyMult = model.confidence === 'early' ? 1.2 : 1.0;

    const leadTimeDemand = Math.ceil(
      model.forecastSumForRange(tomorrowMytStr, leadTimeDays, surgeMultiplier)
    );
    const statisticalSafety = serviceZ * model.dailyStdDev * Math.sqrt(leadTimeDays) * uncertaintyMult;
    const minDaySafety = adjustedVelocity * safetyDays;
    const safetyStock = Math.ceil(Math.max(statisticalSafety, minDaySafety));
    const reorderPoint = leadTimeDemand + safetyStock;
    const targetStockLevel =
      Math.ceil(
        model.forecastSumForRange(tomorrowMytStr, leadTimeDays + cycleDays, surgeMultiplier)
      ) + safetyStock;
    const recommendedOrderQty =
      adjustedVelocity > 0 ? Math.max(0, targetStockLevel - stock.available) : 0;

    // 5. Stock runway & stockout date (MYT-safe)
    let daysOfStockLeft: number | null = null;
    let estimatedStockoutDate: string | null = null;
    if (adjustedVelocity > 0) {
      daysOfStockLeft = round1(stock.available / adjustedVelocity);
      if (daysOfStockLeft < 365) {
        estimatedStockoutDate = addDaysToDateStr(todayMytStr, Math.floor(daysOfStockLeft));
      }
    }

    // 6. Status classification
    let status: V2ForecastStatus;
    if (adjustedVelocity === 0 && sold30d === 0) {
      status = stock.available <= 0 ? 'inactive' : 'inactive';
      inactiveCount++;
    } else if (
      stock.available <= 0 ||
      (daysOfStockLeft !== null && daysOfStockLeft <= leadTimeDays)
    ) {
      status = 'order_now';
      orderNowCount++;
    } else if (stock.available <= reorderPoint) {
      status = 'watch';
      watchCount++;
    } else if (daysOfStockLeft !== null && daysOfStockLeft > 90) {
      status = 'overstocked';
      overstockedCount++;
    } else {
      status = 'healthy';
      healthyCount++;
    }

    totalUnitsToOrder += recommendedOrderQty;

    // Plain Easy English helper note
    const notes: string[] = [];
    if (oosDays30d > 0) notes.push(`Out of stock ${oosDays30d}d ignored`);
    if (model.sustainedGrowthDetected) notes.push('Steady growth detected');
    else if (model.spikeDetected)
      notes.push(`${model.spikeCount} promo spike${model.spikeCount > 1 ? 's' : ''} smoothed`);
    if (model.dowApplied) notes.push('Weekday pattern on');
    if (model.confidence === 'collecting') notes.push('New item — collecting data');
    else if (model.confidence === 'early') notes.push(`Early estimate (${model.inStockDaysTotal}d)`);

    return {
      sku,
      name,
      isComboComponent,
      inWarehouse: stock.inWarehouse,
      reservedStock: stock.reserved,
      availableForPurchase: stock.available,
      sold30d,
      inStockDays30d,
      oosDays30d,
      inStockDaysTotal: model.inStockDaysTotal,
      dailyVelocity: round2(adjustedVelocity),
      rawAvgVelocity30d: round2(rawAvgVelocity30d),
      daysOfStockLeft,
      estimatedStockoutDate,
      leadTimeDemand,
      safetyStock,
      reorderPoint,
      targetStockLevel,
      recommendedOrderQty,
      status,
      confidence: model.confidence,
      spikeDetected: model.spikeDetected,
      spikeCount: model.spikeCount,
      spikeDates: model.spikeDates,
      sustainedGrowthDetected: model.sustainedGrowthDetected,
      dowApplied: model.dowApplied,
      accuracyPct,
      holdoutActual30d,
      holdoutForecast30d,
      trend,
      note: notes.length > 0 ? notes.join(' • ') : 'Steady sales pattern',
    };
  });

  // Sort: order_now first, then watch, healthy, overstocked, inactive; tie-break by sold30d desc
  const priorityWeight: Record<V2ForecastStatus, number> = {
    order_now: 1,
    watch: 2,
    healthy: 3,
    overstocked: 4,
    inactive: 5,
  };
  items.sort((a, b) => {
    const diff = priorityWeight[a.status] - priorityWeight[b.status];
    if (diff !== 0) return diff;
    return b.sold30d - a.sold30d;
  });

  // Honest portfolio backtest results (never fabricate numbers!)
  const hasBacktest = btTotalActual > 0 && btSkuCount > 0;
  const wapePct = hasBacktest ? round1((btSumAbsErr / btTotalActual) * 100) : null;
  const overallAccuracyPct =
    wapePct !== null ? round1(Math.max(0, 100 - wapePct)) : null;
  const biasPct = hasBacktest
    ? round1(((btTotalForecast - btTotalActual) / btTotalActual) * 100)
    : null;
  const maeUnits = hasBacktest ? round1(btSumAbsErr / btSkuCount) : null;
  const v1BaselineAccuracyPct = hasBacktest
    ? round1(Math.max(0, 100 - (btV1SumAbsErr / btTotalActual) * 100))
    : null;

  let statusLabel = 'Not enough past sales yet';
  if (overallAccuracyPct !== null) {
    if (overallAccuracyPct >= 90) statusLabel = 'On target (90%+)';
    else if (overallAccuracyPct >= 80) statusLabel = 'Good — room to fine-tune';
    else statusLabel = 'Needs review — sales are bumpy';
  }

  return {
    success: true,
    generatedAt: new Date().toISOString(),
    timezone: 'Asia/Kuala_Lumpur',
    params: {
      leadTimeDays,
      safetyDays,
      cycleDays,
      surgePct,
      windowDays,
    },
    summary: {
      totalSkus: items.length,
      orderNowCount,
      watchCount,
      healthyCount,
      overstockedCount,
      inactiveCount,
      totalUnitsToOrder,
      totalSold30d,
      spikeAdjustedCount,
    },
    backtest: {
      overallAccuracyPct,
      wapePct,
      biasPct,
      maeUnits,
      holdoutDays: HOLDOUT_DAYS,
      holdoutStartDate: holdoutStartStr,
      holdoutEndDate: endDateStr,
      skuCount: btSkuCount,
      totalActualUnits: Math.round(btTotalActual),
      totalForecastUnits: Math.round(btTotalForecast),
      v1BaselineAccuracyPct,
      statusLabel,
    },
    items,
  };
}
