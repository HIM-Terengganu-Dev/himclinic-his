'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  CalendarClock,
  CheckCircle2,
  ClipboardList,
  Layers,
  Package,
  RefreshCw,
} from 'lucide-react';

interface ActiveBatch {
  batchId?: string | null;
  expiredDate?: string | null;
  quantity?: number;
  expiry_date?: string | null;
  remaining_qty?: number;
}

interface SingleSkuMeta {
  sku: string;
  name: string;
  id?: number;
  low_stock_threshold: number | null;
  batches?: ActiveBatch[];
}

interface ComboAvailabilityItem {
  sku: string;
  name: string;
  maxAvailable: number;
  limitingComponent: string;
  low_stock_threshold?: number | null;
}

interface InventoryApiResponse {
  success: boolean;
  inWarehouseStock?: Record<string, number>;
  availableForPurchaseStock?: Record<string, number>;
  processingStock?: Record<string, number>;
  pendingConsultStock?: Record<string, number>;
  pendingReviewStock?: Record<string, number>;
  backOrderStock?: Record<string, number>;
  singleSkus?: Record<string, number>;
  comboAvailability?: ComboAvailabilityItem[];
  singleSkuList?: SingleSkuMeta[];
  error?: string;
}

type StockStatus = 'out' | 'low' | 'healthy';

interface EvaluatedSku {
  sku: string;
  name: string;
  available: number;
  inWarehouse: number;
  onHold: number;
  backorder: number;
  threshold: number;
  status: StockStatus;
}

const DEFAULT_LOW_THRESHOLD = 10;

function getEffectiveThreshold(raw: number | null | undefined): number {
  if (typeof raw === 'number' && raw >= 0) return raw;
  return DEFAULT_LOW_THRESHOLD;
}

function getStockStatus(available: number, threshold: number): StockStatus {
  if (available <= 0) return 'out';
  if (threshold > 0 && available <= threshold) return 'low';
  return 'healthy';
}

function formatTime(date: Date): string {
  return date.toLocaleTimeString('en-MY', {
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function V2Dashboard() {
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<InventoryApiResponse | null>(null);
  const [pendingOrderCount, setPendingOrderCount] = useState<number | null>(null);
  const [pendingOrderRestricted, setPendingOrderRestricted] = useState(false);
  const [syncStatus, setSyncStatus] = useState<{
    state: 'active' | 'paused' | 'missing' | 'error' | 'loading';
    label: string;
    detail: string;
  }>({
    state: 'loading',
    label: 'Checking Store Sync...',
    detail: '',
  });
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchDashboardData = useCallback(async (mode: 'initial' | 'manual' | 'silent' = 'initial') => {
    if (mode === 'manual') setRefreshing(true);
    else if (mode === 'initial') setLoading(true);
    if (mode !== 'silent') setError(null);

    try {
      const [invRes, ordRes, syncRes] = await Promise.all([
        fetch('/api/inventory', { cache: 'no-store' }),
        fetch('/api/orders/unresolved', { cache: 'no-store' }),
        fetch('/api/webhooks/status', { cache: 'no-store' }).catch(() => null),
      ]);

      if (!invRes.ok) {
        throw new Error('Could not load stock levels right now.');
      }

      const invData: InventoryApiResponse = await invRes.json();
      if (!invData.success) {
        throw new Error(invData.error || 'Could not load stock levels right now.');
      }
      setInventory(invData);

      // /api/orders/unresolved is restricted to users with admin:unresolved-orders access.
      // Handle 403 smoothly so regular staff still get a clean dashboard with zero false errors.
      if (ordRes.ok) {
        const ordData = await ordRes.json();
        setPendingOrderCount(Array.isArray(ordData.orders) ? ordData.orders.length : 0);
        setPendingOrderRestricted(false);
      } else if (ordRes.status === 403 || ordRes.status === 401) {
        setPendingOrderCount(null);
        setPendingOrderRestricted(true);
      } else {
        setPendingOrderCount(null);
        setPendingOrderRestricted(false);
      }

      if (syncRes && syncRes.ok) {
        const syncData = await syncRes.json().catch(() => null);
        if (syncData?.success && syncData?.configured && syncData?.webhook) {
          const wStatus = String(syncData.webhook.status || '').toLowerCase();
          if (wStatus === 'active') {
            setSyncStatus({
              state: 'active',
              label: 'Store Sync Active',
              detail: syncData.webhook.name || 'WooCommerce order updates are live.',
            });
          } else {
            setSyncStatus({
              state: 'paused',
              label: `Store Sync ${wStatus || 'Paused'}`,
              detail: 'Orders may not update automatically right now.',
            });
          }
        } else {
          setSyncStatus({
            state: 'missing',
            label: 'Store Sync Not Set Up',
            detail: 'No order webhook found for this app domain.',
          });
        }
      } else {
        setSyncStatus({
          state: 'error',
          label: 'Store Sync Unavailable',
          detail: 'Could not reach WooCommerce status right now.',
        });
      }

      setLastUpdated(new Date());
    } catch (err) {
      if (mode !== 'silent') {
        setError(err instanceof Error ? err.message : 'Something went wrong while loading data.');
      }
    } finally {
      if (mode !== 'silent') {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchDashboardData('initial');
    const timer = setInterval(() => {
      fetchDashboardData('silent');
    }, 30_000);
    return () => clearInterval(timer);
  }, [fetchDashboardData]);

  const summary = useMemo(() => {
    const list = inventory?.singleSkuList ?? [];
    const availMap = inventory?.availableForPurchaseStock ?? inventory?.singleSkus ?? {};
    const warehouseMap = inventory?.inWarehouseStock ?? inventory?.singleSkus ?? {};
    const procMap = inventory?.processingStock ?? {};
    const consultMap = inventory?.pendingConsultStock ?? {};
    const reviewMap = inventory?.pendingReviewStock ?? {};
    const backMap = inventory?.backOrderStock ?? {};
    const combos = inventory?.comboAvailability ?? [];

    let totalUnitsOnHold = 0;
    let expiringSoonCount = 0;
    const todayStr = new Date().toISOString().slice(0, 10);
    const todayMs = Date.parse(`${todayStr}T00:00:00`);

    const evaluated: EvaluatedSku[] = list.map((item) => {
      const available = Number(availMap[item.sku] ?? 0);
      const inWarehouse = Number(warehouseMap[item.sku] ?? 0);
      const onHold =
        Number(procMap[item.sku] ?? 0) +
        Number(consultMap[item.sku] ?? 0) +
        Number(reviewMap[item.sku] ?? 0);
      const backorder = Number(backMap[item.sku] ?? 0);
      const threshold = getEffectiveThreshold(item.low_stock_threshold);

      totalUnitsOnHold += onHold;

      if (Array.isArray(item.batches)) {
        for (const b of item.batches) {
          const qty = Number(b.quantity ?? b.remaining_qty ?? 0);
          const rawDate = String(b.expiredDate ?? b.expiry_date ?? '').trim().slice(0, 10);
          if (qty > 0 && rawDate) {
            const expMs = Date.parse(`${rawDate}T00:00:00`);
            if (!Number.isNaN(expMs)) {
              const daysLeft = Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
              if (daysLeft <= 90) {
                expiringSoonCount += 1;
              }
            }
          }
        }
      }

      return {
        sku: item.sku,
        name: item.name,
        available,
        inWarehouse,
        onHold,
        backorder,
        threshold,
        status: getStockStatus(available, threshold),
      };
    });

    const outItems = evaluated
      .filter((i) => i.status === 'out')
      .sort((a, b) => a.available - b.available || b.backorder - a.backorder);
    const lowItems = evaluated
      .filter((i) => i.status === 'low')
      .sort((a, b) => a.available - b.available);
    const healthyItems = evaluated.filter((i) => i.status === 'healthy');

    const priorityItems = [...outItems, ...lowItems].slice(0, 6);

    return {
      totalSkus: evaluated.length,
      totalCombos: combos.length,
      outCount: outItems.length,
      lowCount: lowItems.length,
      healthyCount: healthyItems.length,
      totalUnitsOnHold,
      expiringSoonCount,
      priorityItems,
    };
  }, [inventory]);

  if (loading) {
    return (
      <div className="space-y-6" aria-busy="true" aria-label="Loading dashboard">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div className="space-y-2">
            <div className="h-7 w-48 rounded-lg bg-[#F7F7F5] animate-pulse" />
            <div className="h-4 w-64 rounded bg-[#F7F7F5] animate-pulse" />
          </div>
          <div className="h-10 w-28 rounded-xl bg-[#F7F7F5] animate-pulse" />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="v2-card p-5 space-y-4">
              <div className="h-4 w-28 rounded bg-[#F7F7F5] animate-pulse" />
              <div className="h-10 w-20 rounded bg-[#F7F7F5] animate-pulse" />
              <div className="h-4 w-36 rounded bg-[#F7F7F5] animate-pulse" />
            </div>
          ))}
        </div>

        <div className="v2-card p-5 space-y-3">
          <div className="h-5 w-44 rounded bg-[#F7F7F5] animate-pulse" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-14 w-full rounded-xl bg-[#F7F7F5] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
            5-Second Overview
          </p>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
            Stock Health Today
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            See what needs attention first — updated in real time with V1.
            {lastUpdated ? (
              <span className="ml-1.5 text-[#111111]/70">
                Checked at <span className="v2-num font-medium">{formatTime(lastUpdated)}</span>.
              </span>
            ) : null}
          </p>
        </div>

        <button
          type="button"
          onClick={() => fetchDashboardData('manual')}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] text-sm font-semibold hover:bg-[#F7F7F5] active:scale-[0.99] transition disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Friendly Error Banner */}
      {error ? (
        <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#111111] text-[#FFFFFF]">
              <AlertCircle className="w-4 h-4" />
            </span>
            <div>
              <p className="text-sm font-bold text-[#111111]">Unable to refresh stock data</p>
              <p className="text-sm text-[#55554F]">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => fetchDashboardData('manual')}
            className="min-h-[42px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition self-start sm:self-auto"
          >
            Try Again
          </button>
        </div>
      ) : null}

      {/* 3 High-Clarity Main KPI Cards */}
      <section aria-label="Key stock numbers" className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        {/* Out of Stock (Critical - Black theme) */}
        <Link
          href="/v2/stock?filter=out"
          className="group rounded-2xl border border-[#111111] bg-[#111111] p-5 text-[#FFFFFF] flex flex-col justify-between min-h-[152px] hover:bg-[#1E1E1C] transition"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#FFFFFF]/80">
              Out of Stock
            </span>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#FCC522] text-[#111111]">
              <AlertCircle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-4">
            <p className="v2-num text-4xl font-extrabold tracking-tight leading-none text-[#FFFFFF]">
              {summary.outCount}
            </p>
            <p className="mt-2 text-xs text-[#FFFFFF]/80 flex items-center justify-between gap-2">
              <span>{summary.outCount === 1 ? '1 item needs restock now' : `${summary.outCount} items need restock now`}</span>
              <ArrowRight className="w-4 h-4 shrink-0 text-[#FCC522] group-hover:translate-x-0.5 transition-transform" />
            </p>
          </div>
        </Link>

        {/* Low Stock (Warning - Gold #FCC522 theme) */}
        <Link
          href="/v2/stock?filter=low"
          className="group rounded-2xl border border-[#FCC522] bg-[#FCC522] p-5 text-[#111111] flex flex-col justify-between min-h-[152px] hover:bg-[#F3BC19] transition"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#111111]/85">
              Low Stock
            </span>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#111111] text-[#FCC522]">
              <AlertTriangle className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-4">
            <p className="v2-num text-4xl font-extrabold tracking-tight leading-none text-[#111111]">
              {summary.lowCount}
            </p>
            <p className="mt-2 text-xs font-medium text-[#111111]/85 flex items-center justify-between gap-2">
              <span>{summary.lowCount === 1 ? '1 item running low soon' : `${summary.lowCount} items running low soon`}</span>
              <ArrowRight className="w-4 h-4 shrink-0 text-[#111111] group-hover:translate-x-0.5 transition-transform" />
            </p>
          </div>
        </Link>

        {/* Pending Orders (White card, crisp Black outline) */}
        <Link
          href={pendingOrderRestricted ? '/v2/stock' : '/v2/orders'}
          className="group v2-card p-5 bg-[#FFFFFF] border-[#E5E5E0] hover:border-[#111111] text-[#111111] flex flex-col justify-between min-h-[152px] transition"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase tracking-[0.1em] text-[#55554F]">
              {pendingOrderRestricted ? 'Units On Hold' : 'Pending Orders'}
            </span>
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-[#F7F7F5] border border-[#E5E5E0] text-[#111111]">
              <ClipboardList className="w-4 h-4" />
            </span>
          </div>
          <div className="mt-4">
            <p className="v2-num text-4xl font-extrabold tracking-tight leading-none text-[#111111]">
              {pendingOrderCount !== null ? pendingOrderCount : summary.totalUnitsOnHold}
            </p>
            <p className="mt-2 text-xs text-[#55554F] flex items-center justify-between gap-2">
              <span>
                {pendingOrderCount !== null
                  ? 'Still waiting to be completed'
                  : 'Reserved by active orders'}
              </span>
              <ArrowRight className="w-4 h-4 shrink-0 text-[#111111] group-hover:translate-x-0.5 transition-transform" />
            </p>
          </div>
        </Link>
      </section>

      {/* Store Sync (WooCommerce) Status Strip */}
      <section
        aria-label="Store sync status"
        className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
      >
        <div className="flex items-center gap-3 min-w-0">
          <span
            className={`inline-flex h-2.5 w-2.5 shrink-0 rounded-full ${
              syncStatus.state === 'active'
                ? 'bg-[#FCC522] ring-2 ring-[#111111]'
                : syncStatus.state === 'paused'
                  ? 'bg-[#FCC522]'
                  : 'bg-[#111111]'
            }`}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-xs font-bold text-[#111111] truncate">{syncStatus.label}</p>
            {syncStatus.detail ? (
              <p className="text-[11px] text-[#55554F] truncate">{syncStatus.detail}</p>
            ) : null}
          </div>
        </div>
        <Link
          href="/v2/activity"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-[#111111] underline underline-offset-4 hover:text-[#8A6500] shrink-0 self-start sm:self-auto"
        >
          <span>View Sync Logs</span>
          <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
        </Link>
      </section>

      {/* Quick Snapshot Strip */}
      <section
        aria-label="Catalog summary"
        className="grid grid-cols-2 sm:grid-cols-4 gap-3"
      >
        <Link
          href="/v2/stock?filter=all"
          className="v2-card-muted p-3.5 hover:border-[#111111] transition flex flex-col gap-1"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
            <Package className="w-3.5 h-3.5" />
            Items
          </span>
          <span className="v2-num text-xl font-extrabold text-[#111111]">{summary.totalSkus}</span>
        </Link>

        <Link
          href="/v2/stock?filter=healthy"
          className="v2-card-muted p-3.5 hover:border-[#111111] transition flex flex-col gap-1"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
            <CheckCircle2 className="w-3.5 h-3.5" />
            Healthy
          </span>
          <span className="v2-num text-xl font-extrabold text-[#111111]">{summary.healthyCount}</span>
        </Link>

        <Link
          href="/v2/stock?filter=combos"
          className="v2-card-muted p-3.5 hover:border-[#111111] transition flex flex-col gap-1"
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
            <Layers className="w-3.5 h-3.5" />
            Combos
          </span>
          <span className="v2-num text-xl font-extrabold text-[#111111]">{summary.totalCombos}</span>
        </Link>

        <Link
          href="/v2/stock"
          className={`rounded-2xl border p-3.5 transition flex flex-col gap-1 ${
            summary.expiringSoonCount > 0
              ? 'border-[#FCC522] bg-[#FFF8DF] hover:border-[#111111]'
              : 'border-[#E5E5E0] bg-[#F7F7F5] hover:border-[#111111]'
          }`}
        >
          <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
            <CalendarClock className="w-3.5 h-3.5" />
            Expiring ≤ 90d
          </span>
          <span className="v2-num text-xl font-extrabold text-[#111111]">
            {summary.expiringSoonCount}
          </span>
        </Link>
      </section>

      {/* Today's Priority Actions */}
      <section aria-label="Today's priority actions" className="v2-card p-5">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-[#E5E5E0]">
          <div>
            <h2 className="text-lg font-bold text-[#111111]">Today&apos;s Priority Actions</h2>
            <p className="text-xs text-[#55554F]">
              Check these items first so orders are never delayed.
            </p>
          </div>
          <Link
            href={summary.outCount > 0 ? '/v2/stock?filter=out' : '/v2/stock?filter=low'}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#111111] underline underline-offset-4 hover:text-[#8A6500] transition self-start sm:self-auto"
          >
            <span>View Full Stock List</span>
            <ArrowRight className="w-4 h-4" />
          </Link>
        </div>

        {summary.priorityItems.length === 0 ? (
          <div className="py-10 text-center space-y-2">
            <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-full border border-[#111111] bg-[#FFFFFF] text-[#111111]">
              <CheckCircle2 className="w-5 h-5" />
            </span>
            <p className="text-base font-bold text-[#111111]">All items look healthy right now</p>
            <p className="text-sm text-[#55554F] max-w-sm mx-auto">
              There are no out-of-stock or low-stock items at the moment.
            </p>
            <div className="pt-2">
              <Link
                href="/v2/stock"
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition"
              >
                <span>Browse All Stock</span>
                <ArrowRight className="w-4 h-4" />
              </Link>
            </div>
          </div>
        ) : (
          <ul className="divide-y divide-[#E5E5E0]">
            {summary.priorityItems.map((item) => {
              const isOut = item.status === 'out';
              const targetHref = isOut ? '/v2/stock?filter=out' : '/v2/stock?filter=low';
              return (
                <li key={item.sku}>
                  <Link
                    href={targetHref}
                    className="py-3.5 flex items-center justify-between gap-3 hover:bg-[#F7F7F5] -mx-2 px-2 rounded-xl transition min-h-[60px]"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold whitespace-nowrap ${
                            isOut
                              ? 'bg-[#111111] text-[#FFFFFF]'
                              : 'bg-[#FCC522] text-[#111111]'
                          }`}
                        >
                          {isOut ? (
                            <AlertCircle className="w-3 h-3" />
                          ) : (
                            <AlertTriangle className="w-3 h-3" />
                          )}
                          {isOut ? 'Out of Stock' : 'Low Stock'}
                        </span>
                        <span className="text-xs font-mono text-[#55554F] uppercase">
                          {item.sku}
                        </span>
                      </div>
                      <p className="mt-1 text-sm font-semibold text-[#111111] truncate">
                        {item.name}
                      </p>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="v2-num text-lg font-extrabold text-[#111111] leading-none">
                        {item.available}
                      </p>
                      <p className="mt-1 text-[11px] text-[#55554F]">
                        {isOut && item.backorder > 0
                          ? `${item.backorder} backorder`
                          : 'available'}
                      </p>
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Gentle V1 Bridge Note */}
      <section className="v2-card-muted p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-sm font-bold text-[#111111]">
            Looking for Stock Count, Restock, or Forecasting?
          </p>
          <p className="text-sm text-[#55554F]">
            Those tools are still running in the Classic View (V1) while we move them into V2.
            Both views share the exact same live stock numbers.
          </p>
        </div>
        <Link
          href="/"
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] text-sm font-semibold hover:bg-[#111111] hover:text-[#FFFFFF] transition whitespace-nowrap shrink-0 self-start sm:self-auto"
        >
          <span>Open Classic View (V1)</span>
          <ArrowRight className="w-4 h-4" />
        </Link>
      </section>
    </div>
  );
}

export default V2Dashboard;
