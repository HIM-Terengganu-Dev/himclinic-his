# HIM Clinic Inventory System — V2 Design Specification & Decision Log

**Status:** Design Approved (Ready for Implementation Planning)  
**Date:** 2026-12-22  
**Project:** `himclinic-his` (`telehealth-inventory-management-system`)  
**Language (V2 UI):** 100% Easy English (plain, non-technical everyday English)

---

## 1. Understanding Summary

- **What is being built:** A modernized **V2** interface inside the existing `himclinic-his` web app (`/v2`), running side-by-side with **V1** (`/`).
- **Why it exists:** To make daily inventory work cleaner, faster, easier for non-technical staff, fully mobile-optimized across all screen sizes and OS (iOS & Android), protected with corporate-grade security, and equipped with practical guardrails to reduce workload and human error.
- **Who it is for:** Mixed team — warehouse/operations staff (primarily smartphones: iOS & Android) and Admin/Management (desktop + smartphone).
- **Core requirement (Coexistence):** V1 must remain 100% operational while V2 is used simultaneously. Both share the exact same PostgreSQL database, WooCommerce integration, and Google sign-in session in real time.
- **Explicit non-goals (for now):**
  - No database migration (keep existing PostgreSQL).
  - No e-commerce platform change (keep WooCommerce).
  - No separate native App Store / Play Store app (deliver mobile-first responsive web app + PWA "Add to Home Screen").

---

## 2. Explicit Assumptions

1. **Authentication:** Continue using Google OAuth restricted to registered emails in the database (no manual passwords).
2. **Performance target:** Core dashboard & stock check screens load under 2 seconds on standard 4G/5G mobile connections.
3. **Scale:** Designed for internal HIM Clinic team usage (dozens of concurrent staff, hundreds of SKUs, thousands of transactions/logs).
4. **Future cutover:** V2 files live in isolated directories so V1 can remain untouched now and be cleanly retired later once all staff adopt V2.
5. **Color discipline:** Strict 3-color brand theme (White, Gold `#FCC522`, Black) with accessible contrast adjustments only where required for legibility on white backgrounds.

---

## 3. Decision Log

| # | Topic | Decision | Alternatives Considered | Why Chosen |
|---|-------|----------|------------------------|------------|
| 1 | Scope | Modernize all existing modules in phases under one consistent V2 design | Dashboard-only refresh; single-module rewrite | Delivers immediate usability without leaving parts of the system looking mismatched |
| 2 | Target Devices | Mobile-first for operations staff (iOS & Android) + spacious desktop workspace for Admin/Boss | Desktop-only; phone-only | Matches real daily workflow of both warehouse staff and management |
| 3 | Coexistence Architecture | **Option A:** V2 at `/v2` in the same Next.js project with a 1-click **V1 ↔ V2** switcher | Separate repo/subdomain (`v2...`); feature flag on same URL | Zero extra hosting cost, single login session, real-time shared DB & rules, low maintenance |
| 4 | Brand Palette | Strict 3 colors: **White** (main), **Gold `#FCC522`** (secondary, sampled directly from uploaded HIM Clinic logo), **Black `#111111`** (third) | Blue/clinical palette from search summary; multi-accent palette | Directly requested by bos to match the official HIM Clinic logo |
| 5 | Logo Treatment | Remove black background; **`HIM`** in Gold (`#FCC522`), **`CLINIC`** in Black (`#111111`), subtitle **`— Inventory System —`** underneath | Keep white `CLINIC` text (invisible on white bg) | Preserves brand identity while staying sharp and readable on white surfaces |
| 6 | UI Language | **100% Easy English** across all V2 screens, buttons, alerts, and helper text | Bahasa Melayu; bilingual toggle | Directly requested by bos for clarity across the whole team |
| 7 | Smart Error Checks | **2-tier approach:** (a) Background check after submit for soft warnings (dismiss/review popup) so normal work stays fast; (b) Instant confirmation prompt only for real danger (negative stock / extreme outlier) | Blocking modal on every submit; no checks at all | Balances speed for daily operations with hard protection against WooCommerce/stock damage |
| 8 | Stock Forecasting | Full audit & rebuild using real historical sales data, Single + Combo SKU aggregation, out-of-stock day exclusion, and campaign spike handling — targeting **≥ 90% accuracy** verified by backtesting | Keep existing formula untouched | Ensures reorder recommendations are trustworthy and backed by measured accuracy |
| 9 | Security Level | Corporate-grade package: server-side RBAC on every API route, strict production lockdown on test/sandbox routes, security headers, rate limiting, full audit trail (`who/when/before/after/source/reason`), and 30-min idle auto-logout | Client-side hiding only; basic session auth | Protects stock integrity, WooCommerce sync, and sensitive business data |

---

## 4. Visual & Mobile-First Design

- **Logo:** `HIM` (`#FCC522`) + `CLINIC` (`#111111`) with transparent background and `— Inventory System —` subtitle below.
- **Color Palette (Strict 3-Color Theme):**
  - **Main (Backgrounds & Cards):** White (`#FFFFFF`) with crisp light-neutral hairlines/surfaces (`#F7F7F5` / `#E5E5E0`) for subtle separation.
  - **Secondary (Brand Accent):** Gold (`#FCC522`) for active navigation states, key highlights, badges, and brand accents.
  - **Third (Text, Structure & Primary Actions):** Black (`#111111`) for typography, primary buttons, and high-contrast structure.
  - *Readability note:* Small text on white uses Black (`#111111`) or a darkened gold accent only when necessary so text stays readable outdoors/on phones.
- **Navigation & Responsiveness:**
  - **Mobile (iOS & Android, any width):** Card-based layouts (no horizontal-scrolling tables for core actions), thumb-friendly bottom navigation bar (Dashboard, Stock, Stock Count, Procurement, More), safe-area insets for notches/home bars, PWA manifest for "Add to Home Screen".
  - **Tablet & Desktop:** Collapsible left sidebar with wide workspace for forecasting charts, tables, and admin tools.
  - **Switcher:** Persistent 1-click **Switch to V1 / V2** toggle in the header.

---

## 5. Smart Checks (Anti-Human-Error)

1. **Instant Safety Check (runs < 50ms):**
   - *Blocks for quick confirmation* only when an action would cause **negative stock**, an **extreme quantity outlier** (e.g., typo adding an extra zero), or a **destructive action** (delete SKU, reset data).
2. **Background Check (non-blocking):**
   - Normal submissions save immediately without slowing staff down.
   - A background check runs right after save and shows a clean **non-blocking notification/popup** if anything looks unusual (e.g., sudden jump/drop, large variance from historical average).
   - Users can click **Dismiss** or **Review** to inspect/correct it.
3. **Stock Count Variance Guard:**
   - Clearly highlights items where physical count differs significantly from system count and requires a short reason before final submission.

---

## 6. Stock Forecasting Audit & Rebuild Plan (≥ 90% Accuracy Target)

- Inspect existing `lib/db/queries_forecasting.ts` and `components/StockForecasting.tsx`.
- Audit historical order & deduction data:
  - Combine **Single SKU** + **Combo SKU component deductions** accurately.
  - Exclude or adjust **out-of-stock days** so zero-sales days due to no stock don't drag down velocity.
  - Detect/separate **campaign/promo spikes** so normal reorder points aren't inflated.
  - Account for **weekday/seasonality patterns** and real **supplier lead times**.
- Run **backtesting** against historical periods (e.g., predict last 30 days using prior data and compare against actual sales).
- Display **transparent accuracy score (%)** in the V2 Forecasting view (showing MAE/MAPE/WAPE-based accuracy percentage).

---

## 7. Security Hardening (Corporate-Grade)

- **Server-side authorization:** Verify effective role & tab permissions on every API route (never rely on hiding UI buttons).
- **Lock down test/sandbox endpoints:** Ensure `/api/test/*`, `/api/test-orders`, and `sandbox-reset` are strictly blocked in production or restricted to authorized `dev` role with explicit guard.
- **Input validation & rate limiting:** Validate all request payloads strictly; add rate limiting on sensitive/bulk endpoints.
- **HTTP security headers:** Configure `next.config.js` with strict headers (`X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, `Strict-Transport-Security`, CSP).
- **Complete audit trail:** Record `who`, `when`, `before → after`, `source` (`V1` / `V2` / `WooCommerce`), and `reason` for manual stock adjustments and stock counts.
- **Idle session timeout:** Auto sign-out after 30 minutes of inactivity (with a gentle warning before logout).

---

## 8. Phased Implementation Roadmap

### Phase 1 — Foundation, Branding, Security & Core Stock Visibility
- Clean transparent **HIM Clinic — Inventory System** logo (SVG/PNG) + strict White/Gold/Black design tokens.
- Security hardening baseline (headers, server-side RBAC audit, test-route lockdown, 30-min idle timeout).
- Isolated `/v2` layout shell (mobile bottom nav + desktop sidebar + V1↔V2 switcher + PWA manifest).
- V2 **Dashboard** ("5-Second Overview": Critical/Out-of-Stock, Pending Orders, Today's Actions) in 100% Easy English.
- V2 **Stock List & Low Stock Alerts** (mobile card view + desktop table + instant search).

### Phase 2 — Daily Mobile Operations & Smart Checks
- V2 **Stock Count** (mobile-first step-by-step flow, signature pad, PDF export, variance guard).
- V2 **Procurement Update** (easy restock recording).
- **2-Tier Smart Check Engine** (blocking only real danger + non-blocking background check popup with Dismiss/Review).

### Phase 3 — Intelligence, Forecasting Rebuild & Admin Modules
- **Stock Forecasting** full audit, rebuild, backtesting report (target ≥ 90% accuracy), and V2 visual dashboard.
- V2 **Unresolved Orders**, **Return/Refund**, **SKU Management**, **Activity Log** (with full audit trail source tags), and **Admin / User Management**.

---

## 9. Verification & QA Plan (Farah)

- Test V2 on **iOS/mobile narrow viewports (360px–430px)**, **tablet (768px)**, and **desktop (1280px+)** — no horizontal overflow, readable contrast, comfortable touch targets.
- Verify **V1 (`/`) remains 100% intact** and both V1 and V2 reflect identical real-time database state.
- Test **2-tier smart check** behavior (normal fast submit + background popup Dismiss/Review; negative stock/outlier confirmation).
- Verify **security gates** (unauthorized API access rejected, idle timeout works, test routes locked in production).
- Review **Forecasting backtest** report proving formula logic and measured accuracy.
