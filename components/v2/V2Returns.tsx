'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  RefreshCw,
  RotateCcw,
  Search,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import {
  evaluateStockChangeSafety,
  evaluateBackgroundAnomaly,
  type StockChangeSafetyResult,
  type BackgroundAnomalyResult,
} from '@/lib/v2/smartCheck';
import SmartConfirmModal from '@/components/v2/SmartConfirmModal';
import SmartCheckToast from '@/components/v2/SmartCheckToast';
import type { V2InventoryResponse } from '@/lib/v2/types';

type ReturnCondition = 'good' | 'damaged' | 'lost';

interface SkuOption {
  sku: string;
  name: string;
  inWarehouse: number;
}

const CONDITION_OPTIONS: Array<{
  value: ReturnCondition;
  title: string;
  helper: string;
}> = [
  {
    value: 'good',
    title: 'Good Condition',
    helper: 'Item is safe to sell again. Stock count will go UP.',
  },
  {
    value: 'damaged',
    title: 'Damaged',
    helper: 'Logged for records only. Stock count stays the same.',
  },
  {
    value: 'lost',
    title: 'Lost in Delivery',
    helper: 'Logged for records only. Stock count stays the same.',
  },
];

export default function V2Returns() {
  const [skus, setSkus] = useState<SkuOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [selectedSku, setSelectedSku] = useState('');
  const [condition, setCondition] = useState<ReturnCondition>('good');
  const [quantity, setQuantity] = useState('1');
  const [orderId, setOrderId] = useState('');
  const [notes, setNotes] = useState('');

  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [pendingSafety, setPendingSafety] = useState<StockChangeSafetyResult | null>(null);
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [anomalyToast, setAnomalyToast] = useState<BackgroundAnomalyResult | null>(null);

  const loadSkus = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(`/api/inventory?t=${Date.now()}`, { cache: 'no-store' });
      const data: V2InventoryResponse = await res.json();
      if (!res.ok || !data.success) throw new Error('Could not load items');

      const stockMap = data.inWarehouseStock || data.singleSkus || {};
      const list = (data.singleSkuList || []).map((item) => ({
        sku: item.sku,
        name: item.name,
        inWarehouse: Number(stockMap[item.sku] ?? 0),
      }));
      list.sort((a, b) => a.name.localeCompare(b.name));
      setSkus(list);
    } catch {
      setLoadError('Unable to load items right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadSkus();
  }, [loadSkus]);

  const filteredSkus = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return skus;
    return skus.filter(
      (i) => i.name.toLowerCase().includes(q) || i.sku.toLowerCase().includes(q)
    );
  }, [skus, search]);

  const activeItem = useMemo(
    () => skus.find((i) => i.sku === selectedSku) || null,
    [skus, selectedSku]
  );

  const parsedQty = useMemo(() => {
    const n = Number(quantity);
    if (!quantity.trim() || !Number.isFinite(n) || !Number.isInteger(n)) return null;
    return n;
  }, [quantity]);

  const executeSave = async () => {
    if (!activeItem || parsedQty === null) return;
    setSubmitting(true);
    setFormError(null);
    setShowConfirmModal(false);

    try {
      const res = await fetchWithRole('/api/refund-return', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sku: activeItem.sku,
          quantity: parsedQty,
          condition,
          notes: notes.trim() || undefined,
          orderId: orderId.trim() || undefined,
        }),
      });

      const data = await res.json();
      if (res.status === 403) {
        setFormError('You do not have permission to record returns. Ask an Admin for access.');
        return;
      }
      if (!res.ok || !data.success) {
        setFormError(data.error || 'Could not save return record. Please try again.');
        return;
      }

      const restored = condition === 'good';
      const newQty = restored ? activeItem.inWarehouse + parsedQty : activeItem.inWarehouse;

      setSuccessMsg(
        restored
          ? `Saved! Added ${parsedQty} unit(s) of ${activeItem.sku} back into stock.`
          : `Saved! Logged ${parsedQty} ${condition} unit(s) of ${activeItem.sku} (stock count unchanged).`
      );

      if (restored) {
        setSkus((prev) =>
          prev.map((item) =>
            item.sku === activeItem.sku ? { ...item, inWarehouse: newQty } : item
          )
        );
        const anomaly = evaluateBackgroundAnomaly({
          sku: activeItem.sku,
          name: activeItem.name,
          before: activeItem.inWarehouse,
          after: newQty,
          delta: parsedQty,
          actionLabel: 'Return / Refund',
        });
        if (anomaly) setAnomalyToast(anomaly);
      }

      setQuantity('1');
      setOrderId('');
      setNotes('');
      setPendingSafety(null);
    } catch {
      setFormError('Connection error while saving. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setSuccessMsg(null);

    if (!activeItem) {
      setFormError('Please select an item first.');
      return;
    }
    if (parsedQty === null || parsedQty <= 0) {
      setFormError('Please enter a whole number greater than 0.');
      return;
    }

    if (condition === 'good') {
      const safety = evaluateStockChangeSafety({
        sku: activeItem.sku,
        name: activeItem.name,
        currentQty: activeItem.inWarehouse,
        delta: parsedQty,
        operation: 'add',
        newQty: activeItem.inWarehouse + parsedQty,
      });
      if (safety.requiresConfirm) {
        setPendingSafety(safety);
        setShowConfirmModal(true);
        return;
      }
    }

    executeSave();
  };

  return (
    <div className="space-y-6">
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
            Return &amp; Refund
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Record returned, damaged, or lost items. Only good-condition items are added back to stock.
          </p>
        </div>

        <button
          type="button"
          onClick={loadSkus}
          disabled={loading}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 self-start rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] hover:border-[#111111] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          Refresh Items
        </button>
      </div>

      {loadError && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
          <p className="text-sm font-semibold text-[#111111]">{loadError}</p>
        </div>
      )}

      {successMsg && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-[#111111] bg-[#FCC522] p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
          <p className="text-sm font-bold text-[#111111]">{successMsg}</p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Step 1: Pick item */}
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
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-[#F7F7F5]" />
              ))}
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
                    className={`flex min-h-[58px] w-full items-center justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                      isSelected
                        ? 'border-[#111111] bg-[#FCC522] text-[#111111]'
                        : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold">{item.name}</p>
                      <p className="truncate text-xs text-[#111111]/75">{item.sku}</p>
                    </div>
                    <span className="v2-num shrink-0 text-sm font-bold">{item.inWarehouse}</span>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* Step 2: Condition & Details */}
        <section className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 sm:p-5 lg:col-span-7">
          <div className="mb-4 flex items-center gap-2">
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#111111] text-xs font-bold text-[#FCC522]">
              2
            </span>
            <h2 className="text-base font-bold text-[#111111]">Return Details</h2>
          </div>

          {!activeItem ? (
            <div className="flex min-h-[260px] flex-col items-center justify-center rounded-2xl border border-dashed border-[#E5E5E0] bg-[#F7F7F5] p-6 text-center">
              <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
                <RotateCcw className="h-6 w-6" aria-hidden="true" />
              </div>
              <p className="text-sm font-bold text-[#111111]">Pick an item first</p>
              <p className="mt-1 max-w-xs text-xs text-[#55554F]">
                Select the item from the list to log a return, damaged unit, or lost parcel.
              </p>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-5">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-bold text-[#111111]">{activeItem.name}</p>
                  <p className="text-xs text-[#55554F]">{activeItem.sku}</p>
                </div>
                <div className="text-right">
                  <p className="v2-num text-lg font-bold text-[#111111]">
                    {activeItem.inWarehouse}
                  </p>
                  <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                    Current
                  </p>
                </div>
              </div>

              {/* Condition */}
              <div>
                <p className="mb-2 text-xs font-bold uppercase tracking-wide text-[#111111]">
                  Item Condition
                </p>
                <div className="space-y-2">
                  {CONDITION_OPTIONS.map((opt) => {
                    const active = condition === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setCondition(opt.value)}
                        className={`flex w-full flex-col rounded-xl border p-3.5 text-left transition-colors ${
                          active
                            ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
                            : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                        }`}
                      >
                        <span className="text-sm font-bold">{opt.title}</span>
                        <span
                          className={`mt-0.5 text-xs ${
                            active ? 'text-[#FCC522]' : 'text-[#55554F]'
                          }`}
                        >
                          {opt.helper}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="v2-return-qty"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#111111]"
                  >
                    Quantity
                  </label>
                  <input
                    id="v2-return-qty"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    step={1}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                    className="v2-num min-h-[48px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-base font-bold text-[#111111] focus:border-[#111111] focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="v2-return-order"
                    className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#111111]"
                  >
                    Order ID <span className="text-[#55554F]">(Optional)</span>
                  </label>
                  <input
                    id="v2-return-order"
                    type="text"
                    inputMode="numeric"
                    value={orderId}
                    onChange={(e) => setOrderId(e.target.value)}
                    placeholder="Example: 10341"
                    className="v2-num min-h-[48px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="v2-return-notes"
                  className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#111111]"
                >
                  Notes <span className="text-[#55554F]">(Optional)</span>
                </label>
                <textarea
                  id="v2-return-notes"
                  rows={2}
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  placeholder="Short note about why the item was returned..."
                  className="w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 py-3 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:outline-none"
                />
              </div>

              {formError && (
                <div className="flex items-start gap-2.5 rounded-xl border border-[#111111] bg-[#F7F7F5] px-3.5 py-3">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#111111]" aria-hidden="true" />
                  <p className="text-xs font-semibold text-[#111111]">{formError}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="flex min-h-[52px] w-full items-center justify-center rounded-xl bg-[#111111] px-6 text-sm font-bold text-[#FCC522] transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Save Return Record'}
              </button>
            </form>
          )}
        </section>
      </div>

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

      <SmartCheckToast
        anomaly={anomalyToast}
        onDismiss={() => setAnomalyToast(null)}
        onReview={() => setAnomalyToast(null)}
      />
    </div>
  );
}
