'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Calculator,
  Check,
  Copy,
  Download,
  Lock,
  RefreshCw,
  RotateCcw,
  Search,
  SlidersHorizontal,
  TrendingUp,
  Truck,
  X,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import type {
  V2ForecastItem,
  V2ForecastResponse,
  V2ForecastStatus,
} from '@/lib/v2/forecasting';

type FilterStatus = 'all' | V2ForecastStatus;

const WINDOW_OPTIONS = [7, 14, 30, 60, 90];

const STATUS_META: Record<V2ForecastStatus, { label: string; badgeClass: string }> = {
  order_now: {
    label: 'Order Now',
    badgeClass: 'bg-[#111111] text-[#FCC522]',
  },
  watch: {
    label: 'Watch',
    badgeClass: 'bg-[#FCC522] text-[#111111]',
  },
  healthy: {
    label: 'Healthy',
    badgeClass: 'border border-[#111111] bg-[#FFFFFF] text-[#111111]',
  },
  overstocked: {
    label: 'Overstocked',
    badgeClass: 'border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111]',
  },
  inactive: {
    label: 'Inactive',
    badgeClass: 'border border-[#E5E5E0] bg-[#F7F7F5] text-[#55554F]',
  },
};

const TREND_LABELS: Record<string, string> = {
  up: 'Rising',
  steady: 'Steady',
  down: 'Slowing',
  new: 'New Item',
  inactive: 'No Sales',
};

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export default function V2Forecasting() {
  const [data, setData] = useState<V2ForecastResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [windowDays, setWindowDays] = useState(30);
  const [leadTimeDays, setLeadTimeDays] = useState(14);
  const [safetyDays, setSafetyDays] = useState(7);
  const [cycleDays, setCycleDays] = useState(30);
  const [surgePct, setSurgePct] = useState(0);
  const [showControls, setShowControls] = useState(false);

  const [filter, setFilter] = useState<FilterStatus>('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [auditItem, setAuditItem] = useState<V2ForecastItem | null>(null);

  const loadForecast = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const params = new URLSearchParams({
        windowDays: String(windowDays),
        leadTimeDays: String(leadTimeDays),
        safetyDays: String(safetyDays),
        cycleDays: String(cycleDays),
        surgePct: String(surgePct),
      });
      const res = await fetchWithRole(`/api/v2/forecasting?${params.toString()}`, {
        cache: 'no-store',
      });

      if (res.status === 403) {
        setForbidden(true);
        setData(null);
        return;
      }

      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || 'Could not load forecast.');
      }
      setData(json as V2ForecastResponse);
    } catch {
      setError('Unable to load stock forecast right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }, [windowDays, leadTimeDays, safetyDays, cycleDays, surgePct]);

  useEffect(() => {
    loadForecast();
  }, [loadForecast]);

  const handleResetDefaults = () => {
    setWindowDays(30);
    setLeadTimeDays(14);
    setSafetyDays(7);
    setCycleDays(30);
    setSurgePct(0);
  };

  const filteredItems = useMemo(() => {
    const items = data?.items || [];
    const q = search.trim().toLowerCase();
    return items.filter((item) => {
      if (filter !== 'all' && item.status !== filter) return false;
      if (q && !item.name.toLowerCase().includes(q) && !item.sku.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [data, filter, search]);

  const orderListItems = useMemo(
    () => (data?.items || []).filter((item) => item.recommendedOrderQty > 0),
    [data]
  );

  const handleCopySummary = async () => {
    if (!data) return;
    const lines: string[] = [
      'HIM Clinic — Restock Order Summary',
      `Sales Window: ${data.params.windowDays}d | Lead Time: ${data.params.leadTimeDays}d | Safety Buffer: ${data.params.safetyDays}d | Order Cycle: ${data.params.cycleDays}d`,
      '',
    ];

    if (orderListItems.length === 0) {
      lines.push('No items need reordering right now.');
    } else {
      lines.push(`Items to Order (${orderListItems.length}):`);
      orderListItems.forEach((item) => {
        lines.push(
          `- ${item.name} (${item.sku}): Order ${item.recommendedOrderQty} units (Available: ${item.availableForPurchase}, ROP: ${item.reorderPoint}, ~${item.dailyVelocity.toFixed(1)}/day)`
        );
      });
      lines.push('');
      lines.push(`Total Units to Order: ${data.summary.totalUnitsToOrder}`);
    }

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch {
      setError('Could not copy summary. Please try again.');
    }
  };

  const handleExportCsv = () => {
    if (filteredItems.length === 0) return;
    const headers = [
      'SKU',
      'Name',
      'Status',
      'In Warehouse',
      'Reserved',
      'Available',
      'Sold (30d)',
      'In-Stock Days (30d)',
      'Out-of-Stock Days (30d)',
      'Daily Avg',
      'Days Left',
      'Lead Time Demand',
      'Safety Stock',
      'Reorder Point (ROP)',
      'Target Stock',
      'Recommended Order Qty',
      'Accuracy %',
      'Trend',
      'Note',
    ];
    const rows = filteredItems.map((i) =>
      [
        i.sku,
        i.name,
        STATUS_META[i.status].label,
        i.inWarehouse,
        i.reservedStock,
        i.availableForPurchase,
        i.sold30d,
        i.inStockDays30d,
        i.oosDays30d,
        i.dailyVelocity.toFixed(2),
        i.daysOfStockLeft ?? '',
        i.leadTimeDemand,
        i.safetyStock,
        i.reorderPoint,
        i.targetStockLevel,
        i.recommendedOrderQty,
        i.accuracyPct !== null ? i.accuracyPct.toFixed(1) : '',
        TREND_LABELS[i.trend] || i.trend,
        i.note || '',
      ]
        .map(csvEscape)
        .join(',')
    );
    const csv = [headers.map(csvEscape).join(','), ...rows].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `him-clinic-forecast-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const backtest = data?.backtest;
  const summary = data?.summary;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/v2"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-[#55554F] hover:text-[#111111]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to Home
          </Link>
          <h1 className="text-2xl font-bold tracking-tight text-[#111111] sm:text-3xl">
            Stock Forecast
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            See what to reorder next based on real sales (out-of-stock days excluded).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            href="/v2/restock"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#111111] px-4 text-sm font-bold text-[#FCC522] hover:opacity-90"
          >
            <Truck className="h-4 w-4" aria-hidden="true" />
            Go to Restock
          </Link>

          <button
            type="button"
            onClick={() => setShowControls((prev) => !prev)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:border-[#111111]"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            Settings
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={filteredItems.length === 0 || loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            Export CSV
          </button>

          <button
            type="button"
            onClick={handleCopySummary}
            disabled={!data || loading}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#FCC522] px-4 text-sm font-bold text-[#111111] hover:opacity-90 disabled:opacity-50"
          >
            {copied ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                Copied!
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                Copy Order Summary
              </>
            )}
          </button>
        </div>
      </div>

      {/* Sales Window Quick Picker */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
          Sales Window:
        </span>
        {WINDOW_OPTIONS.map((w) => (
          <button
            key={w}
            type="button"
            onClick={() => setWindowDays(w)}
            className={`v2-num min-h-[38px] rounded-full border px-3.5 text-xs font-bold transition-colors ${
              windowDays === w
                ? 'border-[#111111] bg-[#FCC522] text-[#111111]'
                : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
            }`}
          >
            {w}d
          </button>
        ))}
      </div>

      {/* Collapsible Parameter Controls */}
      {showControls && (
        <section className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 sm:p-5">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <label
                htmlFor="v2-fc-lead"
                className="mb-1 block text-xs font-bold uppercase tracking-wide text-[#111111]"
              >
                Lead Time (Days)
              </label>
              <input
                id="v2-fc-lead"
                type="number"
                min={1}
                max={90}
                value={leadTimeDays}
                onChange={(e) =>
                  setLeadTimeDays(Math.max(1, Math.min(90, Number(e.target.value) || 14)))
                }
                className="v2-num min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3 text-sm font-bold text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="v2-fc-safety"
                className="mb-1 block text-xs font-bold uppercase tracking-wide text-[#111111]"
              >
                Safety Buffer (Days)
              </label>
              <input
                id="v2-fc-safety"
                type="number"
                min={0}
                max={60}
                value={safetyDays}
                onChange={(e) =>
                  setSafetyDays(Math.max(0, Math.min(60, Number(e.target.value) || 0)))
                }
                className="v2-num min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3 text-sm font-bold text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="v2-fc-cycle"
                className="mb-1 block text-xs font-bold uppercase tracking-wide text-[#111111]"
              >
                Order Cycle (Days)
              </label>
              <input
                id="v2-fc-cycle"
                type="number"
                min={7}
                max={120}
                value={cycleDays}
                onChange={(e) =>
                  setCycleDays(Math.max(7, Math.min(120, Number(e.target.value) || 30)))
                }
                className="v2-num min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3 text-sm font-bold text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="v2-fc-surge"
                className="mb-1 block text-xs font-bold uppercase tracking-wide text-[#111111]"
              >
                Expected Growth (%)
              </label>
              <input
                id="v2-fc-surge"
                type="number"
                min={-50}
                max={200}
                value={surgePct}
                onChange={(e) =>
                  setSurgePct(Math.max(-50, Math.min(200, Number(e.target.value) || 0)))
                }
                className="v2-num min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3 text-sm font-bold text-[#111111] focus:border-[#111111] focus:outline-none"
              />
            </div>
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              onClick={handleResetDefaults}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#111111] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:bg-[#F7F7F5]"
            >
              <RotateCcw className="h-4 w-4" aria-hidden="true" />
              Reset Defaults
            </button>

            <button
              type="button"
              onClick={loadForecast}
              disabled={loading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#111111] px-5 text-sm font-bold text-[#FCC522] hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              Recalculate
            </button>
          </div>
        </section>
      )}

      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
          <p className="text-sm font-semibold text-[#111111]">{error}</p>
        </div>
      )}

      {forbidden ? (
        <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-[#111111]">Forecast Access Required</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#55554F]">
            You do not have permission to view stock forecasts. Ask an Admin if you need access.
          </p>
        </div>
      ) : loading ? (
        <div className="space-y-4">
          <div className="h-28 animate-pulse rounded-2xl bg-[#F7F7F5]" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl bg-[#F7F7F5]" />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-2xl bg-[#F7F7F5]" />
        </div>
      ) : (
        data && (
          <>
            {/* Honest Backtest Accuracy Banner (1 - WAPE) */}
            <section className="rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-4 sm:p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex items-start gap-3">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#111111] text-[#FCC522]">
                    <TrendingUp className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <div>
                    <p className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      Past Accuracy Check ({backtest?.holdoutDays ?? 30}-Day Test)
                    </p>
                    <p className="v2-num mt-0.5 text-2xl font-bold text-[#111111]">
                      {backtest?.overallAccuracyPct !== null &&
                      backtest?.overallAccuracyPct !== undefined
                        ? `${backtest.overallAccuracyPct.toFixed(1)}% Accurate`
                        : 'Collecting more sales data'}
                    </p>
                    <p className="mt-1 text-xs text-[#55554F]">
                      {backtest?.statusLabel ||
                        'Calculated honestly from past orders compared against forecast.'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 sm:gap-3">
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2 text-center">
                    <p className="text-[10px] font-bold uppercase text-[#55554F]">Error Rate</p>
                    <p className="v2-num text-sm font-bold text-[#111111]">
                      {backtest?.wapePct !== null && backtest?.wapePct !== undefined
                        ? `${backtest.wapePct.toFixed(1)}%`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2 text-center">
                    <p className="text-[10px] font-bold uppercase text-[#55554F]">Bias</p>
                    <p className="v2-num text-sm font-bold text-[#111111]">
                      {backtest?.biasPct !== null && backtest?.biasPct !== undefined
                        ? `${backtest.biasPct > 0 ? '+' : ''}${backtest.biasPct.toFixed(1)}%`
                        : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2 text-center">
                    <p className="text-[10px] font-bold uppercase text-[#55554F]">Old V1</p>
                    <p className="v2-num text-sm font-bold text-[#111111]">
                      {backtest?.v1BaselineAccuracyPct !== null &&
                      backtest?.v1BaselineAccuracyPct !== undefined
                        ? `${backtest.v1BaselineAccuracyPct.toFixed(1)}%`
                        : '—'}
                    </p>
                  </div>
                </div>
              </div>
            </section>

            {/* Summary Cards */}
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <div className="rounded-2xl border border-[#111111] bg-[#111111] p-4 text-[#FFFFFF]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#FCC522]">
                  Order Now
                </p>
                <p className="v2-num mt-1 text-3xl font-bold">{summary?.orderNowCount ?? 0}</p>
              </div>
              <div className="rounded-2xl border border-[#111111] bg-[#FCC522] p-4 text-[#111111]">
                <p className="text-[11px] font-semibold uppercase tracking-wide">Watch Soon</p>
                <p className="v2-num mt-1 text-3xl font-bold">{summary?.watchCount ?? 0}</p>
              </div>
              <div className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 text-[#111111]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                  Healthy
                </p>
                <p className="v2-num mt-1 text-3xl font-bold">{summary?.healthyCount ?? 0}</p>
              </div>
              <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-4 text-[#111111]">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                  Units to Order
                </p>
                <p className="v2-num mt-1 text-3xl font-bold">{summary?.totalUnitsToOrder ?? 0}</p>
              </div>
            </div>

            {/* Search & Filter Chips */}
            <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
              <div className="flex gap-2 overflow-x-auto pb-1 v2-no-scrollbar">
                {(
                  [
                    { key: 'all', label: `All (${summary?.totalSkus ?? 0})` },
                    { key: 'order_now', label: `Order Now (${summary?.orderNowCount ?? 0})` },
                    { key: 'watch', label: `Watch (${summary?.watchCount ?? 0})` },
                    { key: 'healthy', label: `Healthy (${summary?.healthyCount ?? 0})` },
                    { key: 'overstocked', label: `Overstocked (${summary?.overstockedCount ?? 0})` },
                    { key: 'inactive', label: `Inactive (${summary?.inactiveCount ?? 0})` },
                  ] as Array<{ key: FilterStatus; label: string }>
                ).map((chip) => (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setFilter(chip.key)}
                    className={`min-h-[40px] shrink-0 rounded-full border px-4 text-xs font-bold transition-colors ${
                      filter === chip.key
                        ? 'border-[#111111] bg-[#111111] text-[#FCC522]'
                        : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    {chip.label}
                  </button>
                ))}
              </div>

              <div className="relative lg:w-72">
                <Search
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#55554F]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search item name or code..."
                  className="min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] pl-10 pr-4 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:bg-[#FFFFFF] focus:outline-none"
                />
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-8 text-center">
                <p className="text-sm font-bold text-[#111111]">No items match this filter.</p>
                <p className="mt-1 text-xs text-[#55554F]">
                  Try another filter or clear your search.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="space-y-3 md:hidden">
                  {filteredItems.map((item) => {
                    const meta = STATUS_META[item.status];
                    return (
                      <div
                        key={item.sku}
                        className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-bold text-[#111111]">{item.name}</p>
                            <p className="text-xs text-[#55554F]">{item.sku}</p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>

                        <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-[#F7F7F5] p-3 text-center">
                          <div>
                            <p className="text-[10px] font-semibold uppercase text-[#55554F]">
                              Avail
                            </p>
                            <p className="v2-num text-sm font-bold text-[#111111]">
                              {item.availableForPurchase}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase text-[#55554F]">
                              Reserved
                            </p>
                            <p className="v2-num text-sm font-bold text-[#111111]">
                              {item.reservedStock}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase text-[#55554F]">
                              Order
                            </p>
                            <p className="v2-num text-sm font-bold text-[#111111]">
                              {item.recommendedOrderQty}
                            </p>
                          </div>
                        </div>

                        <div className="mt-2.5 flex items-center justify-between text-[11px] text-[#55554F]">
                          <span>
                            ROP:{' '}
                            <span className="v2-num font-bold text-[#111111]">
                              {item.reorderPoint}
                            </span>{' '}
                            · Daily:{' '}
                            <span className="v2-num font-bold text-[#111111]">
                              {item.dailyVelocity.toFixed(1)}
                            </span>
                          </span>
                          <button
                            type="button"
                            onClick={() => setAuditItem(item)}
                            className="inline-flex items-center gap-1 font-bold text-[#111111] underline underline-offset-2"
                          >
                            <Calculator className="h-3 w-3" aria-hidden="true" />
                            How Calculated
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden overflow-x-auto rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] md:block">
                  <table className="w-full text-left text-sm">
                    <thead className="border-b border-[#E5E5E0] bg-[#F7F7F5] text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      <tr>
                        <th className="px-4 py-3">Item</th>
                        <th className="px-4 py-3">Status</th>
                        <th className="px-4 py-3 text-right">Available</th>
                        <th className="px-4 py-3 text-right">Reserved</th>
                        <th className="px-4 py-3 text-right">Daily Avg</th>
                        <th className="px-4 py-3 text-right">ROP</th>
                        <th className="px-4 py-3 text-right">Order Qty</th>
                        <th className="px-4 py-3 text-right">Audit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0]">
                      {filteredItems.map((item) => {
                        const meta = STATUS_META[item.status];
                        return (
                          <tr key={item.sku} className="hover:bg-[#F7F7F5]/60">
                            <td className="px-4 py-3">
                              <p className="font-bold text-[#111111]">{item.name}</p>
                              <p className="text-xs text-[#55554F]">
                                {item.sku}
                                {item.spikeDetected ? ' · Promo spike adjusted' : ''}
                              </p>
                            </td>
                            <td className="px-4 py-3">
                              <span
                                className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-bold ${meta.badgeClass}`}
                              >
                                {meta.label}
                              </span>
                            </td>
                            <td className="v2-num px-4 py-3 text-right font-semibold text-[#111111]">
                              {item.availableForPurchase}
                            </td>
                            <td className="v2-num px-4 py-3 text-right text-[#55554F]">
                              {item.reservedStock}
                            </td>
                            <td className="v2-num px-4 py-3 text-right text-[#111111]">
                              {item.dailyVelocity.toFixed(1)}
                            </td>
                            <td className="v2-num px-4 py-3 text-right text-[#111111]">
                              {item.reorderPoint}
                            </td>
                            <td className="v2-num px-4 py-3 text-right font-bold text-[#111111]">
                              {item.recommendedOrderQty}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => setAuditItem(item)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 text-xs font-bold text-[#111111] hover:border-[#111111]"
                              >
                                <Calculator className="h-3.5 w-3.5" aria-hidden="true" />
                                Math
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </>
        )
      )}

      {/* How Calculated (Audit Math) Modal */}
      {auditItem && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111111]/50 p-3 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="How this forecast was calculated"
          onClick={() => setAuditItem(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-md overflow-y-auto rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2 border-b border-[#E5E5E0] pb-3">
              <div>
                <h2 className="text-base font-bold text-[#111111]">How Calculated</h2>
                <p className="text-xs text-[#55554F]">
                  {auditItem.name} ({auditItem.sku})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAuditItem(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F7F7F5] text-[#111111]"
                aria-label="Close audit math"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>

            <div className="mt-4 space-y-2.5 text-sm">
              <div className="flex justify-between rounded-xl bg-[#F7F7F5] px-3.5 py-2.5">
                <span className="text-[#55554F]">Sales days counted (in stock)</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.inStockDays30d} days
                </span>
              </div>
              <div className="flex justify-between rounded-xl bg-[#F7F7F5] px-3.5 py-2.5">
                <span className="text-[#55554F]">Out-of-stock days excluded</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.oosDays30d} days
                </span>
              </div>
              <div className="flex justify-between rounded-xl bg-[#F7F7F5] px-3.5 py-2.5">
                <span className="text-[#55554F]">Promo spikes smoothed</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.spikeCount} day(s)
                </span>
              </div>
              <div className="flex justify-between rounded-xl bg-[#F7F7F5] px-3.5 py-2.5">
                <span className="text-[#55554F]">Lead time demand</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.leadTimeDemand} units
                </span>
              </div>
              <div className="flex justify-between rounded-xl bg-[#F7F7F5] px-3.5 py-2.5">
                <span className="text-[#55554F]">Safety stock buffer</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.safetyStock} units
                </span>
              </div>
              <div className="flex justify-between rounded-xl border border-[#111111] bg-[#FCC522] px-3.5 py-2.5">
                <span className="font-bold text-[#111111]">Reorder Point (ROP)</span>
                <span className="v2-num font-bold text-[#111111]">
                  {auditItem.reorderPoint} units
                </span>
              </div>
              <div className="flex justify-between rounded-xl bg-[#111111] px-3.5 py-2.5 text-[#FFFFFF]">
                <span className="font-semibold">Target Stock Level</span>
                <span className="v2-num font-bold text-[#FCC522]">
                  {auditItem.targetStockLevel} units
                </span>
              </div>

              {auditItem.note ? (
                <p className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] p-3 text-xs leading-relaxed text-[#55554F]">
                  {auditItem.note}
                </p>
              ) : null}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
