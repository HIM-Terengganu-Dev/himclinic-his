'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  RefreshCw,
  Search,
  Square,
  Lock,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';

interface UnresolvedOrder {
  order_id: number;
  current_status: string;
  affected_skus: string[];
  first_seen_at: string;
  last_event_at: string;
  last_webhook_event: string;
  held_stock: Array<{
    sku: string;
    processing: number;
    pending_consult: number;
    pending_review: number;
  }>;
}

type ResolutionType = 'nv-pending-pickup' | 'cancelled' | 'refunded';

const STATUS_LABELS: Record<string, string> = {
  'pending-consult': 'Waiting Consult',
  'pending-review': 'Waiting Review',
  processing: 'Processing',
  'on-hold': 'On Hold',
};

const RESOLUTION_LABELS: Record<ResolutionType, string> = {
  'nv-pending-pickup': 'Ready for Pickup',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
};

function formatDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-MY', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: 'Asia/Kuala_Lumpur',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

function getHeldTotal(order: UnresolvedOrder): number {
  return (order.held_stock || []).reduce(
    (sum, h) =>
      sum + Number(h.processing || 0) + Number(h.pending_consult || 0) + Number(h.pending_review || 0),
    0
  );
}

export default function V2Orders() {
  const [orders, setOrders] = useState<UnresolvedOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [actionOrder, setActionOrder] = useState<UnresolvedOrder | null>(null);
  const [bulkMode, setBulkMode] = useState(false);
  const [resolutionType, setResolutionType] = useState<ResolutionType>('nv-pending-pickup');
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [checkingWc, setCheckingWc] = useState(false);
  const [wcStatuses, setWcStatuses] = useState<Record<number, string>>({});
  const [expandedOrderIds, setExpandedOrderIds] = useState<number[]>([]);

  const toggleExpand = (orderId: number) => {
    setExpandedOrderIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    setForbidden(false);
    try {
      const res = await fetchWithRole(`/api/orders/unresolved?t=${Date.now()}`, {
        cache: 'no-store',
      });
      if (res.status === 403) {
        setForbidden(true);
        setOrders([]);
        return;
      }
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load orders.');
      }
      setOrders(Array.isArray(data.orders) ? data.orders : []);
      setSelectedIds([]);
    } catch {
      setError('Unable to load pending orders right now. Please try again.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (o) =>
        String(o.order_id).includes(q) ||
        (o.current_status || '').toLowerCase().includes(q) ||
        (o.affected_skus || []).some((s) => s.toLowerCase().includes(q))
    );
  }, [orders, search]);

  const toggleSelect = (orderId: number) => {
    setSelectedIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
  };

  const toggleSelectAll = () => {
    if (selectedIds.length === filteredOrders.length && filteredOrders.length > 0) {
      setSelectedIds([]);
    } else {
      setSelectedIds(filteredOrders.map((o) => o.order_id));
    }
  };

  const openSingleResolve = (order: UnresolvedOrder) => {
    setActionOrder(order);
    setBulkMode(false);
    setResolutionType('nv-pending-pickup');
    setReason('');
  };

  const openBulkResolve = () => {
    if (selectedIds.length === 0) return;
    setActionOrder(null);
    setBulkMode(true);
    setResolutionType('nv-pending-pickup');
    setReason('');
  };

  const closeModal = () => {
    if (submitting) return;
    setActionOrder(null);
    setBulkMode(false);
    setReason('');
  };

  const handleCheckStoreStatus = async () => {
    const ids = filteredOrders.map((o) => o.order_id);
    if (ids.length === 0) return;
    setCheckingWc(true);
    setError(null);
    setNotice(null);
    try {
      const res = await fetchWithRole('/api/orders/unresolved/check-wc', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderIds: ids }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not check live store status.');
      }
      setWcStatuses((prev) => ({ ...prev, ...(data.statuses || {}) }));
      setNotice(`Checked live store status for ${ids.length} order(s).`);
    } catch (err: any) {
      setError(err?.message || 'Unable to reach WooCommerce right now.');
    } finally {
      setCheckingWc(false);
    }
  };

  const confirmResolve = async () => {
    setSubmitting(true);
    setError(null);
    setNotice(null);
    try {
      if (bulkMode) {
        const bulkType = resolutionType === 'refunded' ? 'cancelled' : resolutionType;
        const res = await fetchWithRole('/api/orders/unresolved/resolve-bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderIds: selectedIds,
            reason: reason.trim() || 'Resolved in V2',
            resolutionType: bulkType,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Could not resolve selected orders.');
        }
        setNotice(
          `Updated ${data.resolvedCount ?? selectedIds.length} order(s) to ${RESOLUTION_LABELS[bulkType]}.`
        );
      } else if (actionOrder) {
        const res = await fetchWithRole('/api/orders/unresolved/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orderId: actionOrder.order_id,
            reason: reason.trim() || 'Resolved in V2',
            resolutionType,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Could not resolve order.');
        }
        setNotice(
          `Order #${actionOrder.order_id} marked as ${RESOLUTION_LABELS[resolutionType]}.`
        );
      }

      closeModal();
      await loadOrders();
    } catch (err: any) {
      setError(err?.message || 'Something went wrong while updating orders.');
    } finally {
      setSubmitting(false);
    }
  };

  const totalHeldUnits = useMemo(
    () => orders.reduce((sum, o) => sum + getHeldTotal(o), 0),
    [orders]
  );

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
            Pending Orders
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Review orders that are still holding stock and clear them once completed or cancelled.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start">
          {!forbidden && orders.length > 0 && (
            <button
              type="button"
              onClick={handleCheckStoreStatus}
              disabled={checkingWc || loading}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#FCC522] px-4 text-sm font-bold text-[#111111] transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <RefreshCw className={`h-4 w-4 ${checkingWc ? 'animate-spin' : ''}`} aria-hidden="true" />
              {checkingWc ? 'Checking...' : 'Check Store Status'}
            </button>
          )}
          <button
            type="button"
            onClick={loadOrders}
            disabled={loading}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-4 text-sm font-semibold text-[#111111] transition-colors hover:border-[#111111] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
            Refresh
          </button>
        </div>
      </div>

      {/* Notice */}
      {notice && (
        <div className="flex items-start gap-3 rounded-2xl border-2 border-[#111111] bg-[#FCC522] p-4">
          <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
          <p className="text-sm font-bold text-[#111111]">{notice}</p>
        </div>
      )}

      {/* Error */}
      {error && (
        <div className="flex items-start gap-3 rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
          <p className="text-sm font-semibold text-[#111111]">{error}</p>
        </div>
      )}

      {/* Forbidden */}
      {forbidden ? (
        <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-8 text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
            <Lock className="h-6 w-6" aria-hidden="true" />
          </div>
          <h2 className="text-base font-bold text-[#111111]">Admin Access Required</h2>
          <p className="mx-auto mt-1 max-w-sm text-sm text-[#55554F]">
            Only Admin or authorised staff can view and clear pending orders. Please ask your supervisor if you need access.
          </p>
        </div>
      ) : (
        <>
          {/* Summary Strip */}
          <div className="grid grid-cols-2 gap-3 sm:max-w-md">
            <div className="rounded-2xl border border-[#111111] bg-[#111111] p-4 text-[#FFFFFF]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#FCC522]">
                Pending Orders
              </p>
              <p className="v2-num mt-1 text-2xl font-bold">{orders.length}</p>
            </div>
            <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-4 text-[#111111]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                Units On Hold
              </p>
              <p className="v2-num mt-1 text-2xl font-bold">{totalHeldUnits}</p>
            </div>
          </div>

          {/* Search + Bulk Actions */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative flex-1 sm:max-w-sm">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#55554F]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search order ID or item code..."
                className="min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] pl-10 pr-4 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:bg-[#FFFFFF] focus:outline-none"
              />
            </div>

            {selectedIds.length > 0 && (
              <button
                type="button"
                onClick={openBulkResolve}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-[#FCC522] px-4 text-sm font-bold text-[#111111] transition-opacity hover:opacity-90"
              >
                Resolve Selected ({selectedIds.length})
              </button>
            )}
          </div>

          {/* Content */}
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <div key={i} className="h-24 animate-pulse rounded-2xl bg-[#F7F7F5]" />
              ))}
            </div>
          ) : filteredOrders.length === 0 ? (
            <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-8 text-center">
              <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
                <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="text-base font-bold text-[#111111]">All clear!</h2>
              <p className="mt-1 text-sm text-[#55554F]">
                There are no pending orders holding stock right now.
              </p>
            </div>
          ) : (
            <>
              {/* Select all helper */}
              <button
                type="button"
                onClick={toggleSelectAll}
                className="inline-flex items-center gap-2 text-xs font-semibold text-[#111111] hover:underline"
              >
                {selectedIds.length === filteredOrders.length ? (
                  <CheckSquare className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Square className="h-4 w-4" aria-hidden="true" />
                )}
                {selectedIds.length === filteredOrders.length ? 'Clear selection' : 'Select all shown'}
              </button>

              {/* Mobile Cards */}
              <div className="space-y-3 md:hidden">
                {filteredOrders.map((order) => {
                  const isSelected = selectedIds.includes(order.order_id);
                  const heldTotal = getHeldTotal(order);
                  return (
                    <div
                      key={order.order_id}
                      className={`rounded-2xl border p-4 ${
                        isSelected
                          ? 'border-[#111111] bg-[#FCC522]/20'
                          : 'border-[#E5E5E0] bg-[#FFFFFF]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleSelect(order.order_id)}
                          className="flex items-center gap-2 text-left"
                        >
                          {isSelected ? (
                            <CheckSquare className="h-5 w-5 shrink-0 text-[#111111]" aria-hidden="true" />
                          ) : (
                            <Square className="h-5 w-5 shrink-0 text-[#55554F]" aria-hidden="true" />
                          )}
                          <div>
                            <p className="v2-num text-base font-bold text-[#111111]">
                              #{order.order_id}
                            </p>
                            <p className="text-[11px] text-[#55554F]">
                              {formatDate(order.last_event_at || order.first_seen_at)}
                            </p>
                          </div>
                        </button>

                        <div className="flex flex-col items-end gap-1">
                          <span className="rounded-full bg-[#FCC522] px-2.5 py-1 text-[11px] font-bold text-[#111111]">
                            {STATUS_LABELS[order.current_status] || order.current_status}
                          </span>
                          {wcStatuses[order.order_id] && (
                            <span className="rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-bold text-[#FFFFFF]">
                              Store: {wcStatuses[order.order_id].replace(/_/g, ' ')}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="mt-3 flex flex-wrap gap-1.5">
                        {(order.affected_skus || []).map((sku) => (
                          <span
                            key={sku}
                            className="rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] px-2 py-0.5 text-[11px] font-semibold text-[#111111]"
                          >
                            {sku}
                          </span>
                        ))}
                      </div>

                      <div className="mt-3 flex items-center justify-between gap-2 border-t border-[#E5E5E0] pt-3">
                        <button
                          type="button"
                          onClick={() => toggleExpand(order.order_id)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 text-xs font-semibold text-[#111111]"
                        >
                          <span className="v2-num">
                            On hold: <strong>{heldTotal}</strong>
                          </span>
                          {expandedOrderIds.includes(order.order_id) ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => openSingleResolve(order)}
                          className="min-h-[38px] rounded-xl bg-[#111111] px-4 text-xs font-bold text-[#FFFFFF]"
                        >
                          Resolve
                        </button>
                      </div>

                      {expandedOrderIds.includes(order.order_id) && (
                        <div className="mt-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3">
                          <p className="mb-2 text-[10px] font-bold uppercase tracking-wide text-[#55554F]">
                            Held Stock Breakdown
                          </p>
                          {(order.held_stock || []).length === 0 ? (
                            <p className="text-xs text-[#55554F]">No breakdown available.</p>
                          ) : (
                            <div className="space-y-2">
                              {order.held_stock.map((hs) => (
                                <div
                                  key={hs.sku}
                                  className="rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] p-2.5"
                                >
                                  <p className="text-xs font-bold text-[#111111]">{hs.sku}</p>
                                  <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-center text-[11px]">
                                    <div className="rounded-md bg-[#F7F7F5] px-1.5 py-1">
                                      <p className="text-[9.5px] font-semibold uppercase text-[#55554F]">
                                        Processing
                                      </p>
                                      <p className="v2-num font-bold text-[#111111]">
                                        {Number(hs.processing || 0)}
                                      </p>
                                    </div>
                                    <div className="rounded-md bg-[#F7F7F5] px-1.5 py-1">
                                      <p className="text-[9.5px] font-semibold uppercase text-[#55554F]">
                                        Pending Consult
                                      </p>
                                      <p className="v2-num font-bold text-[#111111]">
                                        {Number(hs.pending_consult || 0)}
                                      </p>
                                    </div>
                                    <div className="rounded-md bg-[#F7F7F5] px-1.5 py-1">
                                      <p className="text-[9.5px] font-semibold uppercase text-[#55554F]">
                                        Pending Review
                                      </p>
                                      <p className="v2-num font-bold text-[#111111]">
                                        {Number(hs.pending_review || 0)}
                                      </p>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Desktop Table */}
              <div className="hidden overflow-x-auto rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] md:block">
                <table className="w-full text-left text-sm">
                  <thead className="border-b border-[#E5E5E0] bg-[#F7F7F5] text-xs font-bold uppercase tracking-wide text-[#55554F]">
                    <tr>
                      <th className="w-10 px-4 py-3"></th>
                      <th className="px-4 py-3">Order</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Items</th>
                      <th className="px-4 py-3 text-right">Units Held</th>
                      <th className="px-4 py-3">Last Update</th>
                      <th className="px-4 py-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0]">
                    {filteredOrders.map((order) => {
                      const isSelected = selectedIds.includes(order.order_id);
                      const isExpanded = expandedOrderIds.includes(order.order_id);
                      const heldTotal = getHeldTotal(order);
                      return (
                        <Fragment key={order.order_id}>
                          <tr
                            className={isSelected ? 'bg-[#FCC522]/15' : 'hover:bg-[#F7F7F5]/60'}
                          >
                            <td className="px-4 py-3">
                              <button
                                type="button"
                                onClick={() => toggleSelect(order.order_id)}
                                aria-label={`Select order ${order.order_id}`}
                              >
                                {isSelected ? (
                                  <CheckSquare className="h-4 w-4 text-[#111111]" aria-hidden="true" />
                                ) : (
                                  <Square className="h-4 w-4 text-[#55554F]" aria-hidden="true" />
                                )}
                              </button>
                            </td>
                            <td className="v2-num px-4 py-3 font-bold text-[#111111]">
                              #{order.order_id}
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-col items-start gap-1">
                                <span className="inline-block rounded-full bg-[#FCC522] px-2.5 py-0.5 text-[11px] font-bold text-[#111111]">
                                  {STATUS_LABELS[order.current_status] || order.current_status}
                                </span>
                                {wcStatuses[order.order_id] && (
                                  <span className="inline-block rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-bold text-[#FFFFFF]">
                                    Store: {wcStatuses[order.order_id].replace(/_/g, ' ')}
                                  </span>
                                )}
                              </div>
                            </td>
                            <td className="px-4 py-3">
                              <div className="flex flex-wrap gap-1">
                                {(order.affected_skus || []).map((sku) => (
                                  <span
                                    key={sku}
                                    className="rounded-md border border-[#E5E5E0] bg-[#F7F7F5] px-2 py-0.5 text-[11px] font-semibold text-[#111111]"
                                  >
                                    {sku}
                                  </span>
                                ))}
                              </div>
                            </td>
                            <td className="v2-num px-4 py-3 text-right font-bold text-[#111111]">
                              <button
                                type="button"
                                onClick={() => toggleExpand(order.order_id)}
                                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-[#F7F7F5]"
                                title="View held stock breakdown"
                              >
                                <span>{heldTotal}</span>
                                {isExpanded ? (
                                  <ChevronUp className="h-3.5 w-3.5 text-[#55554F]" aria-hidden="true" />
                                ) : (
                                  <ChevronDown className="h-3.5 w-3.5 text-[#55554F]" aria-hidden="true" />
                                )}
                              </button>
                            </td>
                            <td className="px-4 py-3 text-xs text-[#55554F]">
                              {formatDate(order.last_event_at || order.first_seen_at)}
                            </td>
                            <td className="px-4 py-3 text-right">
                              <button
                                type="button"
                                onClick={() => openSingleResolve(order)}
                                className="min-h-[36px] rounded-xl bg-[#111111] px-3.5 text-xs font-bold text-[#FFFFFF] hover:opacity-90"
                              >
                                Resolve
                              </button>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-[#F7F7F5]/75">
                              <td colSpan={7} className="px-6 py-4">
                                <p className="mb-2.5 text-[11px] font-bold uppercase tracking-wide text-[#55554F]">
                                  Held Stock Breakdown
                                </p>
                                {(order.held_stock || []).length === 0 ? (
                                  <p className="text-xs text-[#55554F]">No breakdown available.</p>
                                ) : (
                                  <table className="w-auto border-collapse text-xs">
                                    <thead>
                                      <tr className="border-b border-[#E5E5E0] text-[#55554F]">
                                        <th className="pb-1.5 pr-8 text-left font-bold">SKU</th>
                                        <th className="pb-1.5 pr-8 text-right font-bold">Processing</th>
                                        <th className="pb-1.5 pr-8 text-right font-bold">Pending Consult</th>
                                        <th className="pb-1.5 text-right font-bold">Pending Review</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[#E5E5E0]">
                                      {order.held_stock.map((hs) => (
                                        <tr key={hs.sku}>
                                          <td className="py-1.5 pr-8 font-semibold text-[#111111]">
                                            {hs.sku}
                                          </td>
                                          <td className="v2-num py-1.5 pr-8 text-right font-semibold text-[#111111]">
                                            {Number(hs.processing || 0)}
                                          </td>
                                          <td className="v2-num py-1.5 pr-8 text-right font-semibold text-[#111111]">
                                            {Number(hs.pending_consult || 0)}
                                          </td>
                                          <td className="v2-num py-1.5 text-right font-semibold text-[#111111]">
                                            {Number(hs.pending_review || 0)}
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                )}
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </>
      )}

      {/* Confirm Resolve Modal */}
      {(actionOrder || bulkMode) && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111111]/50 p-3 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm order resolution"
        >
          <div className="w-full max-w-md rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-5 shadow-xl">
            <h2 className="text-base font-bold text-[#111111]">
              {bulkMode
                ? `Resolve ${selectedIds.length} Selected Order(s)`
                : `Resolve Order #${actionOrder?.order_id}`}
            </h2>
            <p className="mt-1 text-xs text-[#55554F]">
              This will release the stock currently held by this order. Choose the final status below.
            </p>

            <div className="mt-4 space-y-2">
              {(['nv-pending-pickup', 'cancelled', ...(bulkMode ? [] : ['refunded'])] as ResolutionType[]).map(
                (type) => (
                  <button
                    key={type}
                    type="button"
                    onClick={() => setResolutionType(type)}
                    className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-4 text-sm font-semibold transition-colors ${
                      resolutionType === type
                        ? 'border-[#111111] bg-[#FCC522] text-[#111111]'
                        : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    <span>{RESOLUTION_LABELS[type]}</span>
                  </button>
                )
              )}
            </div>

            <div className="mt-4">
              <label
                htmlFor="v2-order-reason"
                className="mb-1.5 block text-xs font-bold uppercase tracking-wide text-[#111111]"
              >
                Short Note <span className="text-[#55554F]">(Optional)</span>
              </label>
              <input
                id="v2-order-reason"
                type="text"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Example: Checked with courier team"
                className="min-h-[44px] w-full rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] px-3.5 text-sm text-[#111111] placeholder:text-[#55554F] focus:border-[#111111] focus:outline-none"
              />
            </div>

            <div className="mt-5 grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={closeModal}
                disabled={submitting}
                className="min-h-[46px] rounded-xl border border-[#111111] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:bg-[#F7F7F5] disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={confirmResolve}
                disabled={submitting}
                className="min-h-[46px] rounded-xl bg-[#111111] text-sm font-bold text-[#FCC522] hover:opacity-90 disabled:opacity-50"
              >
                {submitting ? 'Saving...' : 'Confirm'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
