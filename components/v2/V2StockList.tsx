'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Layers,
  RefreshCw,
  Search,
  X,
} from 'lucide-react';

interface ActiveBatch {
  batchId?: string | null;
  expiredDate?: string | null;
  quantity?: number;
  batch_number?: string;
  expiry_date?: string | null;
  remaining_qty?: number;
}

interface NormalizedBatch {
  key: string;
  batchId: string | null;
  rawDate: string;
  formattedDate: string;
  quantity: number;
  daysLeft: number | null;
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

type FilterKey = 'all' | 'out' | 'low' | 'healthy' | 'combos';
type StockStatus = 'out' | 'low' | 'healthy';

interface SingleRow {
  kind: 'single';
  sku: string;
  name: string;
  available: number;
  inWarehouse: number;
  processing: number;
  pendingConsult: number;
  pendingReview: number;
  backorder: number;
  threshold: number;
  status: StockStatus;
  batches: NormalizedBatch[];
}

interface ComboRow {
  kind: 'combo';
  sku: string;
  name: string;
  maxAvailable: number;
  limitingComponent: string;
  threshold: number;
  status: StockStatus;
}

const DEFAULT_LOW_THRESHOLD = 10;

function parseFilterParam(raw: string | null): FilterKey {
  if (raw === 'out' || raw === 'low' || raw === 'healthy' || raw === 'combos') {
    return raw;
  }
  return 'all';
}

function getEffectiveThreshold(raw: number | null | undefined): number {
  if (typeof raw === 'number' && raw >= 0) return raw;
  return DEFAULT_LOW_THRESHOLD;
}

function getStockStatus(available: number, threshold: number): StockStatus {
  if (available <= 0) return 'out';
  if (threshold > 0 && available <= threshold) return 'low';
  return 'healthy';
}

function normalizeBatches(rawBatches?: ActiveBatch[]): NormalizedBatch[] {
  if (!Array.isArray(rawBatches) || rawBatches.length === 0) return [];
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayMs = Date.parse(`${todayStr}T00:00:00`);

  return rawBatches
    .map((b, idx) => {
      const rawDate = String(b.expiredDate ?? b.expiry_date ?? '').trim();
      const quantity = Number(b.quantity ?? b.remaining_qty ?? 0);
      if (!rawDate) return null;
      const dateOnly = rawDate.slice(0, 10);
      const expMs = Date.parse(`${dateOnly}T00:00:00`);
      const daysLeft = Number.isNaN(expMs)
        ? null
        : Math.ceil((expMs - todayMs) / (1000 * 60 * 60 * 24));
      const formattedDate = formatExpiry(dateOnly) ?? rawDate;
      return {
        key: `${b.batchId ?? 'b'}-${rawDate}-${idx}`,
        batchId: b.batchId ?? b.batch_number ?? null,
        rawDate: dateOnly,
        formattedDate,
        quantity,
        daysLeft,
      };
    })
    .filter((b): b is NormalizedBatch => b !== null && b.quantity > 0)
    .sort((a, b) => a.rawDate.localeCompare(b.rawDate));
}

function BatchExpiryList({ batches }: { batches: NormalizedBatch[] }) {
  if (batches.length === 0) {
    return <span className="text-xs text-[#55554F]">—</span>;
  }

  return (
    <div className="space-y-1.5">
      {batches.map((batch) => {
        const isExpired = batch.daysLeft !== null && batch.daysLeft < 0;
        const isSoon = batch.daysLeft !== null && batch.daysLeft >= 0 && batch.daysLeft <= 90;
        const badgeClass = isExpired
          ? 'bg-[#111111] text-[#FFFFFF] border-[#111111]'
          : isSoon
          ? 'bg-[#FCC522] text-[#111111] border-[#FCC522]'
          : 'bg-[#F7F7F5] text-[#111111] border-[#E5E5E0]';

        return (
          <div key={batch.key} className="flex items-center gap-2 whitespace-nowrap">
            <span
              title={
                isExpired
                  ? 'Expired'
                  : isSoon && batch.daysLeft !== null
                  ? `Expires in ${batch.daysLeft} days`
                  : undefined
              }
              className={`inline-flex items-center rounded-lg border px-2 py-0.5 text-[11px] font-semibold v2-num ${badgeClass}`}
            >
              {batch.formattedDate}
            </span>
            <span className="text-xs font-bold text-[#111111] v2-num">
              Qty: {batch.quantity}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function formatExpiry(raw?: string | null): string | null {
  if (!raw) return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('en-MY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function StatusPill({ status }: { status: StockStatus }) {
  if (status === 'out') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-[11px] font-bold text-[#FFFFFF] whitespace-nowrap">
        <AlertCircle className="w-3 h-3 shrink-0" />
        Out of Stock
      </span>
    );
  }
  if (status === 'low') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FCC522] px-2.5 py-1 text-[11px] font-bold text-[#111111] whitespace-nowrap">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Low Stock
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full border border-[#111111]/25 bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#111111] whitespace-nowrap">
      <CheckCircle2 className="w-3 h-3 shrink-0" />
      Healthy
    </span>
  );
}

export function V2StockList() {
  const searchParams = useSearchParams();
  const initialFilter = parseFilterParam(searchParams.get('filter'));

  const [activeFilter, setActiveFilter] = useState<FilterKey>(initialFilter);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [inventory, setInventory] = useState<InventoryApiResponse | null>(null);

  useEffect(() => {
    setActiveFilter(parseFilterParam(searchParams.get('filter')));
  }, [searchParams]);

  const fetchInventory = useCallback(async (mode: 'initial' | 'manual' | 'silent' = 'initial') => {
    if (mode === 'manual') setRefreshing(true);
    else if (mode === 'initial') setLoading(true);
    if (mode !== 'silent') setError(null);

    try {
      const res = await fetch('/api/inventory', { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Could not load the stock list right now.');
      }
      const data: InventoryApiResponse = await res.json();
      if (!data.success) {
        throw new Error(data.error || 'Could not load the stock list right now.');
      }
      setInventory(data);
    } catch (err) {
      if (mode !== 'silent') {
        setError(err instanceof Error ? err.message : 'Something went wrong while loading stock.');
      }
    } finally {
      if (mode !== 'silent') {
        setLoading(false);
        setRefreshing(false);
      }
    }
  }, []);

  useEffect(() => {
    fetchInventory('initial');
    const timer = setInterval(() => {
      fetchInventory('silent');
    }, 30_000);
    return () => clearInterval(timer);
  }, [fetchInventory]);

  const { singleRows, comboRows, counts } = useMemo(() => {
    const list = inventory?.singleSkuList ?? [];
    const availMap = inventory?.availableForPurchaseStock ?? inventory?.singleSkus ?? {};
    const warehouseMap = inventory?.inWarehouseStock ?? inventory?.singleSkus ?? {};
    const procMap = inventory?.processingStock ?? {};
    const consultMap = inventory?.pendingConsultStock ?? {};
    const reviewMap = inventory?.pendingReviewStock ?? {};
    const backMap = inventory?.backOrderStock ?? {};
    const combos = inventory?.comboAvailability ?? [];

    const singles: SingleRow[] = list
      .map((item) => {
        const available = Number(availMap[item.sku] ?? 0);
        const inWarehouse = Number(warehouseMap[item.sku] ?? 0);
        const processing = Number(procMap[item.sku] ?? 0);
        const pendingConsult = Number(consultMap[item.sku] ?? 0);
        const pendingReview = Number(reviewMap[item.sku] ?? 0);
        const backorder = Number(backMap[item.sku] ?? 0);
        const threshold = getEffectiveThreshold(item.low_stock_threshold);
        const status = getStockStatus(available, threshold);
        const batches = normalizeBatches(item.batches);

        return {
          kind: 'single' as const,
          sku: item.sku,
          name: item.name,
          available,
          inWarehouse,
          processing,
          pendingConsult,
          pendingReview,
          backorder,
          threshold,
          status,
          batches,
        };
      })
      .sort((a, b) => {
        const rank: Record<StockStatus, number> = { out: 0, low: 1, healthy: 2 };
        if (rank[a.status] !== rank[b.status]) return rank[a.status] - rank[b.status];
        return a.available - b.available || a.name.localeCompare(b.name);
      });

    const mappedCombos: ComboRow[] = combos
      .map((c) => {
        const threshold = getEffectiveThreshold(c.low_stock_threshold);
        return {
          kind: 'combo' as const,
          sku: c.sku,
          name: c.name,
          maxAvailable: Number(c.maxAvailable ?? 0),
          limitingComponent: c.limitingComponent || '—',
          threshold,
          status: getStockStatus(Number(c.maxAvailable ?? 0), threshold),
        };
      })
      .sort((a, b) => a.maxAvailable - b.maxAvailable || a.name.localeCompare(b.name));

    return {
      singleRows: singles,
      comboRows: mappedCombos,
      counts: {
        all: singles.length,
        out: singles.filter((i) => i.status === 'out').length,
        low: singles.filter((i) => i.status === 'low').length,
        healthy: singles.filter((i) => i.status === 'healthy').length,
        combos: mappedCombos.length,
      },
    };
  }, [inventory]);

  const query = searchQuery.trim().toLowerCase();

  const visibleSingles = useMemo(() => {
    if (activeFilter === 'combos') return [];
    return singleRows.filter((row) => {
      if (activeFilter !== 'all' && row.status !== activeFilter) return false;
      if (!query) return true;
      return (
        row.name.toLowerCase().includes(query) ||
        row.sku.toLowerCase().includes(query)
      );
    });
  }, [singleRows, activeFilter, query]);

  const visibleCombos = useMemo(() => {
    if (activeFilter !== 'combos') return [];
    return comboRows.filter((row) => {
      if (!query) return true;
      return (
        row.name.toLowerCase().includes(query) ||
        row.sku.toLowerCase().includes(query) ||
        row.limitingComponent.toLowerCase().includes(query)
      );
    });
  }, [comboRows, activeFilter, query]);

  const filterChips: { key: FilterKey; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: counts.all },
    { key: 'out', label: 'Out of Stock', count: counts.out },
    { key: 'low', label: 'Low Stock', count: counts.low },
    { key: 'healthy', label: 'Healthy', count: counts.healthy },
    { key: 'combos', label: 'Combos', count: counts.combos },
  ];

  const handleFilterClick = (key: FilterKey) => {
    setActiveFilter(key);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (key === 'all') url.searchParams.delete('filter');
      else url.searchParams.set('filter', key);
      window.history.replaceState({}, '', url.toString());
    }
  };

  const showingCount = activeFilter === 'combos' ? visibleCombos.length : visibleSingles.length;
  const totalForTab = activeFilter === 'combos' ? comboRows.length : singleRows.length;

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
            Live Stock Check
          </p>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
            Stock List &amp; Alerts
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Search any item code or name to check what is available right now.
          </p>
        </div>

        <button
          type="button"
          onClick={() => fetchInventory('manual')}
          disabled={refreshing || loading}
          className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] text-sm font-semibold hover:bg-[#F7F7F5] transition disabled:opacity-60 self-start sm:self-auto"
        >
          <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
        </button>
      </div>

      {/* Search + Filter Controls */}
      <div className="space-y-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#55554F]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by product name or SKU code..."
            aria-label="Search stock items"
            className="w-full min-h-[48px] pl-10 pr-10 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] placeholder:text-[#55554F]/75 focus:border-[#111111] focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#55554F] hover:bg-[#F7F7F5] hover:text-[#111111]"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        {/* Status Filter Chips */}
        <div
          className="flex items-center gap-2 overflow-x-auto v2-no-scrollbar pb-1"
          role="tablist"
          aria-label="Filter stock by status"
        >
          {filterChips.map((chip) => {
            const isActive = activeFilter === chip.key;
            return (
              <button
                key={chip.key}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => handleFilterClick(chip.key)}
                className={`inline-flex items-center gap-2 min-h-[42px] px-4 rounded-full text-sm font-semibold whitespace-nowrap shrink-0 border transition ${
                  isActive
                    ? 'bg-[#111111] border-[#111111] text-[#FFFFFF]'
                    : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
                }`}
              >
                <span>{chip.label}</span>
                <span
                  className={`v2-num inline-flex items-center justify-center rounded-full px-2 py-0.5 text-[11px] font-bold ${
                    isActive
                      ? 'bg-[#FCC522] text-[#111111]'
                      : 'bg-[#F7F7F5] text-[#111111]'
                  }`}
                >
                  {chip.count}
                </span>
              </button>
            );
          })}
        </div>

        {!loading && !error ? (
          <p className="text-xs text-[#55554F]">
            Showing <span className="v2-num font-semibold text-[#111111]">{showingCount}</span> of{' '}
            <span className="v2-num font-semibold text-[#111111]">{totalForTab}</span>{' '}
            {activeFilter === 'combos' ? 'combo packs' : 'items'}.
          </p>
        ) : null}
      </div>

      {/* Error State */}
      {error ? (
        <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <span className="mt-0.5 inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111111] text-[#FFFFFF]">
              <AlertCircle className="w-4 h-4" />
            </span>
            <div>
              <p className="text-sm font-bold text-[#111111]">Could not load stock list</p>
              <p className="text-sm text-[#55554F]">{error}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => fetchInventory('manual')}
            className="min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition self-start sm:self-auto"
          >
            Try Again
          </button>
        </div>
      ) : null}

      {/* Loading Skeleton */}
      {loading ? (
        <div className="space-y-3" aria-busy="true" aria-label="Loading stock items">
          {[1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="v2-card p-4 space-y-3">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-1.5 flex-1">
                  <div className="h-4 w-24 rounded bg-[#F7F7F5] animate-pulse" />
                  <div className="h-5 w-2/3 rounded bg-[#F7F7F5] animate-pulse" />
                </div>
                <div className="h-6 w-24 rounded-full bg-[#F7F7F5] animate-pulse" />
              </div>
              <div className="grid grid-cols-3 gap-2 pt-2 border-t border-[#E5E5E0]">
                <div className="h-9 rounded bg-[#F7F7F5] animate-pulse" />
                <div className="h-9 rounded bg-[#F7F7F5] animate-pulse" />
                <div className="h-9 rounded bg-[#F7F7F5] animate-pulse" />
              </div>
            </div>
          ))}
        </div>
      ) : null}

      {/* Empty State */}
      {!loading && !error && showingCount === 0 ? (
        <div className="v2-card p-10 text-center space-y-2">
          <p className="text-base font-bold text-[#111111]">No matching items found</p>
          <p className="text-sm text-[#55554F]">
            {searchQuery
              ? `No results for "${searchQuery}". Try a shorter word or check another filter.`
              : 'There are no items under this filter right now.'}
          </p>
          {(searchQuery || activeFilter !== 'all') ? (
            <div className="pt-2">
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  handleFilterClick('all');
                }}
                className="min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition"
              >
                Show All Items
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Single SKU Results */}
      {!loading && !error && activeFilter !== 'combos' && visibleSingles.length > 0 ? (
        <>
          {/* Mobile Card Layout (zero horizontal scroll) */}
          <div className="space-y-3 md:hidden">
            {visibleSingles.map((row) => (
              <article key={row.sku} className="v2-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-mono font-medium uppercase text-[#55554F]">
                      {row.sku}
                    </p>
                    <h2 className="mt-0.5 text-[15px] font-bold leading-snug text-[#111111]">
                      {row.name}
                    </h2>
                  </div>
                  <StatusPill status={row.status} />
                </div>

                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-[#E5E5E0]">
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Available
                    </p>
                    <p className="v2-num mt-0.5 text-lg font-extrabold text-[#111111]">
                      {row.available}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Warehouse
                    </p>
                    <p className="v2-num mt-0.5 text-lg font-bold text-[#111111]">
                      {row.inWarehouse}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Backorder
                    </p>
                    <p className="v2-num mt-0.5 text-lg font-bold text-[#111111]">
                      {row.backorder > 0 ? row.backorder : '—'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-2 py-2">
                    <p className="text-[9.5px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Processing
                    </p>
                    <p className="v2-num mt-0.5 text-sm font-bold text-[#111111]">
                      {row.processing > 0 ? row.processing : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-2 py-2">
                    <p className="text-[9.5px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Pending Consult
                    </p>
                    <p className="v2-num mt-0.5 text-sm font-bold text-[#111111]">
                      {row.pendingConsult > 0 ? row.pendingConsult : '—'}
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-2 py-2">
                    <p className="text-[9.5px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Pending Review
                    </p>
                    <p className="v2-num mt-0.5 text-sm font-bold text-[#111111]">
                      {row.pendingReview > 0 ? row.pendingReview : '—'}
                    </p>
                  </div>
                </div>

                {row.threshold > 0 ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#55554F]">
                    <span>
                      Low alert at <strong className="v2-num text-[#111111]">{row.threshold}</strong>
                    </span>
                  </div>
                ) : null}

                {row.batches.length > 0 ? (
                  <div className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5]/60 p-3 space-y-2">
                    <p className="text-[10px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                      Expiry by Batch
                    </p>
                    <BatchExpiryList batches={row.batches} />
                  </div>
                ) : null}
              </article>
            ))}
          </div>

          {/* Desktop Clean Table */}
          <div className="hidden md:block v2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F7F5] border-b border-[#E5E5E0] text-[11px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                    <th className="py-3.5 px-4">Item</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-3 text-right">Available</th>
                    <th className="py-3.5 px-3 text-right">In Warehouse</th>
                    <th className="py-3.5 px-3 text-right">Processing</th>
                    <th className="py-3.5 px-3 text-right">Pending Consult</th>
                    <th className="py-3.5 px-3 text-right">Pending Review</th>
                    <th className="py-3.5 px-3 text-right">Backorder</th>
                    <th className="py-3.5 px-3 text-right">Low Alert</th>
                    <th className="py-3.5 px-4">Expiry by Batch</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E0] text-sm">
                  {visibleSingles.map((row) => (
                    <tr
                      key={row.sku}
                      className="hover:bg-[#F7F7F5]/70 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-[#111111]">{row.name}</p>
                        <p className="text-xs font-mono uppercase text-[#55554F]">{row.sku}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusPill status={row.status} />
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num font-extrabold text-[#111111]">
                        {row.available}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num text-[#111111]">
                        {row.inWarehouse}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num text-[#111111]">
                        {row.processing > 0 ? row.processing : <span className="text-[#55554F]">—</span>}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num text-[#111111]">
                        {row.pendingConsult > 0 ? row.pendingConsult : <span className="text-[#55554F]">—</span>}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num text-[#111111]">
                        {row.pendingReview > 0 ? row.pendingReview : <span className="text-[#55554F]">—</span>}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num font-semibold text-[#111111]">
                        {row.backorder > 0 ? row.backorder : <span className="text-[#55554F]">—</span>}
                      </td>
                      <td className="py-3.5 px-3 text-right v2-num text-[#55554F]">
                        {row.threshold > 0 ? row.threshold : 'Off'}
                      </td>
                      <td className="py-3.5 px-4 align-top">
                        <BatchExpiryList batches={row.batches} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}

      {/* Combo Pack Results */}
      {!loading && !error && activeFilter === 'combos' && visibleCombos.length > 0 ? (
        <>
          {/* Mobile Card Layout */}
          <div className="space-y-3 md:hidden">
            {visibleCombos.map((row) => (
              <article key={row.sku} className="v2-card p-4 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="inline-flex items-center gap-1 text-xs font-mono uppercase text-[#55554F]">
                      <Layers className="w-3.5 h-3.5" />
                      {row.sku}
                    </p>
                    <h2 className="mt-0.5 text-[15px] font-bold leading-snug text-[#111111]">
                      {row.name}
                    </h2>
                  </div>
                  <StatusPill status={row.status} />
                </div>

                <div className="grid grid-cols-2 gap-2 pt-3 border-t border-[#E5E5E0]">
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Can Make Now
                    </p>
                    <p className="v2-num mt-0.5 text-lg font-extrabold text-[#111111]">
                      {row.maxAvailable}
                    </p>
                  </div>
                  <div className="rounded-xl bg-[#F7F7F5] px-3 py-2 min-w-0">
                    <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Limited By
                    </p>
                    <p className="mt-0.5 text-sm font-mono font-bold text-[#111111] uppercase truncate">
                      {row.limitingComponent}
                    </p>
                  </div>
                </div>
              </article>
            ))}
          </div>

          {/* Desktop Table */}
          <div className="hidden md:block v2-card overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-[#F7F7F5] border-b border-[#E5E5E0] text-[11px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                    <th className="py-3.5 px-4">Combo Pack</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4 text-right">Can Make Now</th>
                    <th className="py-3.5 px-4">Limited By Item</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E5E0] text-sm">
                  {visibleCombos.map((row) => (
                    <tr
                      key={row.sku}
                      className="hover:bg-[#F7F7F5]/70 transition-colors"
                    >
                      <td className="py-3.5 px-4">
                        <p className="font-semibold text-[#111111]">{row.name}</p>
                        <p className="text-xs font-mono uppercase text-[#55554F]">{row.sku}</p>
                      </td>
                      <td className="py-3.5 px-4">
                        <StatusPill status={row.status} />
                      </td>
                      <td className="py-3.5 px-4 text-right v2-num font-extrabold text-[#111111]">
                        {row.maxAvailable}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs uppercase text-[#111111]">
                        {row.limitingComponent}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}

export default V2StockList;
