'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Clock,
  Download,
  Layers,
  RefreshCw,
  Search,
  User,
  X,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import { readUrlParam, updateUrlParams } from '@/lib/utils/urlState';

type LogTab = 'manual' | 'orders' | 'sync';

interface ActivityLogRow {
  id: number;
  action: string;
  entity_type?: string | null;
  entity_id?: number | string | null;
  user_name?: string | null;
  user_email?: string | null;
  details?: Record<string, any> | string | null;
  success?: boolean;
  created_at: string;
}

interface SyncLogRow {
  id: number;
  webhook_type?: string | null;
  webhook_event?: string | null;
  order_id?: number | null;
  entity_sku?: string | null;
  order_status?: string | null;
  success?: boolean;
  error_message?: string | null;
  created_at: string;
}

interface DeductionRow {
  sku: string;
  transactionType: string;
  inWarehouseBefore: number;
  inWarehouseAfter: number;
  availableForPurchaseBefore: number;
  availableForPurchaseAfter: number;
  backorderAfter: number;
  quantityChange: number;
  deductedQty: number;
  isComboComponent: boolean;
  createdAt: string;
}

const ACTION_LABELS: Record<string, string> = {
  procurement_update: 'Restock / Adjust',
  sku_created: 'Item Added',
  sku_updated: 'Item Updated',
  sku_deleted: 'Item Deleted',
  user_created: 'User Added',
  user_updated: 'User Updated',
  user_deleted: 'User Removed',
  stock_count_created: 'Count Saved',
  stock_count_updated: 'Count Updated',
  stock_count_approved: 'Count Approved',
  stock_count_deleted: 'Count Deleted',
  refund_return: 'Return / Refund',
};

const ORDER_ACTIONS = new Set([
  'order_processing',
  'order_pending_consult',
  'order_pending_review',
  'order_nv_pending_pickup',
  'order_cancelled',
  'order_refunded',
  'order_resolved_manual',
]);

function formatDateTime(raw: string): string {
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleString('en-MY', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function parseDetailsObj(details: ActivityLogRow['details']): Record<string, any> | null {
  if (!details) return null;
  if (typeof details === 'object') return details;
  try {
    const parsed = JSON.parse(details);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch {
    return null;
  }
}

function getOrderIdFromActivity(row: ActivityLogRow): number | null {
  const obj = parseDetailsObj(row.details);
  const candidate =
    obj?.orderId ?? obj?.order_id ?? (row.entity_type === 'order' ? row.entity_id : null);
  const num = Number(candidate);
  return Number.isInteger(num) && num > 0 ? num : null;
}

function isOrderActivityRow(row: ActivityLogRow): boolean {
  if (ORDER_ACTIONS.has(row.action)) return true;
  if (row.action.startsWith('order_')) return true;
  if (row.entity_type === 'order') return true;
  return getOrderIdFromActivity(row) !== null && row.action !== 'refund_return';
}

function summarizeDetails(details: ActivityLogRow['details']): string {
  if (!details) return '—';
  const obj = parseDetailsObj(details);
  if (!obj) return String(details);

  const parts: string[] = [];
  if (obj.sku) parts.push(`SKU ${String(obj.sku).toUpperCase()}`);
  if (obj.name) parts.push(String(obj.name));
  if (obj.orderId) parts.push(`Order #${obj.orderId}`);
  if (obj.operation) parts.push(`Type: ${String(obj.operation)}`);
  if (obj.quantity !== undefined) parts.push(`Qty: ${obj.quantity}`);
  if (obj.before !== undefined && obj.after !== undefined && typeof obj.before !== 'object') {
    parts.push(`${obj.before} → ${obj.after}`);
  }
  if (obj.batchId) parts.push(`Batch: ${String(obj.batchId)}`);
  if (obj.expiredDate) parts.push(`Exp: ${String(obj.expiredDate)}`);
  if (obj.email) parts.push(String(obj.email));
  if (obj.role) parts.push(`Role: ${String(obj.role)}`);
  if (obj.auditDate) parts.push(`Date: ${obj.auditDate}`);
  if (obj.location) parts.push(String(obj.location));
  if (obj.notes) parts.push(`Note: ${String(obj.notes)}`);

  return parts.length > 0 ? parts.join(' · ') : 'Saved';
}

function csvEscape(val: unknown): string {
  const s = String(val ?? '');
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function V2ActivityLog() {
  const [activeTab, setActiveTabState] = useState<LogTab>('manual');
  const [urlHydrated, setUrlHydrated] = useState(false);

  // Activity Log state (shared for Manual Changes & Orders tabs)
  const [logs, setLogs] = useState<ActivityLogRow[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const [skuSearch, setSkuSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 30;

  // Sync Logs state
  const [syncLogs, setSyncLogs] = useState<SyncLogRow[]>([]);
  const [syncTotal, setSyncTotal] = useState(0);
  const [syncLoading, setSyncLoading] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [syncForbidden, setSyncForbidden] = useState(false);
  const [syncSearch, setSyncSearch] = useState('');
  const [syncStatusFilter, setSyncStatusFilter] = useState<'all' | 'failed' | 'success'>('all');
  const [syncOffset, setSyncOffset] = useState(0);

  // Combo breakdown modal state
  const [breakdownOrderId, setBreakdownOrderId] = useState<number | null>(null);
  const [breakdownRows, setBreakdownRows] = useState<DeductionRow[]>([]);
  const [breakdownLoading, setBreakdownLoading] = useState(false);
  const [breakdownError, setBreakdownError] = useState<string | null>(null);

  // Hydrate URL params once on mount
  useEffect(() => {
    const t = readUrlParam('logTab');
    if (t === 'manual' || t === 'orders' || t === 'sync') {
      setActiveTabState(t);
    }
    const q = readUrlParam('q');
    if (q) {
      setSkuSearch(q);
      setSyncSearch(q);
    }
    setUrlHydrated(true);
  }, []);

  const setActiveTab = (tab: LogTab) => {
    setActiveTabState(tab);
    setOffset(0);
    setSyncOffset(0);
    updateUrlParams({ logTab: tab }, 'replace');
  };

  const loadLogs = useCallback(
    async (isManual = false, nextOffset = offset) => {
      if (isManual) setRefreshing(true);
      else setLoading(true);
      setError(null);
      setForbidden(false);

      try {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(nextOffset));
        if (skuSearch.trim()) params.set('sku', skuSearch.trim());
        if (dateFrom) params.set('dateFrom', dateFrom);
        if (dateTo) params.set('dateTo', dateTo);

        const res = await fetchWithRole(`/api/activity-logs?${params.toString()}`);
        if (res.status === 403 || res.status === 401) {
          setForbidden(true);
          return;
        }
        if (!res.ok) {
          throw new Error('Could not load activity history right now.');
        }

        const data = await res.json();
        setLogs(Array.isArray(data.logs) ? data.logs : []);
        setTotal(Number(data.total ?? 0));
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Could not load activity history.');
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [offset, skuSearch, dateFrom, dateTo]
  );

  const loadSyncLogs = useCallback(
    async (isManual = false, nextOffset = syncOffset) => {
      if (isManual) setRefreshing(true);
      else setSyncLoading(true);
      setSyncError(null);
      setSyncForbidden(false);

      try {
        const params = new URLSearchParams();
        params.set('limit', String(limit));
        params.set('offset', String(nextOffset));
        const q = syncSearch.trim();
        if (q) {
          if (/^\d+$/.test(q)) params.set('orderId', q);
          else params.set('sku', q);
        }
        if (dateFrom) params.set('dateFrom', dateFrom);
        if (dateTo) params.set('dateTo', dateTo);

        const res = await fetchWithRole(`/api/webhook-logs?${params.toString()}`);
        if (res.status === 403 || res.status === 401) {
          setSyncForbidden(true);
          return;
        }
        if (!res.ok) {
          throw new Error('Could not load sync logs right now.');
        }

        const data = await res.json();
        setSyncLogs(Array.isArray(data.logs) ? data.logs : []);
        setSyncTotal(Number(data.total ?? 0));
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : 'Could not load sync logs.');
      } finally {
        setSyncLoading(false);
        setRefreshing(false);
      }
    },
    [syncOffset, syncSearch, dateFrom, dateTo]
  );

  useEffect(() => {
    if (!urlHydrated) return;
    if (activeTab === 'sync') loadSyncLogs(false, syncOffset);
    else loadLogs(false, offset);
  }, [urlHydrated, activeTab, loadLogs, loadSyncLogs, offset, syncOffset]);

  const displayedLogs = useMemo(() => {
    return logs.filter((row) => {
      const isOrder = isOrderActivityRow(row);
      return activeTab === 'orders' ? isOrder : !isOrder;
    });
  }, [logs, activeTab]);

  const filteredSyncLogs = useMemo(() => {
    if (syncStatusFilter === 'failed') return syncLogs.filter((r) => r.success === false);
    if (syncStatusFilter === 'success') return syncLogs.filter((r) => r.success !== false);
    return syncLogs;
  }, [syncLogs, syncStatusFilter]);

  const openBreakdown = async (orderId: number) => {
    setBreakdownOrderId(orderId);
    setBreakdownRows([]);
    setBreakdownError(null);
    setBreakdownLoading(true);
    try {
      const res = await fetchWithRole(`/api/orders/${orderId}/component-deductions`);
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load order breakdown.');
      }
      setBreakdownRows(Array.isArray(data.componentDeductions) ? data.componentDeductions : []);
    } catch (err) {
      setBreakdownError(
        err instanceof Error ? err.message : 'Unable to load breakdown right now.'
      );
    } finally {
      setBreakdownLoading(false);
    }
  };

  const handleExportCsv = () => {
    if (activeTab === 'sync') {
      const headers = ['When', 'Event', 'Order ID', 'SKU', 'Status', 'Error'];
      const rows = filteredSyncLogs.map((r) =>
        [
          formatDateTime(r.created_at),
          r.webhook_event || r.webhook_type || '',
          r.order_id ?? '',
          r.entity_sku ?? '',
          r.success === false ? 'Failed' : 'Success',
          r.error_message ?? '',
        ]
          .map(csvEscape)
          .join(',')
      );
      const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
        type: 'text/csv;charset=utf-8;',
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `him-clinic-sync-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const headers = ['When', 'Who', 'Change', 'Details'];
    const rows = displayedLogs.map((r) =>
      [
        formatDateTime(r.created_at),
        r.user_name || r.user_email || 'System',
        ACTION_LABELS[r.action] || r.action.replace(/_/g, ' '),
        summarizeDetails(r.details),
      ]
        .map(csvEscape)
        .join(',')
    );
    const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
      type: 'text/csv;charset=utf-8;',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `him-clinic-activity-${activeTab}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
            Audit Trail
          </p>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
            Activity &amp; Sync Logs
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Track manual updates, order stock changes, WooCommerce syncs, and combo breakdowns.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={handleExportCsv}
            disabled={activeTab === 'sync' ? filteredSyncLogs.length === 0 : displayedLogs.length === 0}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-50"
          >
            <Download className="w-4 h-4" />
            <span>Export CSV</span>
          </button>

          <button
            type="button"
            onClick={() =>
              activeTab === 'sync' ? loadSyncLogs(true, syncOffset) : loadLogs(true, offset)
            }
            disabled={refreshing || loading || syncLoading}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:bg-[#F7F7F5] transition disabled:opacity-60"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Refreshing...' : 'Refresh'}</span>
          </button>
        </div>
      </div>

      {/* 3 Clear Tabs */}
      <div className="inline-flex flex-wrap rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-1 gap-1">
        {(
          [
            { key: 'manual', label: 'Manual Changes' },
            { key: 'orders', label: 'Orders' },
            { key: 'sync', label: 'Sync Logs' },
          ] as Array<{ key: LogTab; label: string }>
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={`min-h-[40px] rounded-lg px-4 text-xs font-bold transition ${
              activeTab === tab.key
                ? 'bg-[#111111] text-[#FCC522]'
                : 'text-[#111111] hover:bg-[#FFFFFF]'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Shared Date Range Filters */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="relative sm:col-span-2">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#55554F]" />
          <input
            type="search"
            value={activeTab === 'sync' ? syncSearch : skuSearch}
            onChange={(e) => {
              const val = e.target.value;
              if (activeTab === 'sync') {
                setSyncSearch(val);
                setSyncOffset(0);
              } else {
                setSkuSearch(val);
                setOffset(0);
              }
              updateUrlParams({ q: val || null }, 'replace');
            }}
            placeholder={
              activeTab === 'sync'
                ? 'Search order ID (e.g. 10341) or SKU...'
                : 'Filter by SKU code (e.g. him1)...'
            }
            className="w-full min-h-[46px] pl-10 pr-10 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] placeholder:text-[#55554F]/75 focus:border-[#111111] focus:outline-none"
          />
          {(activeTab === 'sync' ? syncSearch : skuSearch) ? (
            <button
              type="button"
              onClick={() => {
                if (activeTab === 'sync') {
                  setSyncSearch('');
                  setSyncOffset(0);
                } else {
                  setSkuSearch('');
                  setOffset(0);
                }
                updateUrlParams({ q: null }, 'replace');
              }}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#55554F] hover:bg-[#F7F7F5]"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>

        <input
          type="date"
          value={dateFrom}
          onChange={(e) => {
            setDateFrom(e.target.value);
            setOffset(0);
            setSyncOffset(0);
          }}
          aria-label="From date"
          className="min-h-[46px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
        />

        <input
          type="date"
          value={dateTo}
          onChange={(e) => {
            setDateTo(e.target.value);
            setOffset(0);
            setSyncOffset(0);
          }}
          aria-label="To date"
          className="min-h-[46px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] focus:border-[#111111] focus:outline-none"
        />
      </div>

      {activeTab !== 'sync' ? (
        forbidden ? (
          <div className="v2-card p-8 text-center space-y-2">
            <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
              <AlertCircle className="w-5 h-5" />
            </span>
            <h2 className="text-lg font-extrabold text-[#111111]">Access Restricted</h2>
            <p className="text-sm text-[#55554F] max-w-sm mx-auto">
              You do not have permission to view activity history. Please ask an Admin if you need access.
            </p>
          </div>
        ) : (
          <>
            {error ? (
              <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex items-center justify-between gap-3">
                <p className="text-sm font-medium text-[#111111]">{error}</p>
                <button
                  type="button"
                  onClick={() => loadLogs(true, offset)}
                  className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-semibold"
                >
                  Try Again
                </button>
              </div>
            ) : null}

            {loading ? (
              <div className="space-y-3" aria-busy="true">
                {[1, 2, 3, 4].map((i) => (
                  <div key={i} className="v2-card h-20 animate-pulse" />
                ))}
              </div>
            ) : displayedLogs.length === 0 ? (
              <div className="v2-card p-10 text-center space-y-2">
                <p className="text-base font-bold text-[#111111]">
                  No {activeTab === 'orders' ? 'order' : 'manual change'} records found
                </p>
                <p className="text-sm text-[#55554F]">
                  Try clearing your date or SKU filter.
                </p>
              </div>
            ) : (
              <>
                {/* Mobile Cards */}
                <div className="space-y-3 md:hidden">
                  {displayedLogs.map((row) => {
                    const oid = getOrderIdFromActivity(row);
                    return (
                      <article key={row.id} className="v2-card p-4 space-y-2">
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-bold text-[#FCC522]">
                            {ACTION_LABELS[row.action] || row.action.replace(/_/g, ' ')}
                          </span>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#55554F]">
                            <Clock className="w-3 h-3" />
                            {formatDateTime(row.created_at)}
                          </span>
                        </div>
                        <p className="text-sm font-medium text-[#111111] leading-snug">
                          {summarizeDetails(row.details)}
                        </p>
                        <div className="flex items-center justify-between gap-2 pt-1">
                          <p className="inline-flex items-center gap-1.5 text-xs text-[#55554F]">
                            <User className="w-3.5 h-3.5" />
                            <span>{row.user_name || row.user_email || 'System'}</span>
                          </p>
                          {oid ? (
                            <button
                              type="button"
                              onClick={() => openBreakdown(oid)}
                              className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#FCC522] px-2.5 text-[11px] font-bold text-[#111111]"
                            >
                              <Layers className="w-3 h-3" />
                              View Breakdown
                            </button>
                          ) : null}
                        </div>
                      </article>
                    );
                  })}
                </div>

                {/* Desktop Table */}
                <div className="hidden md:block v2-card overflow-hidden">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-[#F7F7F5] border-b border-[#E5E5E0] text-[11px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                          <th className="py-3.5 px-4">When</th>
                          <th className="py-3.5 px-4">Who</th>
                          <th className="py-3.5 px-4">Change</th>
                          <th className="py-3.5 px-4">Details</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E5E0] text-sm">
                        {displayedLogs.map((row) => {
                          const oid = getOrderIdFromActivity(row);
                          return (
                            <tr key={row.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                              <td className="py-3.5 px-4 whitespace-nowrap text-xs text-[#55554F] v2-num">
                                {formatDateTime(row.created_at)}
                              </td>
                              <td className="py-3.5 px-4 font-medium text-[#111111] whitespace-nowrap">
                                {row.user_name || row.user_email || 'System'}
                              </td>
                              <td className="py-3.5 px-4 whitespace-nowrap">
                                <span className="inline-flex items-center rounded-full bg-[#F7F7F5] border border-[#E5E5E0] px-2.5 py-0.5 text-[11px] font-bold text-[#111111]">
                                  {ACTION_LABELS[row.action] || row.action.replace(/_/g, ' ')}
                                </span>
                              </td>
                              <td className="py-3.5 px-4 text-[#111111]">
                                <div className="flex items-center justify-between gap-2">
                                  <span>{summarizeDetails(row.details)}</span>
                                  {oid ? (
                                    <button
                                      type="button"
                                      onClick={() => openBreakdown(oid)}
                                      className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#FCC522] px-2.5 py-1 text-[11px] font-bold text-[#111111]"
                                    >
                                      <Layers className="w-3 h-3" />
                                      View Breakdown
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>

                {total > limit ? (
                  <div className="flex items-center justify-between gap-3 pt-1">
                    <p className="text-xs text-[#55554F] v2-num">
                      Showing {offset + 1}–{Math.min(offset + logs.length, total)} of {total}
                    </p>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={offset === 0}
                        onClick={() => setOffset(Math.max(0, offset - limit))}
                        className="min-h-[40px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-bold text-[#111111] disabled:opacity-40"
                      >
                        Previous
                      </button>
                      <button
                        type="button"
                        disabled={offset + limit >= total}
                        onClick={() => setOffset(offset + limit)}
                        className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-bold disabled:opacity-40"
                      >
                        Next
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            )}
          </>
        )
      ) : syncForbidden ? (
        <div className="v2-card p-8 text-center space-y-2">
          <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
            <AlertCircle className="w-5 h-5" />
          </span>
          <h2 className="text-lg font-extrabold text-[#111111]">Access Restricted</h2>
          <p className="text-sm text-[#55554F] max-w-sm mx-auto">
            You do not have permission to view WooCommerce sync logs.
          </p>
        </div>
      ) : (
        <>
          <div className="flex gap-1.5">
            {(['all', 'failed', 'success'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setSyncStatusFilter(st)}
                className={`min-h-[40px] rounded-full border px-4 text-xs font-bold capitalize ${
                  syncStatusFilter === st
                    ? 'border-[#111111] bg-[#111111] text-[#FCC522]'
                    : 'border-[#E5E5E0] bg-[#FFFFFF] text-[#111111]'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {syncError ? (
            <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex items-center justify-between gap-3">
              <p className="text-sm font-medium text-[#111111]">{syncError}</p>
              <button
                type="button"
                onClick={() => loadSyncLogs(true, syncOffset)}
                className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-semibold"
              >
                Try Again
              </button>
            </div>
          ) : null}

          {syncLoading ? (
            <div className="space-y-3" aria-busy="true">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="v2-card h-20 animate-pulse" />
              ))}
            </div>
          ) : filteredSyncLogs.length === 0 ? (
            <div className="v2-card p-10 text-center space-y-2">
              <p className="text-base font-bold text-[#111111]">No sync logs found</p>
              <p className="text-sm text-[#55554F]">Try another filter or date range.</p>
            </div>
          ) : (
            <>
              <div className="space-y-3 md:hidden">
                {filteredSyncLogs.map((row) => (
                  <article key={row.id} className="v2-card p-4 space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span
                        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                          row.success === false
                            ? 'bg-[#111111] text-[#FCC522]'
                            : 'bg-[#F7F7F5] border border-[#E5E5E0] text-[#111111]'
                        }`}
                      >
                        {row.success === false ? 'Failed' : 'Success'}
                      </span>
                      <span className="inline-flex items-center gap-1 text-[11px] text-[#55554F]">
                        <Clock className="w-3 h-3" />
                        {formatDateTime(row.created_at)}
                      </span>
                    </div>
                    <p className="text-sm font-bold text-[#111111]">
                      {row.webhook_event || row.webhook_type || 'Sync Event'}
                      {row.order_id ? ` · Order #${row.order_id}` : ''}
                    </p>
                    {row.error_message ? (
                      <p className="text-xs text-[#55554F]">{row.error_message}</p>
                    ) : null}
                    {row.order_id ? (
                      <button
                        type="button"
                        onClick={() => openBreakdown(row.order_id!)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl bg-[#FCC522] px-3 text-xs font-bold text-[#111111]"
                      >
                        <Layers className="w-3.5 h-3.5" />
                        View Breakdown
                      </button>
                    ) : null}
                  </article>
                ))}
              </div>

              <div className="hidden md:block v2-card overflow-hidden">
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#F7F7F5] border-b border-[#E5E5E0] text-[11px] font-bold uppercase tracking-[0.08em] text-[#55554F]">
                        <th className="py-3.5 px-4">When</th>
                        <th className="py-3.5 px-4">Event</th>
                        <th className="py-3.5 px-4">Order</th>
                        <th className="py-3.5 px-4">Status</th>
                        <th className="py-3.5 px-4 text-right">Details</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E5E0] text-sm">
                      {filteredSyncLogs.map((row) => (
                        <tr key={row.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                          <td className="py-3.5 px-4 whitespace-nowrap text-xs text-[#55554F] v2-num">
                            {formatDateTime(row.created_at)}
                          </td>
                          <td className="py-3.5 px-4 font-medium text-[#111111]">
                            {row.webhook_event || row.webhook_type || 'Sync Event'}
                          </td>
                          <td className="py-3.5 px-4 v2-num font-bold text-[#111111]">
                            {row.order_id ? `#${row.order_id}` : row.entity_sku || '—'}
                          </td>
                          <td className="py-3.5 px-4 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                                row.success === false
                                  ? 'bg-[#111111] text-[#FCC522]'
                                  : 'bg-[#F7F7F5] border border-[#E5E5E0] text-[#111111]'
                              }`}
                            >
                              {row.success === false ? 'Failed' : 'Success'}
                            </span>
                          </td>
                          <td className="py-3.5 px-4 text-right">
                            {row.order_id ? (
                              <button
                                type="button"
                                onClick={() => openBreakdown(row.order_id!)}
                                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-[#FCC522] px-3 text-xs font-bold text-[#111111]"
                              >
                                <Layers className="w-3.5 h-3.5" />
                                View Breakdown
                              </button>
                            ) : (
                              <span className="text-xs text-[#55554F]">
                                {row.error_message || '—'}
                              </span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {syncTotal > limit ? (
                <div className="flex items-center justify-between gap-3 pt-1">
                  <p className="text-xs text-[#55554F] v2-num">
                    Showing {syncOffset + 1}–{Math.min(syncOffset + syncLogs.length, syncTotal)} of{' '}
                    {syncTotal}
                  </p>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={syncOffset === 0}
                      onClick={() => setSyncOffset(Math.max(0, syncOffset - limit))}
                      className="min-h-[40px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-bold text-[#111111] disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      disabled={syncOffset + limit >= syncTotal}
                      onClick={() => setSyncOffset(syncOffset + limit)}
                      className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-bold disabled:opacity-40"
                    >
                      Next
                    </button>
                  </div>
                </div>
              ) : null}
            </>
          )}
        </>
      )}

      {/* Combo Component Breakdown Modal */}
      {breakdownOrderId !== null ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-[#111111]/50 p-3 sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Order stock breakdown"
          onClick={() => setBreakdownOrderId(null)}
        >
          <div
            className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-2xl border-2 border-[#111111] bg-[#FFFFFF] p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E5E0]">
              <div>
                <h2 className="text-base font-bold text-[#111111]">
                  Order #{breakdownOrderId} Breakdown
                </h2>
                <p className="text-xs text-[#55554F]">
                  Item and combo pack stock changes for this order.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownOrderId(null)}
                className="flex h-9 w-9 items-center justify-center rounded-full bg-[#F7F7F5] text-[#111111]"
                aria-label="Close breakdown"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="mt-4">
              {breakdownLoading ? (
                <div className="space-y-2">
                  {[1, 2].map((i) => (
                    <div key={i} className="h-16 animate-pulse rounded-xl bg-[#F7F7F5]" />
                  ))}
                </div>
              ) : breakdownError ? (
                <p className="rounded-xl bg-[#F7F7F5] p-3 text-sm font-semibold text-[#111111]">
                  {breakdownError}
                </p>
              ) : breakdownRows.length === 0 ? (
                <p className="rounded-xl bg-[#F7F7F5] p-4 text-center text-sm text-[#55554F]">
                  No stock deductions recorded for this order yet.
                </p>
              ) : (
                <div className="space-y-2.5">
                  {breakdownRows.map((d, idx) => (
                    <div
                      key={`${d.sku}-${idx}`}
                      className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold text-[#111111]">{d.sku}</span>
                        <span className="rounded-full bg-[#111111] px-2 py-0.5 text-[10px] font-bold text-[#FCC522]">
                          {d.isComboComponent ? 'Combo Part' : 'Single Item'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-[#55554F]">
                        {d.transactionType.replace(/_/g, ' ')} · Qty {d.deductedQty}
                      </p>
                      <p className="v2-num mt-1 text-xs font-semibold text-[#111111]">
                        Stock: {d.inWarehouseBefore} → {d.inWarehouseAfter} · Available:{' '}
                        {d.availableForPurchaseBefore} → {d.availableForPurchaseAfter}
                      </p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default V2ActivityLog;
