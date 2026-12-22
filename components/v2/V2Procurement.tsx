'use client';

import { useEffect, useMemo, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Search,
  RefreshCw,
  AlertCircle,
  Truck,
  ArrowLeft,
  ArrowRight,
  Calendar,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import {
  evaluateStockChangeSafety,
  evaluateBackgroundAnomaly,
  type StockOperation,
  type StockChangeSafetyResult,
  type BackgroundAnomalyResult,
} from '@/lib/v2/smartCheck';
import SmartConfirmModal from '@/components/v2/SmartConfirmModal';
import SmartCheckToast from '@/components/v2/SmartCheckToast';
import type { V2InventoryResponse } from '@/lib/v2/types';

interface SkuOption {
  sku: string;
  name: string;
  inWarehouse: number;
  availableForPurchase: number;
}

interface UpdateSuccessInfo {
  sku: string;
  name: string;
  operation: StockOperation;
  before: number;
  after: number;
  delta: number;
  batchId?: string;
  expiredDate?: string;
  availableForPurchase?: number;
}

const QUICK_ADD_CHIPS = [10, 50, 100];

const OPERATION_LABELS: Record<StockOperation, { label: string; short: string; helper: string }> = {
  add: {
    label: 'Stock In (Add)',
    short: 'Add Stock',
    helper: 'Use this when new stock arrives from your supplier. Expiry date is required.',
  },
  subtract: {
    label: 'Stock Out (Remove)',
    short: 'Remove Stock',
    helper: 'Use this to take out damaged, expired, or used units from the shelf.',
  },
  set: {
    label: 'Set Exact Count',
    short: 'Set Count',
    helper: 'Use this to replace the current total with the exact number you counted. A short note is required.',
  },
};

export default function V2Procurement() {
  const [skus, setSkus] = useState<SkuOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [selectedSku, setSelectedSku] = useState('');
  const [operation, setOperation] = useState<StockOperation>('add');
  const [quantity, setQuantity] = useState('');
  const [expiredDate, setExpiredDate] = useState('');
  const [notes, setNotes] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [lastSuccess, setLastSuccess] = useState<UpdateSuccessInfo | null>(null);

  // Tier 1 modal & Tier 2 toast state
  const [pendingSafety, setPendingSafety] = useState<StockChangeSafetyResult | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [anomalyToast, setAnomalyToast] = useState<BackgroundAnomalyResult | null>(null);
  const [lastReviewedSku, setLastReviewedSku] = useState<string | null>(null);

  const loadInventory = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/inventory?t=${Date.now()}`, { cache: 'no-store' });
      const data: V2InventoryResponse = await res.json();
      if (!res.ok || !data.success) {
        throw new Error('Could not load item list.');
      }

      const inWarehouseMap = data.inWarehouseStock || data.singleSkus || {};
      const availableMap = data.availableForPurchaseStock || {};
      const list: SkuOption[] = (data.singleSkuList || []).map((item) => ({
        sku: item.sku,
        name: item.name,
        inWarehouse: Number(inWarehouseMap[item.sku] ?? 0),
        availableForPurchase: Number(availableMap[item.sku] ?? 0),
      }));
      list.sort((a, b) => a.name.localeCompare(b.name));
      setSkus(list);
    } catch {
      setLoadError('Unable to load your items right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInventory();
  }, [loadInventory]);

  const filteredSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return skus;
    return skus.filter(
      (item) =>
        item.name.toLowerCase().includes(q) || item.sku.toLowerCase().includes(q)
    );
  }, [skus, search]);

  const activeItem = useMemo(
    () => skus.find((item) => item.sku === selectedSku) || null,
    [skus, selectedSku]
  );

  const parsedQty = useMemo(() => {
    const n = Number(quantity);
    if (!quantity.trim() || !Number.isFinite(n) || !Number.isInteger(n)) return null;
    return n;
  }, [quantity]);

  const previewCalc = useMemo(() => {
    if (!activeItem || parsedQty === null) return null;
    const before = activeItem.inWarehouse;
    let after = before;
    let delta = 0;

    if (operation === 'add') {
      delta = parsedQty;
      after = before + parsedQty;
    } else if (operation === 'subtract') {
      delta = -parsedQty;
      after = before - parsedQty;
    } else {
      after = parsedQty;
      delta = after - before;
    }

    return { before, after, delta };
  }, [activeItem, operation, parsedQty]);

  const executeSave = async () => {
    if (!activeItem || parsedQty === null || !previewCalc) return;

    setSubmitting(true);
    setFormError(null);
    setShowConfirmModal(false);

    try {
      const payload = {
        sku: activeItem.sku,
        quantity: parsedQty,
        operation,
        notes: notes.trim(),
        ...(operation === 'add' ? { expiredDate } : {}),
      };

      const res = await fetchWithRole('/api/procurement/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });

      const data = await res.json();

      if (res.status === 403) {
        setFormError('You do not have permission to update stock. Ask an Admin if you need access.');
        return;
      }

      if (!res.ok || !data.success) {
        setFormError(data.error || 'Could not save this stock update. Please try again.');
        return;
      }

      const newQty = Number(data.newLocalQuantity ?? Math.max(0, previewCalc.after));
      const actualDelta = newQty - previewCalc.before;

      setLastSuccess({
        sku: activeItem.sku,
        name: activeItem.name,
        operation,
        before: previewCalc.before,
        after: newQty,
        delta: actualDelta,
        batchId: data.batchId,
        expiredDate: data.expiredDate,
        availableForPurchase: data.availableForPurchase,
      });

      // Run Tier 2 background anomaly check (non-blocking)
      const anomaly = evaluateBackgroundAnomaly({
        sku: activeItem.sku,
        name: activeItem.name,
        before: previewCalc.before,
        after: newQty,
        delta: actualDelta,
        actionLabel: OPERATION_LABELS[operation].short,
      });
      if (anomaly) {
        setLastReviewedSku(activeItem.sku);
        setAnomalyToast(anomaly);
      }

      // Refresh local SKU count immediately
      setSkus((prev) =>
        prev.map((item) =>
          item.sku === activeItem.sku
            ? {
                ...item,
                inWarehouse: newQty,
                availableForPurchase: Number(
                  data.availableForPurchase ?? item.availableForPurchase
                ),
              }
            : item
        )
      );

      setQuantity('');
      setExpiredDate('');
      setNotes('');
      setPendingSafety(null);
    } catch {
      setFormError('Connection error while saving. Please check your internet and try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setLastSuccess(null);

    if (!activeItem) {
      setFormError('Please pick an item first.');
      return;
    }

    if (parsedQty === null || parsedQty < 0) {
      setFormError('Please enter a whole number (0 or higher).');
      return;
    }

    if (operation !== 'set' && parsedQty === 0) {
      setFormError('Please enter a number greater than 0.');
      return;
    }

    if (operation === 'add' && !expiredDate.trim()) {
      setFormError('Expiry date is required when adding new stock.');
      return;
    }

    if (operation === 'set' && !notes.trim()) {
      setFormError('Please add a short note explaining why you are setting an exact count.');
      return;
    }

    if (!previewCalc) return;

    // Tier 1 instant safety check (< 50ms)
    const safety = evaluateStockChangeSafety({
      sku: activeItem.sku,
      name: activeItem.name,
      currentQty: previewCalc.before,
      delta: previewCalc.delta,
      operation,
      newQty: previewCalc.after,
    });

    if (safety.requiresConfirm) {
      setPendingSafety(safety);
      setShowConfirmModal(true);
      return;
    }

    executeSave();
  };

  const handleQuickAdd = (amount: number) => {
    const current = parsedQty ?? 0;
    setQuantity(String(current + amount));
    setFormError(null);
  };

  const handleReviewAnomaly = () => {
    if (lastReviewedSku) {
      setSelectedSku(lastReviewedSku);
    }
    setAnomalyToast(null);
  };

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
            Restock &amp; Update Stock
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Record incoming shipments, remove damaged units, or set an exact count.
          </p>
        </div>

        <button
          type="button"
          onClick={loadInventory}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 self-start rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] transition-colors hover:border-[#111111] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Items
        </button>
      </div>

      {/* Load Error */}
      {loadError && (
        <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4">
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
            <div className="flex-1">
              <p className="text-sm font-bold text-[#111111]">{loadError}</p>
              <button
                type="button"
                onClick={loadInventory}
                className="mt-2 inline-flex min-h-[38px] items-center rounded-xl bg-[#111111] px-4 text-xs font-semibold text-[#FFFFFF]"
              >
                Try Again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Last Success Banner */}
      {lastSuccess && (
        <div className="rounded-2xl border-2 border-[#111111] bg-[#FCC522] p-4">
          <div className="flex items-start gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#111111] text-[#FCC522]">
              <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-bold text-[#111111]">Stock updated!</p>
              <p className="mt-0.5 text-xs text-[#111111]">
                <span className="font-bold">{lastSuccess.sku}</span> · {lastSuccess.name}
              </p>
              <p className="v2-num mt-1 text-xs font-bold text-[#111111]">
                {lastSuccess.before} → {lastSuccess.after} units (
                {lastSuccess.delta >= 0 ? `+${lastSuccess.delta}` : lastSuccess.delta})
              </p>
              {lastSuccess.batchId && (
                <p className="mt-1 text-[11px] font-medium text-[#111111]">
                  Batch: {lastSuccess.batchId}
                  {lastSuccess.expiredDate ? ` · Expires ${lastSuccess.expiredDate}` : ''}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Step 1: Pick Item */}
        <section className="space-y-3 rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 sm:p-5 lg:col-span-5">
          <div className="flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FCC522]">
              1
            </span>
            <h2 className="text-base font-bold text-[#111111]">Pick an Item</h2>
          </div>

          <div className="relative">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#55554F]"
              aria-hidden="true"
            />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by name or code..."
              className="min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] pl-10 pr-4 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:bg-[#FFFFFF] focus:outline-none"
            />
          </div>

          {loading ? (
            <div className="space-y-2">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 animate-pulse rounded-xl bg-[#F7F7F5]" />
              ))}
            </div>
          ) : filteredSkus.length === 0 ? (
            <div className="rounded-xl bg-[#F7F7F5] p-6 text-center">
              <p className="text-sm font-semibold text-[#111111]">No matching items found.</p>
              <p className="mt-1 text-xs text-[#55554F]">Try a different word or code.</p>
            </div>
          ) : (
            <div className="max-h-[340px] space-y-2 overflow-y-auto pr-1 lg:max-h-[440px]">
              {filteredSkus.map((item) => {
                const isSelected = item.sku === selectedSku;
                return (
                  <button
                    key={item.sku}
                    type="button"
                    onClick={() => {
                      setSelectedSku(item.sku);
                      setFormError(null);
                    }}
                    className={`flex min-h-[60px] w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[#111111] bg-[#FCC522] text-[#111111]'
                        : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{item.name}</p>
                      <p className="truncate text-xs text-[#111111]/75">{item.sku}</p>
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="v2-num text-base font-bold">{item.inWarehouse}</p>
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#111111]/70">
                        In Stock
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 2: Update Form */}
        <section className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 sm:p-5 lg:col-span-7">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FCC522]">
              2
            </span>
            <h2 className="text-base font-bold text-[#111111]">Enter Update Details</h2>
          </div>

          {!activeItem ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#E5E5E0] bg-[#F7F7F5] p-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
                <Truck className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="text-sm font-bold text-[#111111]">Pick an item to get started</p>
              <p className="mt-1 max-w-xs text-xs text-[#55554F]">
                Select any item from the list to add incoming stock, remove units, or set an exact count.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              {/* Selected Item Banner */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[#111111]">{activeItem.name}</p>
                  <p className="text-xs text-[#55554F]">{activeItem.sku}</p>
                </div>
                <div className="shrink-0 text-right">
                  <p className="v2-num text-xl font-bold text-[#111111]">
                    {activeItem.inWarehouse}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                    Current
                  </p>
                </div>
              </div>

              {/* Action Type */}
              <div>
                <label className="mb-2 block text-xs font-bold uppercase tracking-wide text-[#111111]">
                  What are you doing?
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {(['add', 'subtract', 'set'] as StockOperation[]).map((op) => {
                    const active = operation === op;
                    return (
                      <button
                        key={op}
                        type="button"
                        onClick={() => {
                          setOperation(op);
                          setFormError(null);
                        }}
                        className={`min-h-[44px] rounded-xl border px-3 text-xs font-bold transition-colors ${
                          active
                            ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
                            : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                        }`}
                      >
                        {OPERATION_LABELS[op].label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-2 text-xs text-[#55554F]">{OPERATION_LABELS[operation].helper}</p>
              </div>

              {/* Quantity Input + Quick Chips */}
              <div>
                <label
                  htmlFor="v2-restock-qty"
                  className="mb-2 block text-xs font-bold uppercase tracking-wide text-[#111111]"
                >
                  {operation === 'set' ? 'Exact Count on Shelf' : 'Quantity'}
                </label>
                <input
                  id="v2-restock-qty"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  step={1}
                  value={quantity}
                  onChange={(e) => {
                    setQuantity(e.target.value);
                    setFormError(null);
                  }}
                  placeholder={operation === 'set' ? 'Enter exact number' : 'Enter amount'}
                  className="v2-num min-h-[52px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-lg font-bold text-[#111111] placeholder:text-sm placeholder:font-normal placeholder:text-[#55554F] focus:border-[#111111] focus:outline-none"
                />

                {operation === 'add' && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    {QUICK_ADD_CHIPS.map((chip) => (
                      <button
                        key={chip}
                        type="button"
                        onClick={() => handleQuickAdd(chip)}
                        className="v2-num min-h-[40px] rounded-full border border-[#111111] bg-[#F7F7F5] px-4 text-xs font-bold text-[#111111] transition-colors hover:bg-[#FCC522]"
                      >
                        +{chip}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Expiry Date (required for Add) */}
              {operation === 'add' && (
                <div>
                  <label
                    htmlFor="v2-restock-expiry"
                    className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-[#111111]"
                  >
                    <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                    Expiry Date <span className="text-[#55554F]">(Required)</span>
                  </label>
                  <input
                    id="v2-restock-expiry"
                    type="date"
                    value={expiredDate}
                    onChange={(e) => {
                      setExpiredDate(e.target.value);
                      setFormError(null);
                    }}
                    className="min-h-[48px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                  <p className="mt-1 text-[11px] text-[#55554F]">
                    A batch code will be created automatically when you save.
                  </p>
                </div>
              )}

              {/* Notes */}
              <div>
                <label
                  htmlFor="v2-restock-notes"
                  className="mb-2 block text-xs font-bold uppercase tracking-wide text-[#111111]"
                >
                  Notes{' '}
                  <span className="text-[#55554F]">
                    ({operation === 'set' ? 'Required' : 'Optional'})
                  </span>
                </label>
                <textarea
                  id="v2-restock-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => {
                    setNotes(e.target.value);
                    setFormError(null);
                  }}
                  placeholder={
                    operation === 'set'
                      ? 'Example: Found 3 extra boxes on top shelf'
                      : 'Example: Supplier delivery #1234'
                  }
                  className="w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 py-3 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:outline-none"
                />
              </div>

              {/* Live Preview */}
              {previewCalc && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] px-4 py-3">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                      Current
                    </p>
                    <p className="v2-num text-lg font-bold text-[#111111]">
                      {previewCalc.before}
                    </p>
                  </div>
                  <div className="flex flex-col items-center">
                    <ArrowRight className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                    <span className="v2-num text-[11px] font-bold text-[#111111]">
                      {previewCalc.delta >= 0 ? `+${previewCalc.delta}` : previewCalc.delta}
                    </span>
                  </div>
                  <div className="text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                      New Total
                    </p>
                    <p className="v2-num text-lg font-bold text-[#111111]">
                      {previewCalc.after}
                    </p>
                  </div>
                </div>
              )}

              {/* Validation Error */}
              {formError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#111111] bg-[#F7F7F5] px-3.5 py-3">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
                  <p className="text-xs font-semibold text-[#111111]">{formError}</p>
                </div>
              )}

              {/* Submit Button */}
              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#111111] px-6 text-sm font-bold text-[#FCC522] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Saving Update...' : 'Save Stock Update'}
              </button>
            </form>
          )}
        </section>
      </div>

      {/* Tier 1 Safety Confirmation Modal */}
      <SmartConfirmModal
        open={showConfirmModal}
        sku={activeItem?.sku || ''}
        itemName={activeItem?.name || ''}
        safety={pendingSafety}
        submitting={submitting}
        onCancel={() => {
          setShowConfirmModal(false);
          setPendingSafety(null);
        }}
        onConfirm={executeSave}
      />

      {/* Tier 2 Non-blocking Background Check Toast */}
      <SmartCheckToast
        anomaly={anomalyToast}
        onDismiss={() => setAnomalyToast(null)}
        onReview={handleReviewAnomaly}
      />
    </div>
  );
}
