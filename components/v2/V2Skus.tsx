'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  EyeOff,
  Layers,
  Loader2,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';

interface SingleSkuRecord {
  id: number;
  sku: string;
  name: string;
  description?: string | null;
  woocommerce_product_id?: number | null;
  hidden?: boolean;
  low_stock_threshold?: number | null;
  email_alerts_enabled?: boolean;
}

interface ComboComponent {
  sku: string;
  quantity: number;
}

interface ComboSkuRecord {
  id: number;
  sku: string;
  name: string;
  description?: string | null;
  woocommerce_product_id?: number | null;
  components?: ComboComponent[];
  hidden?: boolean;
  low_stock_threshold?: number | null;
  email_alerts_enabled?: boolean;
}

type SkuTab = 'single' | 'combo';

export function V2Skus() {
  const [tab, setTab] = useState<SkuTab>(() => {
    if (typeof window === 'undefined') return 'single';
    const raw = new URLSearchParams(window.location.search).get('skuTab');
    return raw === 'combo' ? 'combo' : 'single';
  });

  const handleTabChange = (next: SkuTab) => {
    setTab(next);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('skuTab', next);
      window.history.replaceState({}, '', url.toString());
    }
  };
  const [singleSkus, setSingleSkus] = useState<SingleSkuRecord[]>([]);
  const [comboSkus, setComboSkus] = useState<ComboSkuRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; message: string } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Modal state (Add / Edit)
  const [formOpen, setFormOpen] = useState(false);
  const [editingSingle, setEditingSingle] = useState<SingleSkuRecord | null>(null);
  const [editingCombo, setEditingCombo] = useState<ComboSkuRecord | null>(null);
  const [saving, setSaving] = useState(false);

  // Form fields
  const [skuCode, setSkuCode] = useState('');
  const [skuName, setSkuName] = useState('');
  const [description, setDescription] = useState('');
  const [initialStock, setInitialStock] = useState('0');
  const [lowThreshold, setLowThreshold] = useState('');
  const [hidden, setHidden] = useState(false);
  const [emailAlerts, setEmailAlerts] = useState(true);
  const [components, setComponents] = useState<ComboComponent[]>([{ sku: '', quantity: 1 }]);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<{
    kind: SkuTab;
    id: number;
    sku: string;
    name: string;
  } | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadSkus = useCallback(async (isManual = false) => {
    if (isManual) setRefreshing(true);
    else setLoading(true);
    setError(null);
    setForbidden(false);

    try {
      const [singleRes, comboRes] = await Promise.all([
        fetchWithRole('/api/skus/single'),
        fetchWithRole('/api/skus/combo'),
      ]);

      if (singleRes.status === 403 || singleRes.status === 401) {
        setForbidden(true);
        return;
      }

      if (!singleRes.ok || !comboRes.ok) {
        throw new Error('Could not load items right now.');
      }

      const [singleData, comboData] = await Promise.all([singleRes.json(), comboRes.json()]);
      setSingleSkus(Array.isArray(singleData.skus) ? singleData.skus : []);
      setComboSkus(Array.isArray(comboData.skus) ? comboData.skus : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load items right now.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadSkus();
  }, [loadSkus]);

  const openAddModal = () => {
    setEditingSingle(null);
    setEditingCombo(null);
    setSkuCode('');
    setSkuName('');
    setDescription('');
    setInitialStock('0');
    setLowThreshold('');
    setHidden(false);
    setEmailAlerts(true);
    setComponents([{ sku: singleSkus[0]?.sku || '', quantity: 1 }]);
    setNotice(null);
    setFormOpen(true);
  };

  const openEditSingle = (item: SingleSkuRecord) => {
    handleTabChange('single');
    setEditingSingle(item);
    setEditingCombo(null);
    setSkuCode(item.sku);
    setSkuName(item.name);
    setDescription(item.description || '');
    setLowThreshold(
      item.low_stock_threshold !== null && item.low_stock_threshold !== undefined
        ? String(item.low_stock_threshold)
        : ''
    );
    setHidden(Boolean(item.hidden));
    setEmailAlerts(item.email_alerts_enabled !== false);
    setNotice(null);
    setFormOpen(true);
  };

  const openEditCombo = (item: ComboSkuRecord) => {
    handleTabChange('combo');
    setEditingCombo(item);
    setEditingSingle(null);
    setSkuCode(item.sku);
    setSkuName(item.name);
    setDescription(item.description || '');
    setLowThreshold(
      item.low_stock_threshold !== null && item.low_stock_threshold !== undefined
        ? String(item.low_stock_threshold)
        : ''
    );
    setHidden(Boolean(item.hidden));
    setEmailAlerts(item.email_alerts_enabled !== false);
    setComponents(
      Array.isArray(item.components) && item.components.length > 0
        ? item.components.map((c) => ({ sku: c.sku, quantity: Number(c.quantity) || 1 }))
        : [{ sku: singleSkus[0]?.sku || '', quantity: 1 }]
    );
    setNotice(null);
    setFormOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);

    if (!skuName.trim()) {
      setNotice({ type: 'error', message: 'Please enter an item name.' });
      return;
    }

    const isEditing = Boolean(editingSingle || editingCombo);
    if (!isEditing && !skuCode.trim()) {
      setNotice({ type: 'error', message: 'Please enter a SKU code.' });
      return;
    }

    if (tab === 'combo') {
      const validComps = components.filter((c) => c.sku.trim() && c.quantity > 0);
      if (validComps.length === 0) {
        setNotice({ type: 'error', message: 'Add at least one item inside this combo pack.' });
        return;
      }
    }

    setSaving(true);
    try {
      let res: Response;

      if (tab === 'single') {
        if (editingSingle) {
          res = await fetchWithRole(`/api/skus/single/${editingSingle.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: skuName.trim(),
              description: description.trim(),
              hidden,
              lowStockThreshold: lowThreshold === '' ? null : Number(lowThreshold),
              emailAlertsEnabled: emailAlerts,
            }),
          });
        } else {
          res = await fetchWithRole('/api/skus/single', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sku: skuCode.trim(),
              name: skuName.trim(),
              description: description.trim(),
              countInitialization: Number(initialStock) || 0,
            }),
          });
        }
      } else {
        const cleanComponents = components
          .filter((c) => c.sku.trim() && c.quantity > 0)
          .map((c) => ({ sku: c.sku.trim(), quantity: Math.max(1, Math.floor(Number(c.quantity))) }));

        if (editingCombo) {
          res = await fetchWithRole(`/api/skus/combo/${editingCombo.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              name: skuName.trim(),
              description: description.trim(),
              components: cleanComponents,
              hidden,
              lowStockThreshold: lowThreshold === '' ? null : Number(lowThreshold),
              emailAlertsEnabled: emailAlerts,
            }),
          });
        } else {
          res = await fetchWithRole('/api/skus/combo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              sku: skuCode.trim(),
              name: skuName.trim(),
              description: description.trim(),
              components: cleanComponents,
            }),
          });
        }
      }

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not save this item.');
      }

      setFormOpen(false);
      setNotice({
        type: 'info',
        message: isEditing ? 'Item updated successfully.' : 'New item created successfully.',
      });
      await loadSkus(true);
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not save this item.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setNotice(null);
    try {
      const url =
        deleteTarget.kind === 'single'
          ? `/api/skus/single/${deleteTarget.id}`
          : `/api/skus/combo/${deleteTarget.id}`;
      const res = await fetchWithRole(url, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not delete this item.');
      }
      setNotice({
        type: 'info',
        message: data.warning
          ? `Deleted from inventory (${data.warning}).`
          : 'Item deleted successfully.',
      });
      setDeleteTarget(null);
      await loadSkus(true);
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not delete this item.',
      });
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  };

  const q = searchQuery.trim().toLowerCase();

  const visibleSingles = useMemo(() => {
    if (!q) return singleSkus;
    return singleSkus.filter(
      (s) => s.name.toLowerCase().includes(q) || s.sku.toLowerCase().includes(q)
    );
  }, [singleSkus, q]);

  const visibleCombos = useMemo(() => {
    if (!q) return comboSkus;
    return comboSkus.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.sku.toLowerCase().includes(q) ||
        (c.components || []).some((comp) => comp.sku.toLowerCase().includes(q))
    );
  }, [comboSkus, q]);

  if (forbidden) {
    return (
      <div className="v2-card p-8 text-center space-y-2">
        <span className="mx-auto inline-flex h-11 w-11 items-center justify-center rounded-2xl bg-[#111111] text-[#FCC522]">
          <AlertCircle className="w-5 h-5" />
        </span>
        <h1 className="text-lg font-extrabold text-[#111111]">Access Restricted</h1>
        <p className="text-sm text-[#55554F] max-w-sm mx-auto">
          You do not have permission to view or edit items. Please ask an Admin if you need access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
            Product Catalog
          </p>
          <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
            SKUs &amp; Combo Packs
          </h1>
          <p className="mt-1 text-sm text-[#55554F]">
            Add, edit, or hide single products and combo packs synced with WooCommerce.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => loadSkus(true)}
            disabled={refreshing || loading}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
            aria-label="Refresh items"
          >
            <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          <button
            type="button"
            onClick={openAddModal}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition whitespace-nowrap"
          >
            <Plus className="w-4 h-4 text-[#FCC522]" />
            <span>{tab === 'single' ? 'Add Single Item' : 'Add Combo Pack'}</span>
          </button>
        </div>
      </div>

      {/* Tabs + Search */}
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2 sm:max-w-sm">
          <button
            type="button"
            onClick={() => handleTabChange('single')}
            className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl border text-sm font-bold transition ${
              tab === 'single'
                ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
                : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
            }`}
          >
            <Package className="w-4 h-4" />
            <span>Single ({singleSkus.length})</span>
          </button>
          <button
            type="button"
            onClick={() => handleTabChange('combo')}
            className={`inline-flex items-center justify-center gap-2 min-h-[44px] rounded-xl border text-sm font-bold transition ${
              tab === 'combo'
                ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
                : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
            }`}
          >
            <Layers className="w-4 h-4" />
            <span>Combos ({comboSkus.length})</span>
          </button>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#55554F]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by item name or SKU code..."
            className="w-full min-h-[48px] pl-10 pr-10 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] placeholder:text-[#55554F]/75 focus:border-[#111111] focus:outline-none"
          />
          {searchQuery ? (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#55554F] hover:bg-[#F7F7F5]"
            >
              <X className="w-4 h-4" />
            </button>
          ) : null}
        </div>
      </div>

      {/* Notices */}
      {notice ? (
        <div
          className={`rounded-2xl border p-4 flex items-start justify-between gap-3 text-sm ${
            notice.type === 'error'
              ? 'border-[#111111] bg-[#111111] text-[#FFFFFF]'
              : 'border-[#FCC522] bg-[#FFF8DF] text-[#111111]'
          }`}
        >
          <div className="flex items-start gap-2.5">
            {notice.type === 'error' ? (
              <AlertCircle className="w-4 h-4 text-[#FCC522] shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#111111] shrink-0 mt-0.5" />
            )}
            <p className="font-medium">{notice.message}</p>
          </div>
          <button type="button" onClick={() => setNotice(null)} aria-label="Dismiss">
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {error ? (
        <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex items-center justify-between gap-3">
          <p className="text-sm font-medium text-[#111111]">{error}</p>
          <button
            type="button"
            onClick={() => loadSkus(true)}
            className="min-h-[40px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-semibold"
          >
            Try Again
          </button>
        </div>
      ) : null}

      {/* Loading */}
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="v2-card h-20 animate-pulse" />
          ))}
        </div>
      ) : null}

      {/* SINGLE ITEMS */}
      {!loading && !error && tab === 'single' ? (
        visibleSingles.length === 0 ? (
          <div className="v2-card p-10 text-center space-y-2">
            <p className="text-sm font-bold text-[#111111]">No single items found</p>
            <p className="text-sm text-[#55554F]">
              Try a different search or add a new single item.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {visibleSingles.map((item) => (
                <article key={item.id} className="v2-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-mono uppercase text-[#55554F]">{item.sku}</p>
                      <h2 className="text-[15px] font-bold text-[#111111] leading-snug">
                        {item.name}
                      </h2>
                    </div>
                    {item.hidden ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-[#F7F7F5] border border-[#E5E5E0] px-2 py-0.5 text-[11px] font-semibold text-[#55554F]">
                        <EyeOff className="w-3 h-3" />
                        Hidden
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#55554F]">
                    <span>
                      Low alert:{' '}
                      <strong className="v2-num text-[#111111]">
                        {item.low_stock_threshold ?? 'Default'}
                      </strong>
                    </span>
                    <span>
                      Alerts:{' '}
                      <strong className="text-[#111111]">
                        {item.email_alerts_enabled === false ? 'Off' : 'On'}
                      </strong>
                    </span>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E0]">
                    <button
                      type="button"
                      onClick={() => openEditSingle(item)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] rounded-xl border border-[#111111] bg-[#FFFFFF] text-xs font-bold text-[#111111]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'single',
                          id: item.id,
                          sku: item.sku,
                          name: item.name,
                        })
                      }
                      className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl bg-[#111111] text-[#FCC522]"
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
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
                      <th className="py-3.5 px-4">Item</th>
                      <th className="py-3.5 px-4">Visibility</th>
                      <th className="py-3.5 px-4 text-right">Low Alert</th>
                      <th className="py-3.5 px-4">Email Alerts</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-sm">
                    {visibleSingles.map((item) => (
                      <tr key={item.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-[#111111]">{item.name}</p>
                          <p className="text-xs font-mono uppercase text-[#55554F]">{item.sku}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          {item.hidden ? (
                            <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 py-0.5 text-[11px] font-semibold text-[#55554F]">
                              Hidden
                            </span>
                          ) : (
                            <span className="inline-flex items-center rounded-full border border-[#111111]/25 bg-[#FFFFFF] px-2.5 py-0.5 text-[11px] font-semibold text-[#111111]">
                              Visible
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 text-right v2-num text-[#111111]">
                          {item.low_stock_threshold ?? 'Default'}
                        </td>
                        <td className="py-3.5 px-4 text-[#55554F]">
                          {item.email_alerts_enabled === false ? 'Off' : 'On'}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditSingle(item)}
                              className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  kind: 'single',
                                  id: item.id,
                                  sku: item.sku,
                                  name: item.name,
                                })
                              }
                              className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg bg-[#111111] text-[#FCC522] hover:bg-[#2A2A27]"
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      ) : null}

      {/* COMBO PACKS */}
      {!loading && !error && tab === 'combo' ? (
        visibleCombos.length === 0 ? (
          <div className="v2-card p-10 text-center space-y-2">
            <p className="text-sm font-bold text-[#111111]">No combo packs found</p>
            <p className="text-sm text-[#55554F]">
              Try a different search or create a new combo pack.
            </p>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {visibleCombos.map((item) => (
                <article key={item.id} className="v2-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-mono uppercase text-[#55554F]">{item.sku}</p>
                      <h2 className="text-[15px] font-bold text-[#111111] leading-snug">
                        {item.name}
                      </h2>
                    </div>
                    {item.hidden ? (
                      <span className="rounded-full bg-[#F7F7F5] border border-[#E5E5E0] px-2 py-0.5 text-[11px] font-semibold text-[#55554F]">
                        Hidden
                      </span>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(item.components || []).map((c, idx) => (
                      <span
                        key={`${c.sku}-${idx}`}
                        className="inline-flex items-center rounded-full bg-[#F7F7F5] border border-[#E5E5E0] px-2.5 py-0.5 text-[11px] font-semibold text-[#111111] v2-num"
                      >
                        {c.quantity}× {c.sku.toUpperCase()}
                      </span>
                    ))}
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E0]">
                    <button
                      type="button"
                      onClick={() => openEditCombo(item)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 min-h-[42px] rounded-xl border border-[#111111] bg-[#FFFFFF] text-xs font-bold text-[#111111]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setDeleteTarget({
                          kind: 'combo',
                          id: item.id,
                          sku: item.sku,
                          name: item.name,
                        })
                      }
                      className="inline-flex items-center justify-center min-h-[42px] min-w-[42px] rounded-xl bg-[#111111] text-[#FCC522]"
                      aria-label={`Delete ${item.name}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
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
                      <th className="py-3.5 px-4">Items Inside</th>
                      <th className="py-3.5 px-4">Visibility</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-sm">
                    {visibleCombos.map((item) => (
                      <tr key={item.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                        <td className="py-3.5 px-4">
                          <p className="font-semibold text-[#111111]">{item.name}</p>
                          <p className="text-xs font-mono uppercase text-[#55554F]">{item.sku}</p>
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex flex-wrap gap-1.5">
                            {(item.components || []).map((c, idx) => (
                              <span
                                key={`${c.sku}-${idx}`}
                                className="inline-flex items-center rounded-full bg-[#F7F7F5] border border-[#E5E5E0] px-2.5 py-0.5 text-[11px] font-semibold text-[#111111] v2-num"
                              >
                                {c.quantity}× {c.sku.toUpperCase()}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          {item.hidden ? 'Hidden' : 'Visible'}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditCombo(item)}
                              className="inline-flex items-center gap-1 min-h-[36px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111]"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDeleteTarget({
                                  kind: 'combo',
                                  id: item.id,
                                  sku: item.sku,
                                  name: item.name,
                                })
                              }
                              className="inline-flex items-center justify-center min-h-[36px] min-w-[36px] rounded-lg bg-[#111111] text-[#FCC522] hover:bg-[#2A2A27]"
                              aria-label={`Delete ${item.name}`}
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )
      ) : null}

      {/* Add / Edit Modal */}
      {formOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111111]/60 p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Item form"
        >
          <form
            onSubmit={handleSave}
            className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-3xl sm:rounded-2xl border border-[#111111] bg-[#FFFFFF] p-5 sm:p-6 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-[#E5E5E0]">
              <h2 className="text-lg font-extrabold text-[#111111]">
                {editingSingle || editingCombo
                  ? `Edit ${tab === 'single' ? 'Single Item' : 'Combo Pack'}`
                  : `Add ${tab === 'single' ? 'Single Item' : 'Combo Pack'}`}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="inline-flex h-9 w-9 items-center justify-center rounded-xl hover:bg-[#F7F7F5]"
                aria-label="Close form"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  SKU Code
                </span>
                <input
                  type="text"
                  value={skuCode}
                  disabled={Boolean(editingSingle || editingCombo)}
                  onChange={(e) => setSkuCode(e.target.value)}
                  placeholder="e.g. him1"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-mono text-[#111111] disabled:bg-[#F7F7F5]"
                  required
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Item Name
                </span>
                <input
                  type="text"
                  value={skuName}
                  onChange={(e) => setSkuName(e.target.value)}
                  placeholder="Clear name for your team"
                  className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
                  required
                />
              </label>

              <label className="block space-y-1">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Notes (Optional)
                </span>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={2}
                  placeholder="Short description"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
                />
              </label>

              {tab === 'single' && !editingSingle ? (
                <label className="block space-y-1">
                  <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                    Starting Stock Count
                  </span>
                  <input
                    type="number"
                    min={0}
                    value={initialStock}
                    onChange={(e) => setInitialStock(e.target.value)}
                    className="w-full min-h-[46px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm v2-num text-[#111111]"
                  />
                </label>
              ) : null}

              {tab === 'combo' ? (
                <div className="space-y-2 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold uppercase tracking-wide text-[#111111]">
                      Items Inside Combo
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setComponents((prev) => [
                          ...prev,
                          { sku: singleSkus[0]?.sku || '', quantity: 1 },
                        ])
                      }
                      className="text-xs font-bold text-[#111111] underline underline-offset-2"
                    >
                      + Add Row
                    </button>
                  </div>
                  {components.map((comp, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={comp.sku}
                        onChange={(e) =>
                          setComponents((prev) =>
                            prev.map((c, i) => (i === idx ? { ...c, sku: e.target.value } : c))
                          )
                        }
                        className="flex-1 min-w-0 min-h-[42px] px-2.5 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111]"
                      >
                        <option value="">Choose item...</option>
                        {singleSkus.map((s) => (
                          <option key={s.sku} value={s.sku}>
                            {s.sku.toUpperCase()} — {s.name}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        min={1}
                        value={comp.quantity}
                        onChange={(e) =>
                          setComponents((prev) =>
                            prev.map((c, i) =>
                              i === idx ? { ...c, quantity: Math.max(1, Number(e.target.value)) } : c
                            )
                          )
                        }
                        className="w-16 min-h-[42px] px-2 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-center text-sm v2-num font-bold text-[#111111]"
                        aria-label="Quantity"
                      />
                      {components.length > 1 ? (
                        <button
                          type="button"
                          onClick={() =>
                            setComponents((prev) => prev.filter((_, i) => i !== idx))
                          }
                          className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111]"
                          aria-label="Remove row"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      ) : null}
                    </div>
                  ))}
                </div>
              ) : null}

              {editingSingle || editingCombo ? (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <label className="block space-y-1">
                    <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      Low Stock Alert Level
                    </span>
                    <input
                      type="number"
                      min={0}
                      value={lowThreshold}
                      onChange={(e) => setLowThreshold(e.target.value)}
                      placeholder="Leave empty for default"
                      className="w-full min-h-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm v2-num text-[#111111]"
                    />
                  </label>

                  <div className="flex flex-col justify-center gap-2 pt-2">
                    <label className="inline-flex items-center gap-2.5 text-sm font-medium text-[#111111] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={emailAlerts}
                        onChange={(e) => setEmailAlerts(e.target.checked)}
                        className="h-4 w-4 accent-[#111111]"
                      />
                      <span>Send low stock emails</span>
                    </label>
                    <label className="inline-flex items-center gap-2.5 text-sm font-medium text-[#111111] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={hidden}
                        onChange={(e) => setHidden(e.target.checked)}
                        className="h-4 w-4 accent-[#111111]"
                      />
                      <span>Hide from main stock list</span>
                    </label>
                  </div>
                </div>
              ) : null}
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-[#E5E5E0]">
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="min-h-[46px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-6 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>{saving ? 'Saving...' : 'Save Item'}</span>
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* Delete Confirmation Modal */}
      {deleteTarget ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#111111]/60 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Confirm delete"
        >
          <div className="w-full max-w-md rounded-2xl border border-[#111111] bg-[#FFFFFF] p-6 space-y-4">
            <div className="flex items-start gap-3">
              <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#111111] text-[#FCC522]">
                <Trash2 className="w-5 h-5" />
              </span>
              <div>
                <h2 className="text-lg font-extrabold text-[#111111]">Delete this item?</h2>
                <p className="mt-1 text-sm text-[#55554F]">
                  This will remove{' '}
                  <strong className="text-[#111111]">{deleteTarget.name}</strong> (
                  <span className="font-mono uppercase">{deleteTarget.sku}</span>) from both
                  inventory and WooCommerce. This cannot be undone.
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleting}
                className="min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111]"
              >
                Go Back
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleting}
                className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold disabled:opacity-60"
              >
                {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
                <span>{deleting ? 'Deleting...' : 'Yes, Delete'}</span>
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default V2Skus;
