'use client';

import { useSession } from 'next-auth/react';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Eye,
  FilePlus2,
  HelpCircle,
  Loader2,
  Lock,
  Minus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import V2SignaturePad from '@/components/v2/V2SignaturePad';
import V2PdfPreviewModal from '@/components/v2/V2PdfPreviewModal';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import { trimAndSharpenSignature } from '@/lib/v2/signatureImage';
import { evaluateCountVariance } from '@/lib/v2/smartCheck';
import {
  AnomalyReport,
  ManualInputUnit,
  StockCountDefaults,
  StockCountItem,
  StockCountSession,
  StockCountSnapshotRow,
  StockCountStatus,
} from '@/types/stockCount';
import {
  buildWhatsAppSummaryMessage,
  formatAuditDateDisplay,
  formatQty,
  getPdfFilename,
  getStripsPerSku,
  getTodayDateGMT8,
  normalizeManualCount,
  roundQty,
} from '@/lib/utils/stockCount';
import { generateStockCountPdf } from '@/lib/pdf/stockCountPdf';

type ViewMode = 'list' | 'count';
type CountStep = 'setup' | 'items' | 'review';
type ItemFilter = 'all' | 'uncounted' | 'match' | 'minor' | 'major';

interface CountEntry extends StockCountItem {
  reasonPreset?: 'missing' | 'damaged' | 'recounted' | '';
}

function getReasonText(item: CountEntry): string {
  return [item.remarkMissing, item.remarkDamage, item.remarkRecounted]
    .map((s) => (s || '').trim())
    .filter(Boolean)
    .join(' | ');
}

function getVarianceForItem(item: CountEntry) {
  if (item.manualQuantity === null || item.manualQuantity === undefined) {
    return null;
  }
  return evaluateCountVariance(item.systemQuantity, item.manualQuantity);
}

function StatusPill({ status }: { status: StockCountStatus }) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-[11px] font-bold text-[#FCC522] whitespace-nowrap">
        <ShieldCheck className="w-3 h-3 shrink-0" />
        Approved
      </span>
    );
  }
  if (status === 'submitted') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#111111] bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-bold text-[#111111] whitespace-nowrap">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        Submitted
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#FCC522] px-2.5 py-1 text-[11px] font-bold text-[#111111] whitespace-nowrap">
      <ClipboardCheck className="w-3 h-3 shrink-0" />
      Draft
    </span>
  );
}

function VarianceBadge({
  variance,
}: {
  variance: ReturnType<typeof evaluateCountVariance> | null;
}) {
  if (!variance) {
    return (
      <span className="inline-flex items-center rounded-full border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 py-1 text-[11px] font-semibold text-[#55554F] whitespace-nowrap">
        Not counted
      </span>
    );
  }

  const sign = variance.diff > 0 ? '+' : '';
  if (variance.level === 'match') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full border border-[#111111]/25 bg-[#FFFFFF] px-2.5 py-1 text-[11px] font-semibold text-[#111111] whitespace-nowrap">
        <CheckCircle2 className="w-3 h-3 shrink-0" />
        Match (0)
      </span>
    );
  }

  if (variance.level === 'minor') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-[#FCC522] px-2.5 py-1 text-[11px] font-bold text-[#111111] whitespace-nowrap v2-num">
        <AlertTriangle className="w-3 h-3 shrink-0" />
        Minor ({sign}{formatQty(variance.diff)})
      </span>
    );
  }

  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-1 text-[11px] font-bold text-[#FCC522] whitespace-nowrap v2-num">
      <AlertCircle className="w-3 h-3 shrink-0" />
      Major ({sign}{formatQty(variance.diff)})
    </span>
  );
}

function triggerPdfDownload(bytes: Uint8Array, filename: string) {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function V2StockCount() {
  const { data: authSession } = useSession();
  const today = useMemo(() => getTodayDateGMT8(), []);
  const canApprove = Boolean(
    authSession?.user &&
      (authSession.user.role === 'admin' ||
        authSession.user.role === 'dev' ||
        authSession.user.canVerifyStockCount)
  );

  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [step, setStep] = useState<CountStep>('items');
  const [showGuide, setShowGuide] = useState(false);
  const [confirmApproveOpen, setConfirmApproveOpen] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ id: number; label: string } | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [copiedId, setCopiedId] = useState<number | 'active' | null>(null);
  const [hydratedUrl, setHydratedUrl] = useState(false);

  // List state
  const [sessions, setSessions] = useState<StockCountSession[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Active session state
  const [activeSessionId, setActiveSessionId] = useState<number | null>(null);
  const [sessionStatus, setSessionStatus] = useState<StockCountStatus>('draft');
  const [auditDate, setAuditDate] = useState<string>(today);
  const [auditorName, setAuditorName] = useState<string>('');
  const [location, setLocation] = useState<string>('Main Warehouse');
  const [copyNo, setCopyNo] = useState<string>('');
  const [checkedByName, setCheckedByName] = useState<string>('');
  const [checkedBySignature, setCheckedBySignature] = useState<string | null>(null);
  const [checkedByDate, setCheckedByDate] = useState<string>(today);
  const [verifiedByName, setVerifiedByName] = useState<string>('');
  const [verifiedBySignature, setVerifiedBySignature] = useState<string | null>(null);
  const [verifiedByDate, setVerifiedByDate] = useState<string>('');
  const [aiAnalysis, setAiAnalysis] = useState<AnomalyReport | null>(null);
  const [loadingDefaults, setLoadingDefaults] = useState(false);
  const [analyzingAi, setAnalyzingAi] = useState(false);
  const [items, setItems] = useState<CountEntry[]>([]);

  // Count UI helpers
  const [loadingCount, setLoadingCount] = useState(false);
  const [saving, setSaving] = useState(false);
  const [exportingPdfId, setExportingPdfId] = useState<number | 'active' | null>(null);
  const [pdfPreview, setPdfPreview] = useState<{
    url: string;
    bytes: Uint8Array;
    filename: string;
  } | null>(null);

  const openPdfPreview = useCallback((bytes: Uint8Array, filename: string) => {
    const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
    const blob = new Blob([ab], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return { url, bytes, filename };
    });
  }, []);

  const closePdfPreview = useCallback(() => {
    setPdfPreview((prev) => {
      if (prev?.url) URL.revokeObjectURL(prev.url);
      return null;
    });
  }, []);

  const handleConfirmPdfDownload = useCallback(() => {
    if (!pdfPreview) return;
    triggerPdfDownload(pdfPreview.bytes, pdfPreview.filename);
  }, [pdfPreview]);

  useEffect(() => {
    return () => {
      setPdfPreview((prev) => {
        if (prev?.url) URL.revokeObjectURL(prev.url);
        return null;
      });
    };
  }, []);
  const [searchQuery, setSearchQuery] = useState('');
  const [itemFilter, setItemFilter] = useState<ItemFilter>('all');
  const [notice, setNotice] = useState<{ type: 'info' | 'error'; message: string } | null>(null);

  const isLocked = sessionStatus === 'approved';
  const currentUserId = authSession?.user?.id ? Number(authSession.user.id) : null;

  const canDeleteSession = useCallback(
    (s: Pick<StockCountSession, 'status' | 'createdBy'>) => {
      if (s.status === 'approved') return false;
      if (canApprove) return true;
      return s.status === 'draft' && currentUserId !== null && s.createdBy === currentUserId;
    },
    [canApprove, currentUserId]
  );

  const syncUrlState = useCallback((mode: ViewMode, sessionId: number | null) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    url.searchParams.set('scView', mode);
    if (mode === 'count' && sessionId) {
      url.searchParams.set('scSession', String(sessionId));
    } else {
      url.searchParams.delete('scSession');
    }
    window.history.replaceState({}, '', `${url.pathname}${url.search}`);
  }, []);

  const loadSessions = useCallback(async (silent = false) => {
    if (!silent) setLoadingList(true);
    if (!silent) setListError(null);
    try {
      const res = await fetchWithRole('/api/stock-count/sessions?limit=30', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load stock count records.');
      }
      setSessions(Array.isArray(data.sessions) ? data.sessions : []);
    } catch (err) {
      if (!silent) {
        setListError(err instanceof Error ? err.message : 'Could not load stock count records.');
      }
    } finally {
      if (!silent) setLoadingList(false);
    }
  }, []);

  useEffect(() => {
    loadSessions(false);
  }, [loadSessions]);

  // Silent auto-refresh every 30s on the sessions list
  useEffect(() => {
    if (viewMode !== 'list') return;
    const timer = window.setInterval(() => {
      loadSessions(true);
    }, 30000);
    return () => window.clearInterval(timer);
  }, [viewMode, loadSessions]);

  const loadSnapshotForDate = useCallback(async (dateStr: string) => {
    setLoadingCount(true);
    setNotice(null);
    try {
      const res = await fetch(
        `/api/stock-count/snapshot?date=${encodeURIComponent(dateStr)}`,
        { cache: 'no-store' }
      );
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not load stock numbers for this date.');
      }
      const rows: StockCountSnapshotRow[] = Array.isArray(data.items) ? data.items : [];
      const mapped: CountEntry[] = rows.map((row, idx) => ({
        singleSkuId: row.singleSkuId,
        sku: row.sku,
        skuName: row.skuName,
        skuNote: row.skuNote || '',
        systemQuantity: Number(row.systemQuantity ?? 0),
        manualQuantity: null,
        manualInputUnit: 'sku',
        manualRawCount: null,
        difference: null,
        remarkDamage: '',
        remarkMissing: '',
        remarkRecounted: '',
        sortOrder: idx,
        hasHistoryOnDate: Boolean(row.hasHistoryOnDate),
        reasonPreset: '',
      }));
      setItems(mapped);
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not load stock snapshot.',
      });
    } finally {
      setLoadingCount(false);
    }
  }, []);

  const loadAndApplyDefaults = useCallback(
    async (options: { showFeedback?: boolean } = {}) => {
      setLoadingDefaults(true);
      try {
        const res = await fetchWithRole('/api/stock-count/defaults', { cache: 'no-store' });
        const data = await res.json();
        if (!res.ok || !data.success || !data.defaults) {
          throw new Error(data.error || 'Could not load saved defaults.');
        }
        const d: StockCountDefaults = data.defaults;
        if (d.general?.location) setLocation(d.general.location);
        if (d.general?.auditorName) setAuditorName(d.general.auditorName);
        if (d.checkedBy?.name) setCheckedByName(d.checkedBy.name);
        else if (d.general?.auditorName) setCheckedByName(d.general.auditorName);
        if (d.checkedBy?.signature) setCheckedBySignature(d.checkedBy.signature);
        if (canApprove) {
          if (d.verifiedBy?.name) setVerifiedByName(d.verifiedBy.name);
          if (d.verifiedBy?.signature) setVerifiedBySignature(d.verifiedBy.signature);
        }
        if (options.showFeedback) {
          setNotice({
            type: 'info',
            message: 'Saved defaults loaded for this count.',
          });
        }
      } catch (err) {
        if (options.showFeedback) {
          setNotice({
            type: 'error',
            message: err instanceof Error ? err.message : 'Could not load saved defaults.',
          });
        }
      } finally {
        setLoadingDefaults(false);
      }
    },
    [canApprove]
  );

  const handleStartNewCount = async () => {
    setActiveSessionId(null);
    setSessionStatus('draft');
    setAuditDate(today);
    setAuditorName('');
    setLocation('Main Warehouse');
    setCopyNo('');
    setCheckedByName('');
    setCheckedBySignature(null);
    setCheckedByDate(today);
    setVerifiedByName('');
    setVerifiedBySignature(null);
    setVerifiedByDate(today);
    setAiAnalysis(null);
    setConfirmApproveOpen(false);
    setSearchQuery('');
    setItemFilter('all');
    setNotice(null);
    setStep('setup');
    setViewMode('count');
    syncUrlState('count', null);
    await Promise.all([loadSnapshotForDate(today), loadAndApplyDefaults({ showFeedback: false })]);
  };

  const handleOpenSession = useCallback(async (id: number) => {
    setLoadingCount(true);
    setNotice(null);
    setSearchQuery('');
    setItemFilter('all');
    setConfirmApproveOpen(false);
    setViewMode('count');
    setStep('items');
    syncUrlState('count', id);
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        throw new Error(data.error || 'Could not open this stock count record.');
      }
      const s: StockCountSession = data.session;
      setActiveSessionId(s.id);
      setSessionStatus(s.status);
      setAuditDate(s.auditDate || today);
      setAuditorName(s.auditorName || '');
      setLocation(s.location || '');
      setCopyNo(s.copyNo || '');
      setCheckedByName(s.checkedByName || '');
      setCheckedBySignature(s.checkedBySignature || null);
      setCheckedByDate(s.checkedByDate || s.auditDate || today);
      setVerifiedByName(s.verifiedByName || '');
      setVerifiedBySignature(s.verifiedBySignature || null);
      setVerifiedByDate(s.verifiedByDate || '');
      setAiAnalysis(s.aiAnalysis || null);
      setItems(
        Array.isArray(s.items)
          ? s.items.map((it) => ({
              ...it,
              reasonPreset: it.remarkMissing
                ? 'missing'
                : it.remarkDamage
                ? 'damaged'
                : it.remarkRecounted
                ? 'recounted'
                : '',
            }))
          : []
      );
      if (s.status === 'approved') {
        setStep('review');
      }
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not open record.',
      });
      setViewMode('list');
      syncUrlState('list', null);
    } finally {
      setLoadingCount(false);
    }
  }, [syncUrlState, today]);

  // Restore active session from URL query (?scView=count&scSession=<id>) on refresh
  useEffect(() => {
    if (hydratedUrl || typeof window === 'undefined') return;
    setHydratedUrl(true);
    const params = new URLSearchParams(window.location.search);
    const scView = params.get('scView');
    const scSession = params.get('scSession');
    if (scView === 'count' && scSession && /^\d+$/.test(scSession)) {
      handleOpenSession(Number(scSession));
    }
  }, [hydratedUrl, handleOpenSession]);

  const updateItemCount = (
    sku: string,
    nextRawValue: number | null,
    overrideUnit?: ManualInputUnit
  ) => {
    if (isLocked) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.sku !== sku) return item;
        const unit: ManualInputUnit = overrideUnit ?? (item.manualInputUnit === 'strips' ? 'strips' : 'sku');
        const normalized = normalizeManualCount({
          sku: item.sku,
          inputUnit: unit,
          rawCount: nextRawValue,
        });
        return {
          ...item,
          manualInputUnit: normalized.manualInputUnit,
          manualRawCount: normalized.manualRawCount,
          manualQuantity: normalized.manualQuantity,
          difference:
            normalized.manualQuantity !== null
              ? roundQty(normalized.manualQuantity - item.systemQuantity)
              : null,
        };
      })
    );
  };

  const stepItemCount = (sku: string, delta: number) => {
    if (isLocked) return;
    const current = items.find((i) => i.sku === sku);
    if (!current) return;
    const unit: ManualInputUnit = current.manualInputUnit === 'strips' ? 'strips' : 'sku';
    const stripsPerSku = getStripsPerSku(current.sku);
    const base =
      current.manualRawCount !== null && current.manualRawCount !== undefined
        ? current.manualRawCount
        : current.manualQuantity !== null && current.manualQuantity !== undefined
        ? current.manualQuantity
        : unit === 'strips' && stripsPerSku
        ? Math.max(0, current.systemQuantity * stripsPerSku)
        : Math.max(0, current.systemQuantity);
    updateItemCount(sku, Math.max(0, base + delta), unit);
  };

  const handleMarkAllReviewed = () => {
    if (isLocked) return;
    let updatedCount = 0;
    setItems((prev) =>
      prev.map((item) => {
        if (item.manualQuantity !== null && item.manualQuantity !== undefined) {
          return item;
        }
        updatedCount += 1;
        const safeQty = Math.max(0, roundQty(item.systemQuantity));
        return {
          ...item,
          manualInputUnit: 'sku',
          manualRawCount: safeQty,
          manualQuantity: safeQty,
          difference: roundQty(safeQty - item.systemQuantity),
        };
      })
    );
    setNotice({
      type: 'info',
      message:
        updatedCount > 0
          ? `Marked ${updatedCount} uncounted item(s) as matching the system. Your existing entries were kept.`
          : 'All items already have a count entered.',
    });
  };

  const handleConfirmDeleteSession = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setNotice(null);
    setListError(null);
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Could not delete this stock count.');
      }
      const deletedId = deleteTarget.id;
      setDeleteTarget(null);
      if (activeSessionId === deletedId) {
        setActiveSessionId(null);
        setViewMode('list');
        syncUrlState('list', null);
      }
      await loadSessions(false);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not delete this stock count.';
      if (viewMode === 'list') setListError(msg);
      else setNotice({ type: 'error', message: msg });
    } finally {
      setDeleting(false);
    }
  };

  const copySummaryText = async (
    key: number | 'active',
    summarySession: Pick<
      StockCountSession,
      | 'docNo'
      | 'auditDate'
      | 'auditorName'
      | 'location'
      | 'copyNo'
      | 'status'
      | 'checkedByName'
      | 'verifiedByName'
    >,
    summaryItems: StockCountItem[]
  ) => {
    try {
      const text = buildWhatsAppSummaryMessage(summarySession, summaryItems);
      await navigator.clipboard.writeText(text);
      setCopiedId(key);
      window.setTimeout(() => setCopiedId((prev) => (prev === key ? null : prev)), 2500);
    } catch {
      const msg = 'Could not copy summary to clipboard.';
      if (viewMode === 'list') setListError(msg);
      else setNotice({ type: 'error', message: msg });
    }
  };

  const handleCopyActiveWhatsApp = () => {
    copySummaryText(
      'active',
      {
        docNo: 'HIM-FRM-OP-003',
        auditDate,
        auditorName,
        location,
        copyNo,
        status: sessionStatus,
        checkedByName: checkedByName || auditorName,
        verifiedByName,
      },
      items
    );
  };

  const handleCopySessionWhatsApp = async (sessionId: number) => {
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${sessionId}`, {
        cache: 'no-store',
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        throw new Error(data.error || 'Could not load this record.');
      }
      const s: StockCountSession = data.session;
      await copySummaryText(sessionId, s, Array.isArray(s.items) ? s.items : []);
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Could not copy summary.');
    }
  };

  const updateItemReason = (
    sku: string,
    preset: 'missing' | 'damaged' | 'recounted',
    note: string
  ) => {
    if (isLocked) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.sku !== sku) return item;
        return {
          ...item,
          reasonPreset: preset,
          remarkMissing: preset === 'missing' ? note : '',
          remarkDamage: preset === 'damaged' ? note : '',
          remarkRecounted: preset === 'recounted' ? note : '',
        };
      })
    );
  };

  const stats = useMemo(() => {
    let counted = 0;
    let match = 0;
    let minor = 0;
    let major = 0;
    let missingReasonCount = 0;

    items.forEach((item) => {
      const v = getVarianceForItem(item);
      if (!v) return;
      counted += 1;
      if (v.level === 'match') match += 1;
      else if (v.level === 'minor') minor += 1;
      else if (v.level === 'major') {
        major += 1;
        if (v.needsReason && !getReasonText(item)) {
          missingReasonCount += 1;
        }
      }
    });

    return {
      total: items.length,
      counted,
      uncounted: items.length - counted,
      match,
      minor,
      major,
      missingReasonCount,
    };
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const v = getVarianceForItem(item);
      if (itemFilter === 'uncounted' && v !== null) return false;
      if (itemFilter === 'match' && v?.level !== 'match') return false;
      if (itemFilter === 'minor' && v?.level !== 'minor') return false;
      if (itemFilter === 'major' && v?.level !== 'major') return false;
      if (!q) return true;
      return (
        item.skuName.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q)
      );
    });
  }, [items, searchQuery, itemFilter]);

  const listSummary = useMemo(() => {
    return {
      total: sessions.length,
      drafts: sessions.filter((s) => s.status === 'draft').length,
      completed: sessions.filter((s) => s.status === 'submitted' || s.status === 'approved').length,
    };
  }, [sessions]);

  const handleRunAiAnalysis = async () => {
    if (items.length === 0) {
      setNotice({ type: 'error', message: 'There are no items loaded to check yet.' });
      return;
    }
    setAnalyzingAi(true);
    setNotice(null);
    try {
      const res = await fetchWithRole('/api/stock-count/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId: activeSessionId || undefined,
          auditDate,
          useAi: true,
          items: items.map((item) => ({
            sku: item.sku,
            manualQuantity: item.manualQuantity,
            manualInputUnit: item.manualInputUnit === 'strips' ? 'strips' : 'sku',
            manualRawCount:
              item.manualRawCount !== undefined ? item.manualRawCount : item.manualQuantity,
            remarkDamage: item.remarkDamage || '',
            remarkMissing: item.remarkMissing || '',
            remarkRecounted: item.remarkRecounted || '',
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.report) {
        throw new Error(data.error || 'Could not run the anomaly check right now.');
      }
      setAiAnalysis(data.report);
      setNotice({
        type: 'info',
        message: 'Smart check finished. Review the findings below.',
      });
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not run the anomaly check.',
      });
    } finally {
      setAnalyzingAi(false);
    }
  };

  const saveSession = async (targetStatus: 'draft' | 'submitted' | 'approved') => {
    if (isLocked) return;
    setNotice(null);

    if (targetStatus === 'approved' && !canApprove) {
      setNotice({
        type: 'error',
        message: 'Only an Admin or authorised verifier can approve this count.',
      });
      return;
    }

    if (items.length === 0) {
      setNotice({ type: 'error', message: 'There are no items loaded to save yet.' });
      return;
    }

    if ((targetStatus === 'submitted' || targetStatus === 'approved') && stats.missingReasonCount > 0) {
      setNotice({
        type: 'error',
        message: `Please add a short reason for ${stats.missingReasonCount} item${
          stats.missingReasonCount === 1 ? '' : 's'
        } with a major difference before ${targetStatus === 'approved' ? 'approving' : 'submitting'}.`,
      });
      setItemFilter('major');
      setStep('items');
      return;
    }

    setSaving(true);
    setConfirmApproveOpen(false);
    try {
      const payload: Record<string, any> = {
        auditDate,
        auditorName,
        location,
        copyNo,
        status: targetStatus,
        checkedByName: checkedByName || auditorName,
        checkedBySignature,
        checkedByDate: checkedByDate || auditDate,
        aiAnalysis,
        items: items.map((item, idx) => ({
          sku: item.sku,
          manualQuantity: item.manualQuantity,
          manualInputUnit: item.manualInputUnit === 'strips' ? 'strips' : 'sku',
          manualRawCount:
            item.manualRawCount !== undefined ? item.manualRawCount : item.manualQuantity,
          remarkDamage: item.remarkDamage || '',
          remarkMissing: item.remarkMissing || '',
          remarkRecounted: item.remarkRecounted || '',
          sortOrder: idx,
        })),
      };

      if (canApprove) {
        payload.verifiedByName = verifiedByName;
        payload.verifiedBySignature = verifiedBySignature;
        payload.verifiedByDate = verifiedByDate || (targetStatus === 'approved' ? today : null);
      }

      const url = activeSessionId
        ? `/api/stock-count/sessions/${activeSessionId}`
        : '/api/stock-count/sessions';
      const method = activeSessionId ? 'PUT' : 'POST';

      const res = await fetchWithRole(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        throw new Error(data.error || 'Could not save this stock count.');
      }

      const saved: StockCountSession = data.session;
      setActiveSessionId(saved.id);
      setSessionStatus(saved.status);
      syncUrlState('count', saved.id);
      if (saved.verifiedByDate) setVerifiedByDate(saved.verifiedByDate);
      setNotice({
        type: 'info',
        message:
          targetStatus === 'approved'
            ? 'Stock count verified & approved. It is now locked for records.'
            : targetStatus === 'submitted'
            ? 'Stock count submitted successfully. You can download the PDF report below.'
            : 'Draft saved. You can continue counting anytime.',
      });
      await loadSessions();
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not save this stock count.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadActivePdf = async () => {
    setExportingPdfId('active');
    setNotice(null);
    try {
      const [cleanCheckedSig, cleanVerifiedSig] = await Promise.all([
        trimAndSharpenSignature(checkedBySignature, {
          minHeight: 260,
          maxWidth: 1000,
          maxHeight: 360,
          whiteBackground: true,
          enhanceInk: true,
        }),
        trimAndSharpenSignature(verifiedBySignature, {
          minHeight: 260,
          maxWidth: 1000,
          maxHeight: 360,
          whiteBackground: true,
          enhanceInk: true,
        }),
      ]);
      const sessionForPdf: StockCountSession = {
        id: activeSessionId || 0,
        docNo: 'HIM-FRM-OP-003',
        revision: '01',
        originDate: auditDate,
        effectiveDate: auditDate,
        copyNo,
        auditDate,
        auditorName,
        location,
        status: sessionStatus,
        totalSkus: stats.total,
        countedSkus: stats.counted,
        mismatchedSkus: stats.minor + stats.major,
        checkedByName: checkedByName || auditorName,
        checkedBySignature: cleanCheckedSig,
        checkedByDate: checkedByDate || auditDate,
        checkedByUserId: null,
        verifiedByName,
        verifiedBySignature: cleanVerifiedSig,
        verifiedByDate: verifiedByDate || null,
        verifiedByUserId: null,
        aiAnalysis,
        createdBy: null,
        createdAt: new Date().toISOString(),
        updatedBy: null,
        updatedAt: new Date().toISOString(),
      };
      const bytes = await generateStockCountPdf(sessionForPdf, items);
      openPdfPreview(bytes, getPdfFilename(auditDate, location));
    } catch (err) {
      setNotice({
        type: 'error',
        message: err instanceof Error ? err.message : 'Could not generate PDF report.',
      });
    } finally {
      setExportingPdfId(null);
    }
  };

  const handleDownloadSessionPdf = async (sessionId: number) => {
    setExportingPdfId(sessionId);
    setListError(null);
    try {
      const res = await fetch(`/api/stock-count/sessions/${sessionId}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        throw new Error(data.error || 'Could not load this record for PDF export.');
      }
      const s: StockCountSession = data.session;
      const [cleanCheckedSig, cleanVerifiedSig] = await Promise.all([
        trimAndSharpenSignature(s.checkedBySignature, {
          minHeight: 260,
          maxWidth: 1000,
          maxHeight: 360,
          whiteBackground: true,
          enhanceInk: true,
        }),
        trimAndSharpenSignature(s.verifiedBySignature, {
          minHeight: 260,
          maxWidth: 1000,
          maxHeight: 360,
          whiteBackground: true,
          enhanceInk: true,
        }),
      ]);
      const sessionForPdf: StockCountSession = {
        ...s,
        checkedBySignature: cleanCheckedSig,
        verifiedBySignature: cleanVerifiedSig,
      };
      const bytes = await generateStockCountPdf(
        sessionForPdf,
        Array.isArray(s.items) ? s.items : []
      );
      openPdfPreview(bytes, getPdfFilename(s.auditDate, s.location));
    } catch (err) {
      setListError(err instanceof Error ? err.message : 'Could not generate PDF report.');
    } finally {
      setExportingPdfId(null);
    }
  };

  // --- VIEW 1: SESSIONS LIST ---
  if (viewMode === 'list') {
    return (
      <div className="space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#8A6500]">
              Daily Operations
            </p>
            <h1 className="mt-1 text-2xl sm:text-[28px] font-extrabold tracking-tight text-[#111111]">
              Stock Count
            </h1>
            <p className="mt-1 text-sm text-[#55554F]">
              Count physical stock on your phone, spot big differences, and export PDF reports.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto">
            <button
              type="button"
              onClick={() => setShowGuide(true)}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] transition whitespace-nowrap"
              aria-label="Open quick guide"
            >
              <HelpCircle className="w-4 h-4" />
              <span className="hidden sm:inline">Quick Guide</span>
            </button>
            <button
              type="button"
              onClick={() => loadSessions(false)}
              disabled={loadingList}
              className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
              aria-label="Refresh stock count list"
            >
              <RefreshCw className={`w-4 h-4 ${loadingList ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={handleStartNewCount}
              className="inline-flex items-center justify-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] active:scale-[0.99] transition whitespace-nowrap"
            >
              <FilePlus2 className="w-4 h-4 text-[#FCC522]" />
              <span>Start New Count</span>
            </button>
          </div>
        </div>

        {/* Summary Strip (colored cards use rounded-2xl border directly, never .v2-card) */}
        <div className="grid grid-cols-3 gap-3">
          <div className="rounded-2xl border border-[#111111] bg-[#111111] p-4 text-[#FFFFFF]">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#FFFFFF]/75">
              Total
            </p>
            <p className="v2-num mt-1 text-2xl font-extrabold leading-none">{listSummary.total}</p>
          </div>
          <div className="rounded-2xl border border-[#FCC522] bg-[#FCC522] p-4 text-[#111111]">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#111111]/80">
              Drafts
            </p>
            <p className="v2-num mt-1 text-2xl font-extrabold leading-none">{listSummary.drafts}</p>
          </div>
          <div className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 text-[#111111]">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
              Done
            </p>
            <p className="v2-num mt-1 text-2xl font-extrabold leading-none">
              {listSummary.completed}
            </p>
          </div>
        </div>

        {listError ? (
          <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
            <div className="flex-1 text-sm">
              <p className="font-bold text-[#111111]">Could not load stock count records</p>
              <p className="text-[#55554F]">{listError}</p>
            </div>
          </div>
        ) : null}

        {loadingList ? (
          <div className="space-y-3" aria-busy="true" aria-label="Loading stock count records">
            {[1, 2, 3].map((i) => (
              <div key={i} className="v2-card h-24 animate-pulse bg-[#FFFFFF]" />
            ))}
          </div>
        ) : sessions.length === 0 ? (
          <div className="v2-card p-10 text-center space-y-3">
            <span className="mx-auto inline-flex h-12 w-12 items-center justify-center rounded-2xl bg-[#F7F7F5] border border-[#E5E5E0] text-[#111111]">
              <ClipboardCheck className="w-6 h-6" />
            </span>
            <p className="text-base font-bold text-[#111111]">No stock counts yet</p>
            <p className="text-sm text-[#55554F] max-w-sm mx-auto">
              Start your first count to check physical stock against the system numbers.
            </p>
            <div className="pt-2">
              <button
                type="button"
                onClick={handleStartNewCount}
                className="inline-flex items-center justify-center gap-2 min-h-[46px] px-5 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition"
              >
                <FilePlus2 className="w-4 h-4 text-[#FCC522]" />
                <span>Start Your First Count</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="space-y-3 md:hidden">
              {sessions.map((s) => (
                <article key={s.id} className="v2-card p-4 space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-sm font-extrabold text-[#111111]">
                        {formatAuditDateDisplay(s.auditDate)}
                      </p>
                      <p className="text-xs text-[#55554F] truncate">
                        {s.location || 'No location'} {s.auditorName ? `· ${s.auditorName}` : ''}
                      </p>
                    </div>
                    <StatusPill status={s.status} />
                  </div>

                  <div className="grid grid-cols-2 gap-2 pt-2 border-t border-[#E5E5E0]">
                    <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                        Counted
                      </p>
                      <p className="v2-num mt-0.5 text-base font-extrabold text-[#111111]">
                        {s.countedSkus} / {s.totalSkus}
                      </p>
                    </div>
                    <div className="rounded-xl bg-[#F7F7F5] px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide text-[#55554F]">
                        Differences
                      </p>
                      <p className="v2-num mt-0.5 text-base font-extrabold text-[#111111]">
                        {s.mismatchedSkus}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={() => handleOpenSession(s.id)}
                      className="flex-1 min-h-[44px] rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition"
                    >
                      {s.status === 'approved' ? 'View' : 'Continue'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopySessionWhatsApp(s.id)}
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition"
                      aria-label="Copy WhatsApp summary"
                      title="Copy WhatsApp summary"
                    >
                      {copiedId === s.id ? (
                        <CheckCircle2 className="w-4 h-4 text-[#8A6500]" />
                      ) : (
                        <Copy className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDownloadSessionPdf(s.id)}
                      disabled={exportingPdfId === s.id}
                      className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] hover:bg-[#F7F7F5] transition disabled:opacity-60"
                      aria-label="Download PDF report"
                    >
                      {exportingPdfId === s.id ? (
                        <Loader2 className="w-4 h-4 animate-spin" />
                      ) : (
                        <Download className="w-4 h-4" />
                      )}
                    </button>
                    {canDeleteSession(s) ? (
                      <button
                        type="button"
                        onClick={() =>
                          setDeleteTarget({
                            id: s.id,
                            label: `${formatAuditDateDisplay(s.auditDate)} (${s.location || 'Count'})`,
                          })
                        }
                        className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111] hover:border-[#111111] transition"
                        aria-label="Delete draft"
                        title="Delete count"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : null}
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
                      <th className="py-3.5 px-4">Date</th>
                      <th className="py-3.5 px-4">Location</th>
                      <th className="py-3.5 px-4">Status</th>
                      <th className="py-3.5 px-4 text-right">Counted</th>
                      <th className="py-3.5 px-4 text-right">Differences</th>
                      <th className="py-3.5 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E5E0] text-sm">
                    {sessions.map((s) => (
                      <tr key={s.id} className="hover:bg-[#F7F7F5]/70 transition-colors">
                        <td className="py-3.5 px-4 font-semibold text-[#111111] whitespace-nowrap">
                          {formatAuditDateDisplay(s.auditDate)}
                        </td>
                        <td className="py-3.5 px-4 text-[#111111]">
                          <p className="font-medium">{s.location || '—'}</p>
                          {s.auditorName ? (
                            <p className="text-xs text-[#55554F]">{s.auditorName}</p>
                          ) : null}
                        </td>
                        <td className="py-3.5 px-4">
                          <StatusPill status={s.status} />
                        </td>
                        <td className="py-3.5 px-4 text-right v2-num text-[#111111]">
                          {s.countedSkus} / {s.totalSkus}
                        </td>
                        <td className="py-3.5 px-4 text-right v2-num font-bold text-[#111111]">
                          {s.mismatchedSkus}
                        </td>
                        <td className="py-3.5 px-4">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => handleCopySessionWhatsApp(s.id)}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111] transition"
                              title="Copy WhatsApp summary"
                            >
                              {copiedId === s.id ? (
                                <CheckCircle2 className="w-3.5 h-3.5 text-[#8A6500]" />
                              ) : (
                                <Copy className="w-3.5 h-3.5" />
                              )}
                              <span>{copiedId === s.id ? 'Copied' : 'Copy'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDownloadSessionPdf(s.id)}
                              disabled={exportingPdfId === s.id}
                              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 rounded-lg border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
                            >
                              {exportingPdfId === s.id ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Download className="w-3.5 h-3.5" />
                              )}
                              <span>PDF</span>
                            </button>
                            {canDeleteSession(s) ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setDeleteTarget({
                                    id: s.id,
                                    label: `${formatAuditDateDisplay(s.auditDate)} (${s.location || 'Count'})`,
                                  })
                                }
                                className="inline-flex items-center justify-center min-h-[38px] min-w-[38px] rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111] hover:border-[#111111] transition"
                                aria-label="Delete draft"
                                title="Delete count"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            ) : null}
                            <button
                              type="button"
                              onClick={() => handleOpenSession(s.id)}
                              className="inline-flex items-center min-h-[38px] px-3.5 rounded-lg bg-[#111111] text-xs font-semibold text-[#FFFFFF] hover:bg-[#2A2A27] transition"
                            >
                              {s.status === 'approved' ? 'View' : 'Continue'}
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
        )}

        <V2PdfPreviewModal
          open={Boolean(pdfPreview)}
          pdfUrl={pdfPreview?.url || null}
          filename={pdfPreview?.filename || 'stock-count-report.pdf'}
          onClose={closePdfPreview}
          onDownload={handleConfirmPdfDownload}
        />

        {showGuide ? <QuickGuideModal onClose={() => setShowGuide(false)} /> : null}

        {deleteTarget ? (
          <DeleteConfirmModal
            label={deleteTarget.label}
            deleting={deleting}
            onCancel={() => setDeleteTarget(null)}
            onConfirm={handleConfirmDeleteSession}
          />
        ) : null}
      </div>
    );
  }

  // --- VIEW 2: STEP-BY-STEP COUNT FLOW ---
  return (
    <div className="space-y-5">
      {/* Top Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={() => {
              setNotice(null);
              setViewMode('list');
              syncUrlState('list', null);
            }}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition"
            aria-label="Back to stock count list"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl sm:text-2xl font-extrabold text-[#111111]">
                {activeSessionId ? `Count #${activeSessionId}` : 'New Stock Count'}
              </h1>
              <StatusPill status={sessionStatus} />
            </div>
            <p className="text-xs text-[#55554F]">
              {formatAuditDateDisplay(auditDate)}
              {location ? ` · ${location}` : ''}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setShowGuide(true)}
            className="inline-flex items-center justify-center min-h-[44px] min-w-[44px] px-3 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-[#111111] hover:border-[#111111] transition"
            aria-label="Open quick guide"
          >
            <HelpCircle className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={handleDownloadActivePdf}
            disabled={exportingPdfId === 'active' || loadingCount || items.length === 0}
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-50"
          >
            {exportingPdfId === 'active' ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Download className="w-4 h-4" />
            )}
            <span>PDF</span>
          </button>
          {!isLocked ? (
            <button
              type="button"
              onClick={() => saveSession('draft')}
              disabled={saving || loadingCount}
              className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:bg-[#F7F7F5] transition disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
              <span>Save Draft</span>
            </button>
          ) : null}
        </div>
      </div>

      {/* 3-Step Indicator */}
      <nav aria-label="Count steps" className="grid grid-cols-3 gap-2">
        {(
          [
            { key: 'setup', label: '1. Setup' },
            { key: 'items', label: '2. Count' },
            { key: 'review', label: '3. Sign' },
          ] as { key: CountStep; label: string }[]
        ).map((s) => {
          const active = step === s.key;
          return (
            <button
              key={s.key}
              type="button"
              onClick={() => setStep(s.key)}
              className={`min-h-[44px] rounded-xl border text-xs sm:text-sm font-bold transition ${
                active
                  ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
                  : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
              }`}
            >
              {s.label}
            </button>
          );
        })}
      </nav>

      {/* Locked Banner */}
      {isLocked ? (
        <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 flex items-center gap-3 text-sm">
          <Lock className="w-4 h-4 text-[#111111] shrink-0" />
          <p className="text-[#111111] font-medium">
            This count is Verified &amp; Approved and cannot be changed. You can still download the PDF report.
          </p>
        </div>
      ) : null}

      {/* Feedback Banner */}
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
          <button
            type="button"
            onClick={() => setNotice(null)}
            aria-label="Dismiss message"
            className="opacity-80 hover:opacity-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      ) : null}

      {loadingCount ? (
        <div className="v2-card p-10 text-center space-y-2">
          <Loader2 className="w-6 h-6 mx-auto animate-spin text-[#111111]" />
          <p className="text-sm font-semibold text-[#111111]">Loading stock numbers...</p>
        </div>
      ) : null}

      {/* STEP 1: SETUP */}
      {!loadingCount && step === 'setup' ? (
        <section className="v2-card p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-[#111111]">Count Details</h2>
              <p className="text-xs text-[#55554F]">
                Confirm the date and place before counting items.
              </p>
            </div>
            {!isLocked ? (
              <button
                type="button"
                onClick={() => loadAndApplyDefaults({ showFeedback: true })}
                disabled={loadingDefaults}
                className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] text-xs font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-60 self-start sm:self-auto"
              >
                {loadingDefaults ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>Reload Defaults</span>
              </button>
            ) : null}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Count Date
              </span>
              <input
                type="date"
                value={auditDate}
                disabled={isLocked || Boolean(activeSessionId)}
                onChange={(e) => {
                  const next = e.target.value;
                  setAuditDate(next);
                  setCheckedByDate(next);
                  if (!activeSessionId && next) {
                    loadSnapshotForDate(next);
                  }
                }}
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Location
              </span>
              <input
                type="text"
                value={location}
                disabled={isLocked}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Main Warehouse"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Counted By (Your Name)
              </span>
              <input
                type="text"
                value={auditorName}
                disabled={isLocked}
                onChange={(e) => {
                  setAuditorName(e.target.value);
                  if (!checkedByName) setCheckedByName(e.target.value);
                }}
                placeholder="Enter your name"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
              />
            </label>

            <label className="block space-y-1.5">
              <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                Reference / Copy No. (Optional)
              </span>
              <input
                type="text"
                value={copyNo}
                disabled={isLocked}
                onChange={(e) => setCopyNo(e.target.value)}
                placeholder="Optional reference"
                className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
              />
            </label>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setStep('items')}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition w-full sm:w-auto"
            >
              <span>Start Counting Items ({items.length})</span>
              <ArrowRight className="w-4 h-4 text-[#FCC522]" />
            </button>
          </div>
        </section>
      ) : null}

      {/* STEP 2: COUNT ITEMS */}
      {!loadingCount && step === 'items' ? (
        <section className="space-y-4">
          {/* Progress Strip */}
          <div className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-[#111111] v2-num">
                {stats.counted} of {stats.total} counted
              </span>
              {stats.major > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#111111] px-2.5 py-0.5 text-[11px] font-bold text-[#FCC522] v2-num">
                  {stats.major} major diff
                </span>
              ) : null}
              {stats.missingReasonCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[#FCC522] px-2.5 py-0.5 text-[11px] font-bold text-[#111111] v2-num">
                  {stats.missingReasonCount} need reason
                </span>
              ) : null}
            </div>
            {!isLocked && stats.uncounted > 0 ? (
              <button
                type="button"
                onClick={handleMarkAllReviewed}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-xl border border-[#111111] bg-[#FFFFFF] text-xs font-bold text-[#111111] hover:bg-[#FCC522] transition whitespace-nowrap"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Mark All Reviewed ({stats.uncounted})</span>
              </button>
            ) : null}
          </div>

          {/* Search & Filters */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#55554F]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search item name or SKU..."
                className="w-full min-h-[48px] pl-10 pr-10 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] placeholder:text-[#55554F]/75 focus:border-[#111111] focus:outline-none"
              />
              {searchQuery ? (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#55554F] hover:bg-[#F7F7F5]"
                  aria-label="Clear search"
                >
                  <X className="w-4 h-4" />
                </button>
              ) : null}
            </div>

            <div className="flex items-center gap-2 overflow-x-auto v2-no-scrollbar pb-1">
              {(
                [
                  { key: 'all', label: 'All', count: stats.total },
                  { key: 'uncounted', label: 'Left', count: stats.uncounted },
                  { key: 'major', label: 'Major', count: stats.major },
                  { key: 'minor', label: 'Minor', count: stats.minor },
                  { key: 'match', label: 'Match', count: stats.match },
                ] as { key: ItemFilter; label: string; count: number }[]
              ).map((chip) => {
                const active = itemFilter === chip.key;
                return (
                  <button
                    key={chip.key}
                    type="button"
                    onClick={() => setItemFilter(chip.key)}
                    className={`inline-flex items-center gap-1.5 min-h-[40px] px-3.5 rounded-full text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border transition ${
                      active
                        ? 'bg-[#111111] border-[#111111] text-[#FFFFFF]'
                        : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111] hover:border-[#111111]'
                    }`}
                  >
                    <span>{chip.label}</span>
                    <span
                      className={`v2-num rounded-full px-1.5 py-0.5 text-[11px] font-bold ${
                        active ? 'bg-[#FCC522] text-[#111111]' : 'bg-[#F7F7F5] text-[#111111]'
                      }`}
                    >
                      {chip.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Item Cards */}
          {filteredItems.length === 0 ? (
            <div className="v2-card p-8 text-center space-y-2">
              <p className="text-sm font-bold text-[#111111]">No items match this filter</p>
              <button
                type="button"
                onClick={() => {
                  setSearchQuery('');
                  setItemFilter('all');
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#111111] text-[#FFFFFF] text-xs font-semibold"
              >
                Show All Items
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredItems.map((item) => {
                const variance = getVarianceForItem(item);
                const reasonText = getReasonText(item);
                const currentPreset = item.reasonPreset || 'missing';
                const missingReason = Boolean(variance?.needsReason && !reasonText);

                return (
                  <article
                    key={item.sku}
                    className={`rounded-2xl border p-4 space-y-3 bg-[#FFFFFF] ${
                      missingReason ? 'border-[#111111] ring-1 ring-[#FCC522]' : 'border-[#E5E5E0]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <p className="text-[11px] font-mono font-medium uppercase text-[#55554F]">
                          {item.sku}
                        </p>
                        <h3 className="mt-0.5 text-[15px] font-bold text-[#111111] leading-snug">
                          {item.skuName}
                        </h3>
                        <p className="mt-0.5 text-xs text-[#55554F]">
                          System says:{' '}
                          <strong className="v2-num text-[#111111]">
                            {formatQty(item.systemQuantity)}
                          </strong>
                        </p>
                      </div>
                      <VarianceBadge variance={variance} />
                    </div>

                    {/* Optional Unit Input Selector for Strip-Convertible SKUs */}
                    {getStripsPerSku(item.sku) ? (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E5E0]">
                        <span className="text-[11px] font-semibold text-[#55554F]">
                          Count unit ({getStripsPerSku(item.sku)} strips = 1 SKU)
                        </span>
                        <div className="inline-flex rounded-lg border border-[#E5E5E0] bg-[#F7F7F5] p-0.5">
                          {(['sku', 'strips'] as ManualInputUnit[]).map((unitOpt) => {
                            const activeUnit =
                              (item.manualInputUnit === 'strips' ? 'strips' : 'sku') === unitOpt;
                            return (
                              <button
                                key={unitOpt}
                                type="button"
                                disabled={isLocked}
                                onClick={() =>
                                  updateItemCount(
                                    item.sku,
                                    item.manualRawCount ?? item.manualQuantity,
                                    unitOpt
                                  )
                                }
                                className={`min-h-[30px] px-2.5 rounded-md text-[11px] font-bold uppercase transition ${
                                  activeUnit
                                    ? 'bg-[#111111] text-[#FCC522]'
                                    : 'text-[#111111]'
                                }`}
                              >
                                {unitOpt === 'sku' ? 'SKU Units' : 'Strips'}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Thumb-Friendly Counter */}
                    <div className="flex items-center gap-2 pt-2 border-t border-[#E5E5E0]">
                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => stepItemCount(item.sku, -1)}
                        aria-label={`Decrease count for ${item.skuName}`}
                        className="inline-flex items-center justify-center min-h-[48px] min-w-[48px] rounded-xl border border-[#111111] bg-[#FFFFFF] text-[#111111] active:bg-[#F7F7F5] transition disabled:opacity-40"
                      >
                        <Minus className="w-5 h-5" />
                      </button>

                      <input
                        type="number"
                        inputMode="decimal"
                        step={item.manualInputUnit !== 'strips' && getStripsPerSku(item.sku) ? '0.5' : '1'}
                        min={0}
                        disabled={isLocked}
                        value={
                          item.manualRawCount !== null && item.manualRawCount !== undefined
                            ? String(item.manualRawCount)
                            : item.manualQuantity === null
                            ? ''
                            : String(item.manualQuantity)
                        }
                        onChange={(e) => {
                          const raw = e.target.value;
                          if (raw === '') updateItemCount(item.sku, null);
                          else updateItemCount(item.sku, Number(raw));
                        }}
                        placeholder={
                          item.manualInputUnit === 'strips' ? 'Enter strips' : 'Enter count'
                        }
                        aria-label={`Physical count for ${item.skuName}`}
                        className="flex-1 min-w-0 min-h-[48px] px-3 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] text-center text-lg font-extrabold text-[#111111] v2-num focus:border-[#111111] focus:bg-[#FFFFFF] focus:outline-none disabled:opacity-60"
                      />

                      <button
                        type="button"
                        disabled={isLocked}
                        onClick={() => stepItemCount(item.sku, 1)}
                        aria-label={`Increase count for ${item.skuName}`}
                        className="inline-flex items-center justify-center min-h-[48px] min-w-[48px] rounded-xl bg-[#111111] text-[#FCC522] active:bg-[#2A2A27] transition disabled:opacity-40"
                      >
                        <Plus className="w-5 h-5" />
                      </button>
                    </div>
                    {item.manualInputUnit === 'strips' &&
                    getStripsPerSku(item.sku) &&
                    item.manualQuantity !== null ? (
                      <p className="text-[11px] font-semibold text-[#8A6500] v2-num text-center">
                        = {formatQty(item.manualQuantity)} SKU unit(s) (
                        {formatQty(item.manualRawCount)} strips ÷ {getStripsPerSku(item.sku)})
                      </p>
                    ) : null}

                    {/* Quick match button when uncounted */}
                    {!isLocked && item.manualQuantity === null ? (
                      <button
                        type="button"
                        onClick={() => updateItemCount(item.sku, Math.max(0, item.systemQuantity))}
                        className="w-full min-h-[40px] rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-xs font-semibold text-[#111111] hover:border-[#111111] transition"
                      >
                        Matches system ({formatQty(item.systemQuantity)})
                      </button>
                    ) : null}

                    {/* Required Reason Input for Major Variance */}
                    {variance?.needsReason ? (
                      <div className="rounded-xl border border-[#FCC522] bg-[#FFF8DF] p-3 space-y-2.5">
                        <p className="text-xs font-bold text-[#111111]">
                          Why is this count different? (Required)
                        </p>
                        <div className="flex flex-wrap gap-1.5">
                          {(
                            [
                              { key: 'missing', label: 'Missing' },
                              { key: 'damaged', label: 'Damaged' },
                              { key: 'recounted', label: 'Recounted' },
                            ] as { key: 'missing' | 'damaged' | 'recounted'; label: string }[]
                          ).map((preset) => (
                            <button
                              key={preset.key}
                              type="button"
                              disabled={isLocked}
                              onClick={() =>
                                updateItemReason(
                                  item.sku,
                                  preset.key,
                                  reasonText || preset.label
                                )
                              }
                              className={`min-h-[34px] px-3 rounded-full text-xs font-bold border transition ${
                                currentPreset === preset.key
                                  ? 'bg-[#111111] border-[#111111] text-[#FCC522]'
                                  : 'bg-[#FFFFFF] border-[#E5E5E0] text-[#111111]'
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={reasonText}
                          onChange={(e) =>
                            updateItemReason(item.sku, currentPreset, e.target.value)
                          }
                          placeholder="Add a short reason..."
                          className="w-full min-h-[42px] px-3 rounded-lg border border-[#111111]/25 bg-[#FFFFFF] text-sm text-[#111111] focus:border-[#111111] focus:outline-none disabled:opacity-60"
                        />
                      </div>
                    ) : null}
                  </article>
                );
              })}
            </div>
          )}

          {/* Continue Footer */}
          <div className="pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => setStep('review')}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl bg-[#111111] text-[#FFFFFF] text-sm font-semibold hover:bg-[#2A2A27] transition w-full sm:w-auto"
            >
              <span>Continue to Sign &amp; Submit</span>
              <ArrowRight className="w-4 h-4 text-[#FCC522]" />
            </button>
          </div>
        </section>
      ) : null}

      {/* STEP 3: REVIEW, SIGN & SUBMIT */}
      {!loadingCount && step === 'review' ? (
        <section className="space-y-4">
          {/* Summary Grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="rounded-2xl border border-[#111111] bg-[#111111] p-4 text-[#FFFFFF]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#FFFFFF]/75">
                Counted
              </p>
              <p className="v2-num mt-1 text-2xl font-extrabold">
                {stats.counted}/{stats.total}
              </p>
            </div>
            <div className="rounded-2xl border border-[#E5E5E0] bg-[#FFFFFF] p-4 text-[#111111]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                Match
              </p>
              <p className="v2-num mt-1 text-2xl font-extrabold">{stats.match}</p>
            </div>
            <div className="rounded-2xl border border-[#FCC522] bg-[#FCC522] p-4 text-[#111111]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#111111]/80">
                Minor Diff
              </p>
              <p className="v2-num mt-1 text-2xl font-extrabold">{stats.minor}</p>
            </div>
            <div className="rounded-2xl border border-[#111111] bg-[#F7F7F5] p-4 text-[#111111]">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-[#55554F]">
                Major Diff
              </p>
              <p className="v2-num mt-1 text-2xl font-extrabold">{stats.major}</p>
            </div>
          </div>

          {stats.missingReasonCount > 0 && !isLocked ? (
            <div className="rounded-2xl border border-[#111111] bg-[#FFF8DF] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm">
                <AlertTriangle className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-[#111111]">
                    {stats.missingReasonCount} major difference
                    {stats.missingReasonCount === 1 ? ' needs' : 's need'} a reason
                  </p>
                  <p className="text-[#55554F]">
                    Add a short note for each major difference before submitting.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setItemFilter('major');
                  setStep('items');
                }}
                className="min-h-[42px] px-4 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-semibold whitespace-nowrap self-start sm:self-auto"
              >
                Review Items
              </button>
            </div>
          ) : null}

          {/* Sign-off Card */}
          <div className="v2-card p-5 space-y-4">
            <div>
              <h2 className="text-lg font-bold text-[#111111]">Checked By Sign-Off</h2>
              <p className="text-xs text-[#55554F]">
                Sign below to confirm your physical count.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Name
                </span>
                <input
                  type="text"
                  disabled={isLocked}
                  value={checkedByName}
                  onChange={(e) => setCheckedByName(e.target.value)}
                  placeholder="Staff name"
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Date
                </span>
                <input
                  type="date"
                  disabled={isLocked}
                  value={checkedByDate}
                  onChange={(e) => setCheckedByDate(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
                />
              </label>
            </div>

            <div className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3">
              <V2SignaturePad
                label="Checked by"
                value={checkedBySignature}
                onChange={setCheckedBySignature}
                disabled={isLocked}
                disabledHint="Approved & locked"
              />
            </div>
          </div>

          {/* AI Analysis Card */}
          <div className="v2-card p-5 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-[#111111] flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-[#8A6500]" />
                  <span>Smart Difference Check (AI)</span>
                </h2>
                <p className="text-xs text-[#55554F]">
                  Scan recent orders and stock logs to explain why numbers do not match.
                </p>
              </div>
              {!isLocked ? (
                <button
                  type="button"
                  onClick={handleRunAiAnalysis}
                  disabled={analyzingAi || items.length === 0}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl bg-[#FCC522] text-[#111111] text-xs sm:text-sm font-bold hover:bg-[#E6B219] transition disabled:opacity-60 self-start sm:self-auto whitespace-nowrap"
                >
                  {analyzingAi ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Sparkles className="w-4 h-4" />
                  )}
                  <span>{aiAnalysis ? 'Re-run Check' : 'Run Check'}</span>
                </button>
              ) : null}
            </div>

            {!aiAnalysis ? (
              <div className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-4 text-xs sm:text-sm text-[#55554F]">
                No check has been run yet. Tap <strong className="text-[#111111]">Run Check</strong> to spot duplicate orders, failed updates, or stuck orders that may explain differences.
              </div>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5 text-sm text-[#111111]">
                  <p className="font-semibold">{aiAnalysis.ai.summary}</p>
                  <p className="mt-1 text-xs text-[#55554F]">
                    Checked {aiAnalysis.checkedSkus.length} item(s) · {aiAnalysis.findings.length}{' '}
                    finding(s) · Window {aiAnalysis.windowFrom} to {aiAnalysis.windowTo}
                  </p>
                </div>

                {aiAnalysis.ai.possibleCauses.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      Possible Causes
                    </p>
                    <ul className="list-disc pl-5 text-xs sm:text-sm text-[#111111] space-y-1">
                      {aiAnalysis.ai.possibleCauses.map((cause, idx) => (
                        <li key={idx}>{cause}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {aiAnalysis.ai.recommendedChecks.length > 0 ? (
                  <div className="space-y-1">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      Suggested Next Steps
                    </p>
                    <ul className="list-disc pl-5 text-xs sm:text-sm text-[#111111] space-y-1">
                      {aiAnalysis.ai.recommendedChecks.map((chk, idx) => (
                        <li key={idx}>{chk}</li>
                      ))}
                    </ul>
                  </div>
                ) : null}

                {aiAnalysis.findings.length > 0 ? (
                  <div className="space-y-2 pt-1">
                    <p className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                      Detailed Findings ({aiAnalysis.findings.length})
                    </p>
                    <div className="space-y-2">
                      {aiAnalysis.findings.slice(0, 8).map((f) => (
                        <div
                          key={f.id}
                          className="rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] p-3 flex items-start justify-between gap-3"
                        >
                          <div className="min-w-0">
                            <p className="text-xs font-bold text-[#111111]">
                              {f.sku} · {f.title}
                            </p>
                            <p className="text-xs text-[#55554F] mt-0.5">{f.description}</p>
                          </div>
                          <span
                            className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              f.severity === 'high'
                                ? 'bg-[#111111] text-[#FCC522]'
                                : f.severity === 'medium'
                                ? 'bg-[#FCC522] text-[#111111]'
                                : 'border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111]'
                            }`}
                          >
                            {f.severity}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>

          {/* Verified & Approved By Sign-Off */}
          <div className="v2-card p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-lg font-bold text-[#111111] flex items-center gap-2">
                  <ShieldCheck className="w-4 h-4 text-[#111111]" />
                  <span>Verified &amp; Approved By</span>
                </h2>
                <p className="text-xs text-[#55554F]">
                  {canApprove
                    ? 'Sign below and tap Approve Count to lock this record permanently.'
                    : 'Only an Admin or authorised verifier can sign and approve this count.'}
                </p>
              </div>
              {!canApprove && !isLocked ? (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E5E0] bg-[#F7F7F5] px-2.5 py-1 text-[11px] font-semibold text-[#55554F]">
                  <Lock className="w-3 h-3" />
                  Admin Only
                </span>
              ) : null}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Approver Name
                </span>
                <input
                  type="text"
                  disabled={isLocked || !canApprove}
                  value={verifiedByName}
                  onChange={(e) => setVerifiedByName(e.target.value)}
                  placeholder={canApprove ? 'Manager / verifier name' : 'Waiting for approval'}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
                />
              </label>
              <label className="block space-y-1.5">
                <span className="text-xs font-bold uppercase tracking-wide text-[#55554F]">
                  Approval Date
                </span>
                <input
                  type="date"
                  disabled={isLocked || !canApprove}
                  value={verifiedByDate}
                  onChange={(e) => setVerifiedByDate(e.target.value)}
                  className="w-full min-h-[48px] px-3.5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm text-[#111111] disabled:bg-[#F7F7F5]"
                />
              </label>
            </div>

            <div className="rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] p-3">
              <V2SignaturePad
                label="Verified & approved by"
                value={verifiedBySignature}
                onChange={setVerifiedBySignature}
                disabled={isLocked || !canApprove}
                disabledHint={isLocked ? 'Approved & locked' : 'Admin / verifier only'}
              />
            </div>
          </div>

          {/* Approve Confirmation Prompt */}
          {confirmApproveOpen && !isLocked && canApprove ? (
            <div className="rounded-2xl border border-[#111111] bg-[#FFF8DF] p-4 space-y-3">
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-[#111111] shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-bold text-[#111111]">Lock and approve this stock count?</p>
                  <p className="text-[#55554F] mt-0.5">
                    Once approved, nobody can edit or delete this record. You can still download the PDF report anytime.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmApproveOpen(false)}
                  className="min-h-[42px] px-4 rounded-xl border border-[#111111] bg-[#FFFFFF] text-xs font-semibold text-[#111111]"
                >
                  Go Back
                </button>
                <button
                  type="button"
                  onClick={() => saveSession('approved')}
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-xs font-bold disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
                  <span>Yes, Approve &amp; Lock</span>
                </button>
              </div>
            </div>
          ) : null}

          {/* Actions */}
          <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-end gap-2.5">
            {activeSessionId && canDeleteSession({ status: sessionStatus, createdBy: currentUserId }) ? (
              <button
                type="button"
                onClick={() =>
                  setDeleteTarget({
                    id: activeSessionId,
                    label: `Count #${activeSessionId} (${formatAuditDateDisplay(auditDate)})`,
                  })
                }
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] text-sm font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
              >
                <Trash2 className="w-4 h-4" />
                <span>Delete Draft</span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={handleCopyActiveWhatsApp}
              disabled={items.length === 0}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
            >
              {copiedId === 'active' ? (
                <CheckCircle2 className="w-4 h-4 text-[#8A6500]" />
              ) : (
                <Copy className="w-4 h-4" />
              )}
              <span>{copiedId === 'active' ? 'Copied Summary!' : 'Copy WhatsApp Summary'}</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadActivePdf}
              disabled={exportingPdfId === 'active'}
              className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] transition disabled:opacity-60"
            >
              {exportingPdfId === 'active' ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Eye className="w-4 h-4" />
              )}
              <span>Preview PDF</span>
            </button>

            {!isLocked ? (
              <>
                <button
                  type="button"
                  onClick={() => saveSession('draft')}
                  disabled={saving}
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-5 rounded-xl border border-[#111111] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:bg-[#F7F7F5] transition disabled:opacity-60"
                >
                  <Save className="w-4 h-4" />
                  <span>Save Draft</span>
                </button>
                <button
                  type="button"
                  onClick={() => saveSession('submitted')}
                  disabled={saving || stats.missingReasonCount > 0}
                  className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold hover:bg-[#2A2A27] transition disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Send className="w-4 h-4" />
                  )}
                  <span>Submit Count</span>
                </button>
                {canApprove ? (
                  <button
                    type="button"
                    onClick={() => setConfirmApproveOpen(true)}
                    disabled={saving || stats.missingReasonCount > 0}
                    className="inline-flex items-center justify-center gap-2 min-h-[48px] px-6 rounded-xl bg-[#FCC522] text-[#111111] text-sm font-bold hover:bg-[#E6B219] transition disabled:opacity-50"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>Approve Count</span>
                  </button>
                ) : null}
              </>
            ) : null}
          </div>
        </section>
      ) : null}

      <V2PdfPreviewModal
        open={Boolean(pdfPreview)}
        pdfUrl={pdfPreview?.url || null}
        filename={pdfPreview?.filename || 'stock-count-report.pdf'}
        onClose={closePdfPreview}
        onDownload={handleConfirmPdfDownload}
      />

      {showGuide ? <QuickGuideModal onClose={() => setShowGuide(false)} /> : null}

      {deleteTarget ? (
        <DeleteConfirmModal
          label={deleteTarget.label}
          deleting={deleting}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={handleConfirmDeleteSession}
        />
      ) : null}
    </div>
  );
}

function DeleteConfirmModal({
  label,
  deleting,
  onCancel,
  onConfirm,
}: {
  label: string;
  deleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111111]/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Delete stock count confirmation"
      onClick={deleting ? undefined : onCancel}
    >
      <div
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl border border-[#111111] bg-[#FFFFFF] p-5 sm:p-6 space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <span className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#111111] text-[#FCC522]">
            <Trash2 className="w-5 h-5" />
          </span>
          <div>
            <h2 className="text-lg font-extrabold text-[#111111]">Delete this stock count?</h2>
            <p className="mt-1 text-sm text-[#55554F]">
              <strong className="text-[#111111]">{label}</strong> will be removed permanently. Approved counts can never be deleted.
            </p>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={deleting}
            onClick={onCancel}
            className="min-h-[44px] px-4 rounded-xl border border-[#E5E5E0] bg-[#FFFFFF] text-sm font-semibold text-[#111111] hover:border-[#111111] disabled:opacity-50"
          >
            Go Back
          </button>
          <button
            type="button"
            disabled={deleting}
            onClick={onConfirm}
            className="inline-flex items-center gap-2 min-h-[44px] px-5 rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold hover:bg-[#2A2A27] disabled:opacity-60"
          >
            {deleting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
            <span>Yes, Delete</span>
          </button>
        </div>
      </div>
    </div>
  );
}

function QuickGuideModal({ onClose }: { onClose: () => void }) {
  const steps = [
    {
      title: '1. Setup & Saved Defaults',
      body: 'Starting a new count loads your saved location, name, and signature automatically. Tap Reload Defaults anytime to fill them in again.',
    },
    {
      title: '2. Count Each Item',
      body: 'Use the large − and + buttons, type a number, or tap Matches system when the shelf count matches the app.',
    },
    {
      title: '3. Difference Badges',
      body: 'Match (0) means exact. Minor means a small gap. Major means a big gap — pick a short reason (Missing, Damaged, or Recounted) before submitting.',
    },
    {
      title: '4. Smart Check & Signatures',
      body: 'On step 3, tap Run Check to scan orders for possible causes of any gap. Staff sign Checked By; Admins/verifiers can sign Verified & Approved By and tap Approve Count to lock the record.',
    },
    {
      title: '5. Preview & Download PDF',
      body: 'Tap Preview PDF to check your signed report on screen before saving or sharing it.',
    },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#111111]/60 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Stock Count Quick Guide"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl border border-[#E5E5E0] bg-[#FFFFFF] p-5 sm:p-6 space-y-4 max-h-[85dvh] overflow-y-auto"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-[11px] font-bold uppercase tracking-[0.14em] text-[#8A6500]">
              Quick Guide
            </p>
            <h2 className="text-xl font-extrabold text-[#111111]">
              How Stock Count Works
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick guide"
            className="inline-flex h-10 w-10 items-center justify-center rounded-xl border border-[#E5E5E0] bg-[#F7F7F5] text-[#111111]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2.5">
          {steps.map((s) => (
            <div
              key={s.title}
              className="rounded-2xl border border-[#E5E5E0] bg-[#F7F7F5] p-3.5"
            >
              <p className="text-sm font-bold text-[#111111]">{s.title}</p>
              <p className="mt-1 text-xs sm:text-sm text-[#55554F]">{s.body}</p>
            </div>
          ))}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full min-h-[46px] rounded-xl bg-[#111111] text-[#FCC522] text-sm font-bold hover:bg-[#2A2A27] transition"
        >
          Got It
        </button>
      </div>
    </div>
  );
}

export default V2StockCount;
