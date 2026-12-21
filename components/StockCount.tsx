'use client';

import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  ClipboardCheck,
  Calendar,
  RefreshCw,
  Search,
  Trash2,
  RotateCcw,
  Sparkles,
  Download,
  Share2,
  Save,
  Send,
  ShieldCheck,
  History,
  FilePlus2,
  AlertTriangle,
  CheckCircle2,
  Lock,
  BookmarkCheck,
  Info,
  Loader2,
  X,
  Eye,
  HelpCircle,
  Bell,
  ArrowRight,
  Check,
} from 'lucide-react';
import SignaturePad from '@/components/SignaturePad';
import StockCountGuide, { getStockCountGuideStorageKey } from '@/components/StockCountGuide';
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
  STOCK_COUNT_FORM_META,
  buildWhatsAppSummaryMessage,
  computeStockCountSummary,
  formatAuditDateDisplay,
  formatQty,
  getPdfFilename,
  getStripsPerSku,
  getTodayDateGMT8,
  normalizeManualCount,
  roundQty,
} from '@/lib/utils/stockCount';
import { fetchWithRole } from '@/lib/utils/fetchWithRole';
import { generateStockCountPdf } from '@/lib/pdf/stockCountPdf';
import { AccessTabKey } from '@/lib/auth/permissions';
import { readUrlParam, updateUrlParams } from '@/lib/utils/urlState';

interface StockCountProps {
  currentUserId?: number | null;
  currentUserName?: string | null;
  effectiveRole?: string;
  allowedTabs?: AccessTabKey[];
  canVerifyStockCount?: boolean;
}

type ViewMode = 'form' | 'history';
type FilterMode = 'all' | 'pending' | 'mismatch' | 'tally' | 'updated';

interface LiveStockChange {
  sku: string;
  skuName: string;
  previousQty: number;
  newQty: number;
  updatedAt: string;
  isNewSku?: boolean;
}

function formatTimeNowGMT8(): string {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kuala_Lumpur',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    }).format(new Date());
  } catch {
    return new Date().toTimeString().slice(0, 8);
  }
}

function statusBadge(status: StockCountStatus) {
  if (status === 'approved') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800 border border-emerald-200">
        <ShieldCheck className="w-3.5 h-3.5" />
        Verified &amp; Approved
      </span>
    );
  }
  if (status === 'submitted') {
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-blue-100 text-blue-800 border border-blue-200">
        <CheckCircle2 className="w-3.5 h-3.5" />
        Submitted
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-100 text-amber-800 border border-amber-200">
      <ClipboardCheck className="w-3.5 h-3.5" />
      Draft
    </span>
  );
}

export default function StockCount({
  currentUserId = null,
  currentUserName,
  effectiveRole = 'user',
  allowedTabs,
  canVerifyStockCount,
}: StockCountProps) {
  const canApprove =
    typeof canVerifyStockCount === 'boolean'
      ? canVerifyStockCount
      : effectiveRole === 'admin' || effectiveRole === 'dev';
  const canViewForm = Array.isArray(allowedTabs)
    ? allowedTabs.includes('stock-count:form')
    : true;
  const canViewHistory = Array.isArray(allowedTabs)
    ? allowedTabs.includes('stock-count:history')
    : true;
  const today = useMemo(() => getTodayDateGMT8(), []);

  // View & History (restore from URL params on refresh)
  const [viewMode, setViewModeState] = useState<ViewMode>(() => {
    const fromUrl = readUrlParam('scView');
    if (fromUrl === 'history' && canViewHistory) return 'history';
    if (fromUrl === 'form' && canViewForm) return 'form';
    return canViewForm ? 'form' : 'history';
  });

  const setViewMode = useCallback((mode: ViewMode) => {
    setViewModeState(mode);
    updateUrlParams(
      {
        scView: mode,
        scSession: mode === 'history' ? null : undefined,
      },
      'replace'
    );
  }, []);

  useEffect(() => {
    if (viewMode === 'form' && !canViewForm && canViewHistory) {
      setViewModeState('history');
      updateUrlParams({ scView: 'history', scSession: null }, 'replace');
    } else if (viewMode === 'history' && !canViewHistory && canViewForm) {
      setViewModeState('form');
      updateUrlParams({ scView: 'form' }, 'replace');
    } else {
      updateUrlParams({ scView: viewMode }, 'replace');
    }
  }, [viewMode, canViewForm, canViewHistory]);
  const [historyList, setHistoryList] = useState<StockCountSession[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);

  // Active Session State
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [sessionAuditDate, setSessionAuditDate] = useState<string | null>(null);
  const [sessionStatus, setSessionStatus] = useState<StockCountStatus>('draft');
  const [auditDate, setAuditDate] = useState<string>(today);
  const [auditorName, setAuditorName] = useState<string>(currentUserName || '');
  const [location, setLocation] = useState<string>('');
  const [copyNo, setCopyNo] = useState<string>('');
  const [includeHidden, setIncludeHidden] = useState<boolean>(false);

  // Items
  const [items, setItems] = useState<StockCountItem[]>([]);
  const [removedItems, setRemovedItems] = useState<StockCountItem[]>([]);
  const [showRemovedPanel, setShowRemovedPanel] = useState(false);
  const [loadingSnapshot, setLoadingSnapshot] = useState(false);

  // Live stock change detection (while counting unapproved audits)
  const [liveStockChanges, setLiveStockChanges] = useState<Record<string, LiveStockChange>>({});
  const [liveLastCheckedAt, setLiveLastCheckedAt] = useState<string | null>(null);
  const [isLiveChecking, setIsLiveChecking] = useState(false);
  const pollInFlightRef = useRef(false);
  const removedItemsRef = useRef<StockCountItem[]>([]);
  const itemsRef = useRef<StockCountItem[]>([]);
  const rowRefs = useRef<Record<string, HTMLElement | null>>({});
  const mobileRowRefs = useRef<Record<string, HTMLElement | null>>({});
  const mobileManualInputRefs = useRef<Record<string, HTMLInputElement | null>>({});

  useEffect(() => {
    removedItemsRef.current = removedItems;
  }, [removedItems]);

  useEffect(() => {
    itemsRef.current = items;
  }, [items]);

  // Sign-Off
  const [checkedByName, setCheckedByName] = useState<string>(currentUserName || '');
  const [checkedBySignature, setCheckedBySignature] = useState<string | null>(null);
  const [checkedByDate, setCheckedByDate] = useState<string>(today);

  const [verifiedByName, setVerifiedByName] = useState<string>('');
  const [verifiedBySignature, setVerifiedBySignature] = useState<string | null>(null);
  const [verifiedByDate, setVerifiedByDate] = useState<string>('');

  // Saved Defaults
  const [defaultsLoaded, setDefaultsLoaded] = useState(false);
  const [savingDefaultSlot, setSavingDefaultSlot] = useState<string | null>(null);

  // AI / Smart Anomaly Check
  const [aiReport, setAiReport] = useState<AnomalyReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);

  // UI Helpers
  const [searchTerm, setSearchTerm] = useState('');
  const [filterMode, setFilterMode] = useState<FilterMode>('all');
  const [saving, setSaving] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [sharingWa, setSharingWa] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error' | 'info'; message: string } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<number | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [fallbackWaUrl, setFallbackWaUrl] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(false);

  const manualInputRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const snapshotAbortRef = useRef<AbortController | null>(null);
  const guideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const guideInteractedRef = useRef(false);
  const savingRef = useRef(false);
  const savingDefaultRef = useRef(false);
  const analyzingRef = useRef(false);
  const deletingRef = useRef(false);

  // First-visit auto-open guide (once per browser per user account)
  useEffect(() => {
    guideInteractedRef.current = false;
    let alreadySeen = false;
    try {
      alreadySeen =
        window.localStorage.getItem(getStockCountGuideStorageKey(currentUserId)) === '1';
    } catch {
      alreadySeen = false;
    }
    if (alreadySeen) return;

    guideTimerRef.current = setTimeout(() => {
      if (!guideInteractedRef.current) {
        setShowGuide(true);
      }
    }, 450);

    return () => {
      if (guideTimerRef.current) {
        clearTimeout(guideTimerRef.current);
        guideTimerRef.current = null;
      }
    };
  }, [currentUserId]);

  const handleOpenGuide = useCallback(() => {
    guideInteractedRef.current = true;
    if (guideTimerRef.current) {
      clearTimeout(guideTimerRef.current);
      guideTimerRef.current = null;
    }
    setShowGuide(true);
  }, []);

  const handleCloseGuide = useCallback(
    (markSeen: boolean) => {
      guideInteractedRef.current = true;
      if (guideTimerRef.current) {
        clearTimeout(guideTimerRef.current);
        guideTimerRef.current = null;
      }
      setShowGuide(false);
      if (markSeen) {
        try {
          window.localStorage.setItem(getStockCountGuideStorageKey(currentUserId), '1');
        } catch {
          // ignore storage errors
        }
      }
    },
    [currentUserId]
  );

  const showToast = useCallback((type: 'success' | 'error' | 'info', message: string) => {
    setToast({ type, message });
    setTimeout(() => {
      setToast((prev) => (prev?.message === message ? null : prev));
    }, 5000);
  }, []);

  // Permanent lock: once Verified & Approved, nobody (including Admin/Dev) may edit or delete
  const isLockedForUser = sessionStatus === 'approved';

  // Derived stats
  const summary = useMemo(() => computeStockCountSummary(items), [items]);

  const updatedSkuKeys = useMemo(() => Object.keys(liveStockChanges), [liveStockChanges]);
  const updatedSkuCount = updatedSkuKeys.length;

  const filteredItems = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return items.filter((item) => {
      if (q) {
        const hit =
          item.sku.toLowerCase().includes(q) ||
          item.skuName.toLowerCase().includes(q) ||
          item.skuNote.toLowerCase().includes(q);
        if (!hit) return false;
      }
      if (filterMode === 'pending') return item.manualQuantity === null;
      if (filterMode === 'mismatch') {
        return item.manualQuantity !== null && item.manualQuantity !== item.systemQuantity;
      }
      if (filterMode === 'tally') {
        return item.manualQuantity !== null && item.manualQuantity === item.systemQuantity;
      }
      if (filterMode === 'updated') {
        return Boolean(liveStockChanges[item.sku]);
      }
      return true;
    });
  }, [items, searchTerm, filterMode, liveStockChanges]);

  // Keep filter sensible if user dismisses the last updated SKU badge
  useEffect(() => {
    if (filterMode === 'updated' && updatedSkuCount === 0) {
      setFilterMode('all');
    }
  }, [filterMode, updatedSkuCount]);

  const dismissLiveChange = useCallback((sku: string) => {
    setLiveStockChanges((prev) => {
      if (!prev[sku]) return prev;
      const next = { ...prev };
      delete next[sku];
      return next;
    });
  }, []);

  const dismissAllLiveChanges = useCallback(() => {
    setLiveStockChanges({});
  }, []);

  const jumpToSkuRow = useCallback((sku: string) => {
    const isMobile =
      typeof window !== 'undefined' && window.matchMedia('(max-width: 767px)').matches;
    const el = isMobile ? mobileRowRefs.current[sku] : rowRefs.current[sku];
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
    const input = isMobile ? mobileManualInputRefs.current[sku] : manualInputRefs.current[sku];
    if (input) {
      setTimeout(() => {
        input.focus({ preventScroll: true });
      }, 250);
    }
  }, []);

  // Load history
  const loadHistory = useCallback(async () => {
    setLoadingHistory(true);
    try {
      const res = await fetchWithRole('/api/stock-count/sessions?limit=60', { cache: 'no-store' });
      const data = await res.json();
      if (data.success && Array.isArray(data.sessions)) {
        setHistoryList(data.sessions);
      }
    } catch (err) {
      console.error('Failed loading stock count history:', err);
    } finally {
      setLoadingHistory(false);
    }
  }, []);

  // Load defaults & initial snapshot
  const loadDefaults = useCallback(async () => {
    try {
      const res = await fetchWithRole('/api/stock-count/defaults', { cache: 'no-store' });
      const data = await res.json();
      if (data.success && data.defaults) {
        const d = data.defaults as StockCountDefaults;
        setAuditorName((prev) => d.general.auditorName || prev || currentUserName || '');
        setLocation((prev) => d.general.location || prev || '');
        setCheckedByName((prev) => d.checkedBy.name || prev || currentUserName || '');
        setCheckedBySignature(d.checkedBy.signature || null);
        if (canApprove) {
          setVerifiedByName((prev) => d.verifiedBy.name || prev || currentUserName || '');
          setVerifiedBySignature(d.verifiedBy.signature || null);
        }
        return d;
      }
    } catch (err) {
      console.error('Failed loading defaults:', err);
    } finally {
      setDefaultsLoaded(true);
    }
    return null;
  }, [canApprove, currentUserName]);

  const fetchSnapshot = useCallback(
    async (targetDate: string, includeHiddenFlag: boolean, preserveManual = false) => {
      if (snapshotAbortRef.current) {
        snapshotAbortRef.current.abort();
      }
      const controller = new AbortController();
      snapshotAbortRef.current = controller;
      setLoadingSnapshot(true);
      try {
        const res = await fetchWithRole(
          `/api/stock-count/snapshot?date=${encodeURIComponent(targetDate)}&includeHidden=${includeHiddenFlag}`,
          { cache: 'no-store', signal: controller.signal }
        );
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (!res.ok || !data.success) {
          showToast('error', data.error || 'Failed to load stock data from the system.');
          return;
        }

        const existingMap = preserveManual
          ? new Map(items.map((it) => [it.sku, it]))
          : new Map<string, StockCountItem>();

        const mapped: StockCountItem[] = (data.items as StockCountSnapshotRow[]).map(
          (row, idx) => {
            const prev = existingMap.get(row.sku);
            const defaultUnit: ManualInputUnit = getStripsPerSku(row.sku) ? 'strips' : 'sku';
            const inputUnit: ManualInputUnit = prev?.manualInputUnit || defaultUnit;
            const rawCount = prev ? prev.manualRawCount ?? prev.manualQuantity : null;
            const normalized = normalizeManualCount({
              sku: row.sku,
              inputUnit,
              rawCount,
            });
            return {
              singleSkuId: row.singleSkuId,
              sku: row.sku,
              skuName: row.skuName,
              skuNote: row.skuNote,
              systemQuantity: row.systemQuantity,
              manualQuantity: normalized.manualQuantity,
              manualInputUnit: normalized.manualInputUnit,
              manualRawCount: normalized.manualRawCount,
              difference:
                normalized.manualQuantity === null
                  ? null
                  : roundQty(normalized.manualQuantity - row.systemQuantity),
              remarkDamage: prev ? prev.remarkDamage : '',
              remarkMissing: prev ? prev.remarkMissing : '',
              remarkRecounted: prev ? prev.remarkRecounted : '',
              sortOrder: idx,
              hasHistoryOnDate: row.hasHistoryOnDate,
            };
          }
        );

        const removedSkuSet = preserveManual
          ? new Set(removedItems.map((r) => r.sku))
          : new Set<string>();

        const activeMapped = preserveManual
          ? mapped.filter((m) => !removedSkuSet.has(m.sku))
          : mapped;

        setItems(activeMapped);
        if (!preserveManual) {
          setRemovedItems([]);
          setShowRemovedPanel(false);
          setLiveStockChanges({});
        } else {
          // Only drop removed SKUs that no longer exist in the new snapshot
          const validSkus = new Set(mapped.map((m) => m.sku));
          setRemovedItems((prev) => prev.filter((r) => validSkus.has(r.sku)));
          setLiveStockChanges({});
        }
        setAiReport(null);
        setSavedBanner(null);
        setIsDirty(true);
        showToast(
          'success',
          `Loaded ${activeMapped.length} SKUs for ${formatAuditDateDisplay(targetDate)} (end-of-day balance).`
        );
      } catch (err: any) {
        if (err?.name === 'AbortError') return;
        console.error('Snapshot fetch error:', err);
        showToast('error', 'Network error while loading stock data.');
      } finally {
        if (snapshotAbortRef.current === controller) {
          setLoadingSnapshot(false);
        }
      }
    },
    [items, removedItems, showToast]
  );

  // Initial mount
  useEffect(() => {
    let active = true;
    (async () => {
      await loadDefaults();
      if (!active) return;
      loadHistory();
      if (!canViewForm) return;

      // If user refreshed while viewing a saved Stock Count session, restore it
      const urlSessionParam = readUrlParam('scSession');
      if (urlSessionParam && /^\d+$/.test(urlSessionParam)) {
        const parsedId = Number(urlSessionParam);
        if (parsedId > 0) {
          setLoadingSnapshot(true);
          try {
            const res = await fetchWithRole(`/api/stock-count/sessions/${parsedId}`, { cache: 'no-store' });
            const data = await res.json();
            if (active && res.ok && data.success && data.session) {
              const s = data.session as StockCountSession;
              setSessionId(s.id);
              setSessionAuditDate(s.auditDate);
              setSessionStatus(s.status);
              setAuditDate(s.auditDate);
              setAuditorName(s.auditorName || '');
              setLocation(s.location || '');
              setCopyNo(s.copyNo || '');
              setItems(s.items || []);
              setRemovedItems([]);
              setShowRemovedPanel(false);
              setCheckedByName(s.checkedByName || '');
              setCheckedBySignature(s.checkedBySignature || null);
              setCheckedByDate(s.checkedByDate || today);
              setVerifiedByName(s.verifiedByName || '');
              setVerifiedBySignature(s.verifiedBySignature || null);
              setVerifiedByDate(s.verifiedByDate || '');
              setAiReport(s.aiAnalysis || null);
              setFallbackWaUrl(null);
              setIsDirty(false);
              setSavedBanner(`Loaded record #${s.id} (${formatAuditDateDisplay(s.auditDate)}).`);
              setViewMode('form');
              return;
            }
          } catch (err) {
            console.error('Failed restoring stock count session from URL:', err);
          } finally {
            if (active) setLoadingSnapshot(false);
          }
          // Clear invalid session ID from URL and fall back to today's snapshot
          updateUrlParams({ scSession: null }, 'replace');
        }
      }

      // Pull today's snapshot automatically
      setLoadingSnapshot(true);
      try {
        const res = await fetchWithRole(
          `/api/stock-count/snapshot?date=${encodeURIComponent(today)}&includeHidden=false`,
          { cache: 'no-store' }
        );
        const data = await res.json();
        if (active && data.success && Array.isArray(data.items)) {
          setItems(
            (data.items as StockCountSnapshotRow[]).map((row, idx) => ({
              singleSkuId: row.singleSkuId,
              sku: row.sku,
              skuName: row.skuName,
              skuNote: row.skuNote,
              systemQuantity: row.systemQuantity,
              manualQuantity: null,
              manualInputUnit: getStripsPerSku(row.sku) ? 'strips' : 'sku',
              manualRawCount: null,
              difference: null,
              remarkDamage: '',
              remarkMissing: '',
              remarkRecounted: '',
              sortOrder: idx,
              hasHistoryOnDate: row.hasHistoryOnDate,
            }))
          );
        }
      } catch (err) {
        console.error('Initial snapshot error:', err);
      } finally {
        if (active) setLoadingSnapshot(false);
      }
    })();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Re-fill defaults into Verified By if role switches to admin/dev
  useEffect(() => {
    if (defaultsLoaded && !sessionId && canApprove && !verifiedByName) {
      loadDefaults();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canApprove]);

  // Live stock polling: reflect system stock changes on the spot while counting
  // Preserves all manual counts & remarks, updates systemQty + diff, and badges changed SKUs.
  const checkLiveStockUpdates = useCallback(async () => {
    if (
      !canViewForm ||
      viewMode !== 'form' ||
      sessionStatus === 'approved' ||
      loadingSnapshot ||
      items.length === 0 ||
      pollInFlightRef.current
    ) {
      return;
    }

    pollInFlightRef.current = true;
    setIsLiveChecking(true);
    try {
      const includeHiddenFlag = includeHidden ? 'true' : 'false';
      const res = await fetchWithRole(
        `/api/stock-count/snapshot?date=${encodeURIComponent(auditDate)}&includeHidden=${includeHiddenFlag}&live=1`,
        { cache: 'no-store' }
      );
      if (!res.ok) return;
      const data = await res.json();
      if (!data.success || !Array.isArray(data.items)) return;

      const snapshotRows = data.items as StockCountSnapshotRow[];
      const rowMap = new Map(snapshotRows.map((r) => [r.sku, r]));
      const nowTime = formatTimeNowGMT8();
      setLiveLastCheckedAt(nowTime);

      const removedSkuSet = new Set(removedItemsRef.current.map((r) => r.sku));
      const currentItems = itemsRef.current;
      if (currentItems.length === 0) return;

      const detectedChanges: LiveStockChange[] = [];
      const existingSkus = new Set(currentItems.map((it) => it.sku));

      const updatedItems = currentItems.map((item) => {
        const fresh = rowMap.get(item.sku);
        if (!fresh || fresh.systemQuantity === item.systemQuantity) return item;

        detectedChanges.push({
          sku: item.sku,
          skuName: item.skuName,
          previousQty: item.systemQuantity,
          newQty: fresh.systemQuantity,
          updatedAt: nowTime,
        });

        return item;
      });

      const addedSnapshots: StockCountSnapshotRow[] = [];
      for (const fresh of snapshotRows) {
        if (!existingSkus.has(fresh.sku) && !removedSkuSet.has(fresh.sku)) {
          detectedChanges.push({
            sku: fresh.sku,
            skuName: fresh.skuName,
            previousQty: 0,
            newQty: fresh.systemQuantity,
            updatedAt: nowTime,
            isNewSku: true,
          });
          addedSnapshots.push(fresh);
        }
      }

      if (detectedChanges.length === 0) return;

      // Apply updates purely inside setItems so user's concurrent edits are preserved
      setItems((prevItems) => {
        const prevSkuSet = new Set(prevItems.map((it) => it.sku));
        const nextItems = prevItems.map((item) => {
          const fresh = rowMap.get(item.sku);
          if (!fresh || fresh.systemQuantity === item.systemQuantity) return item;
          const nextDiff =
            item.manualQuantity === null
              ? null
              : roundQty(item.manualQuantity - fresh.systemQuantity);
          return {
            ...item,
            systemQuantity: fresh.systemQuantity,
            difference: nextDiff,
            hasHistoryOnDate: fresh.hasHistoryOnDate,
          };
        });

        const addedItems: StockCountItem[] = [];
        for (const fresh of addedSnapshots) {
          if (!prevSkuSet.has(fresh.sku) && !removedSkuSet.has(fresh.sku)) {
            addedItems.push({
              singleSkuId: fresh.singleSkuId,
              sku: fresh.sku,
              skuName: fresh.skuName,
              skuNote: fresh.skuNote,
              systemQuantity: fresh.systemQuantity,
              manualQuantity: null,
              manualInputUnit: getStripsPerSku(fresh.sku) ? 'strips' : 'sku',
              manualRawCount: null,
              difference: null,
              remarkDamage: '',
              remarkMissing: '',
              remarkRecounted: '',
              sortOrder: nextItems.length + addedItems.length,
              hasHistoryOnDate: fresh.hasHistoryOnDate,
            });
          }
        }
        return addedItems.length > 0 ? [...nextItems, ...addedItems] : nextItems;
      });
      void updatedItems;

      if (detectedChanges.length > 0) {
        setLiveStockChanges((prev) => {
          const next = { ...prev };
          for (const ch of detectedChanges) {
            const existing = prev[ch.sku];
            next[ch.sku] = {
              sku: ch.sku,
              skuName: ch.skuName,
              // Keep the original qty user started with until acknowledged
              previousQty: existing ? existing.previousQty : ch.previousQty,
              newQty: ch.newQty,
              updatedAt: ch.updatedAt,
              isNewSku: existing?.isNewSku || ch.isNewSku,
            };
          }
          return next;
        });

        const preview = detectedChanges
          .slice(0, 3)
          .map((c) => (c.isNewSku ? `${c.sku} (New: ${c.newQty})` : `${c.sku} (${c.previousQty}→${c.newQty})`))
          .join(', ');
        const more = detectedChanges.length > 3 ? ` +${detectedChanges.length - 3} more` : '';
        showToast('info', `Stock updated live: ${preview}${more}`);
      }
    } catch {
      // Silent failure for background live polling
    } finally {
      pollInFlightRef.current = false;
      setIsLiveChecking(false);
    }
  }, [canViewForm, viewMode, sessionStatus, loadingSnapshot, items.length, includeHidden, auditDate, showToast]);

  useEffect(() => {
    if (!canViewForm || viewMode !== 'form' || sessionStatus === 'approved' || loadingSnapshot) {
      return;
    }

    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        checkLiveStockUpdates();
      }
    }, 15000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'visible') {
        checkLiveStockUpdates();
      }
    };

    window.addEventListener('focus', handleVisibilityOrFocus);
    document.addEventListener('visibilitychange', handleVisibilityOrFocus);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', handleVisibilityOrFocus);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
    };
  }, [canViewForm, viewMode, sessionStatus, loadingSnapshot, checkLiveStockUpdates]);

  const handleLoadDate = async () => {
    if (isLockedForUser) return;
    const switchingDateOnSaved = Boolean(sessionId && sessionAuditDate && sessionAuditDate !== auditDate);
    if (switchingDateOnSaved) {
      if (
        !window.confirm(
          `You are changing the date from record #${sessionId} (${formatAuditDateDisplay(sessionAuditDate)}) to ${formatAuditDateDisplay(auditDate)}.\n\nThe old record will NOT be overwritten — this will open as a New Audit (Draft) so audit history stays safe. Continue?`
        )
      ) {
        return;
      }
      setSessionId(null);
      setSessionAuditDate(null);
      setSessionStatus('draft');
      setVerifiedByName(canApprove ? verifiedByName : '');
      setVerifiedBySignature(canApprove ? verifiedBySignature : null);
      setVerifiedByDate('');
    } else if (
      items.some((i) => i.manualQuantity !== null) &&
      !window.confirm(
        `Reload stock data for ${formatAuditDateDisplay(auditDate)}?\nSystem quantities will update for the new date, while your existing manual counts will be kept for matching SKUs.`
      )
    ) {
      return;
    }
    await fetchSnapshot(auditDate, includeHidden, true);
  };

  const handleStartNew = async () => {
    if (
      isDirty &&
      !window.confirm('You have unsaved changes. Start a new Stock Count audit?')
    ) {
      return;
    }
    setSessionId(null);
    setSessionAuditDate(null);
    setSessionStatus('draft');
    setAuditDate(today);
    setAuditorName(currentUserName || '');
    setLocation('');
    setCopyNo('');
    setCheckedByName(currentUserName || '');
    setCheckedBySignature(null);
    setCheckedByDate(today);
    setVerifiedByName('');
    setVerifiedBySignature(null);
    setVerifiedByDate('');
    setAiReport(null);
    setSavedBanner(null);
    setFallbackWaUrl(null);
    setRemovedItems([]);
    setShowRemovedPanel(false);
    setLiveStockChanges({});
    setFilterMode('all');
    setSearchTerm('');
    await loadDefaults();
    await fetchSnapshot(today, false, false);
    setIncludeHidden(false);
    setIsDirty(false);
    setViewMode('form');
    updateUrlParams({ scView: 'form', scSession: null }, 'replace');
  };

  const handleOpenSession = async (id: number) => {
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        showToast('error', data.error || 'Failed to load record.');
        return;
      }
      const s = data.session as StockCountSession;
      setSessionId(s.id);
      setSessionAuditDate(s.auditDate);
      setSessionStatus(s.status);
      setAuditDate(s.auditDate);
      setAuditorName(s.auditorName || '');
      setLocation(s.location || '');
      setCopyNo(s.copyNo || '');
      setItems(s.items || []);
      setRemovedItems([]);
      setShowRemovedPanel(false);
      setLiveStockChanges({});
      setCheckedByName(s.checkedByName || '');
      setCheckedBySignature(s.checkedBySignature || null);
      setCheckedByDate(s.checkedByDate || today);
      setVerifiedByName(s.verifiedByName || '');
      setVerifiedBySignature(s.verifiedBySignature || null);
      // Do NOT stamp today's date inside an unapproved Verified & Approved By box!
      setVerifiedByDate(s.verifiedByDate || '');
      setAiReport(s.aiAnalysis || null);
      setFallbackWaUrl(null);
      setIsDirty(false);
      setSavedBanner(`Loaded record #${s.id} (${formatAuditDateDisplay(s.auditDate)}).`);
      setViewMode('form');
      updateUrlParams({ scView: 'form', scSession: String(s.id) }, 'replace');
    } catch (err) {
      console.error('Open session error:', err);
      showToast('error', 'Error loading audit record.');
    }
  };

  const updateItemField = (
    sku: string,
    field: 'manualQuantity' | 'remarkDamage' | 'remarkMissing' | 'remarkRecounted',
    rawValue: string
  ) => {
    if (isLockedForUser) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.sku !== sku) return item;
        if (field === 'manualQuantity') {
          const factor = getStripsPerSku(item.sku);
          const unit: ManualInputUnit =
            factor && item.manualInputUnit === 'strips' ? 'strips' : 'sku';

          if (rawValue.trim() === '') {
            return {
              ...item,
              manualInputUnit: unit,
              manualRawCount: null,
              manualQuantity: null,
              difference: null,
            };
          }
          const num = Number(rawValue);
          if (!Number.isFinite(num) || num < 0) return item;
          const normalized = normalizeManualCount({ sku: item.sku, inputUnit: unit, rawCount: num });
          return {
            ...item,
            manualInputUnit: normalized.manualInputUnit,
            manualRawCount: normalized.manualRawCount,
            manualQuantity: normalized.manualQuantity,
            difference:
              normalized.manualQuantity === null
                ? null
                : roundQty(normalized.manualQuantity - item.systemQuantity),
          };
        }
        return { ...item, [field]: rawValue };
      })
    );
    setIsDirty(true);
    setSavedBanner(null);
  };

  const toggleItemUnit = (sku: string, nextUnit: ManualInputUnit) => {
    if (isLockedForUser) return;
    setItems((prev) =>
      prev.map((item) => {
        if (item.sku !== sku) return item;
        const factor = getStripsPerSku(item.sku);
        if (!factor || item.manualInputUnit === nextUnit) return item;

        // Preserve equivalent quantity when switching between Strips (÷2) and SKU Unit
        let nextRaw: number | null = null;
        if (item.manualQuantity !== null && item.manualQuantity !== undefined) {
          nextRaw =
            nextUnit === 'strips'
              ? Math.round(item.manualQuantity * factor)
              : item.manualQuantity;
        }
        const normalized = normalizeManualCount({
          sku: item.sku,
          inputUnit: nextUnit,
          rawCount: nextRaw,
        });
        return {
          ...item,
          manualInputUnit: normalized.manualInputUnit,
          manualRawCount: normalized.manualRawCount,
          manualQuantity: normalized.manualQuantity,
          difference:
            normalized.manualQuantity === null
              ? null
              : roundQty(normalized.manualQuantity - item.systemQuantity),
        };
      })
    );
    setIsDirty(true);
    setSavedBanner(null);
  };

  const handleRemoveSku = (sku: string) => {
    if (isLockedForUser) return;
    const target = items.find((i) => i.sku === sku);
    if (!target) return;
    setItems((prev) => prev.filter((i) => i.sku !== sku));
    setRemovedItems((prev) => [target, ...prev]);
    setIsDirty(true);
    setSavedBanner(null);
  };

  const handleRestoreSku = (sku: string) => {
    if (isLockedForUser) return;
    const target = removedItems.find((i) => i.sku === sku);
    if (!target) return;
    setRemovedItems((prev) => prev.filter((i) => i.sku !== sku));
    setItems((prev) =>
      prev.some((x) => x.sku === target.sku)
        ? prev
        : [...prev, target].sort((a, b) => a.sortOrder - b.sortOrder)
    );
    setIsDirty(true);
  };

  const handleRestoreAll = () => {
    if (isLockedForUser) return;
    setItems((prev) => {
      const existing = new Set(prev.map((x) => x.sku));
      const toAdd = removedItems.filter((r) => !existing.has(r.sku));
      return [...prev, ...toAdd].sort((a, b) => a.sortOrder - b.sortOrder);
    });
    setRemovedItems([]);
    setShowRemovedPanel(false);
    setIsDirty(true);
  };

  const handleManualKeyDown = (e: React.KeyboardEvent<HTMLInputElement>, currentSku: string) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const idx = filteredItems.findIndex((i) => i.sku === currentSku);
      const next = filteredItems[idx + 1];
      if (next && manualInputRefs.current[next.sku]) {
        manualInputRefs.current[next.sku]?.focus();
        manualInputRefs.current[next.sku]?.select();
      }
    }
  };

  const handleSaveDefault = async (slot: 'checked_by' | 'verified_by' | 'general') => {
    if (savingDefaultRef.current) return;
    savingDefaultRef.current = true;
    setSavingDefaultSlot(slot);
    try {
      const payload =
        slot === 'checked_by'
          ? { roleSlot: slot, name: checkedByName, signature: checkedBySignature }
          : slot === 'verified_by'
          ? { roleSlot: slot, name: verifiedByName, signature: verifiedBySignature }
          : { roleSlot: slot, name: auditorName, location };

      const res = await fetchWithRole('/api/stock-count/defaults', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.error || 'Failed to save default.');
        return;
      }
      const label =
        slot === 'checked_by'
          ? 'Checked By (name & signature)'
          : slot === 'verified_by'
          ? 'Verified & Approved By (name & signature)'
          : 'Auditor & Location';
      showToast('success', `${label} saved as your account default!`);
    } catch (err) {
      console.error('Save default error:', err);
      showToast('error', 'Network error while saving default.');
    } finally {
      savingDefaultRef.current = false;
      setSavingDefaultSlot(null);
    }
  };

  const buildCurrentSessionObject = (): StockCountSession => ({
    id: sessionId || 0,
    docNo: STOCK_COUNT_FORM_META.docNo,
    revision: STOCK_COUNT_FORM_META.revision,
    originDate: STOCK_COUNT_FORM_META.originDate,
    effectiveDate: STOCK_COUNT_FORM_META.effectiveDate,
    copyNo,
    auditDate,
    auditorName,
    location,
    status: sessionStatus,
    totalSkus: summary.totalSkus,
    countedSkus: summary.countedSkus,
    mismatchedSkus: summary.mismatchedSkus,
    checkedByName,
    checkedBySignature,
    checkedByDate: checkedByDate || today,
    checkedByUserId: null,
    verifiedByName,
    verifiedBySignature,
    verifiedByDate: verifiedByDate || null,
    verifiedByUserId: null,
    aiAnalysis: aiReport,
    createdBy: null,
    createdAt: new Date().toISOString(),
    updatedBy: null,
    updatedAt: new Date().toISOString(),
    items,
  });

  const handleSave = async (targetStatus: StockCountStatus) => {
    if (savingRef.current) return;
    if (isLockedForUser) {
      showToast('error', 'This record is Verified & Approved and is permanently locked.');
      return;
    }
    if (items.length === 0) {
      showToast('error', 'No SKUs in the list. Load stock data first.');
      return;
    }
    if (targetStatus === 'submitted' && summary.countedSkus === 0) {
      if (
        !window.confirm(
          'No manual counts have been entered yet. Submit this audit anyway?'
        )
      ) {
        return;
      }
    }
    if (targetStatus === 'approved' && (!verifiedByName.trim() || !(verifiedByDate || today))) {
      showToast('error', 'Please fill in Name & Date under Verified & Approved By before approving.');
      return;
    }

    // Protect historical record if user changed date without clicking "Load"
    const switchingDate = Boolean(sessionId && sessionAuditDate && sessionAuditDate !== auditDate);
    if (switchingDate) {
      const proceedAsNew = window.confirm(
        `The audit date differs from record #${sessionId} (${formatAuditDateDisplay(sessionAuditDate)}). Save as a NEW record for ${formatAuditDateDisplay(auditDate)} so the previous record is not overwritten?`
      );
      if (!proceedAsNew) return;
    }

    savingRef.current = true;
    setSaving(true);
    try {
      const targetSessionId = switchingDate ? null : sessionId;
      const url = targetSessionId
        ? `/api/stock-count/sessions/${targetSessionId}`
        : '/api/stock-count/sessions';
      const method = targetSessionId ? 'PUT' : 'POST';

      const payload = {
        auditDate,
        auditorName,
        location,
        copyNo,
        status: targetStatus,
        checkedByName,
        checkedBySignature,
        checkedByDate: checkedByDate || today,
        verifiedByName: canApprove ? verifiedByName : undefined,
        verifiedBySignature: canApprove ? verifiedBySignature : undefined,
        verifiedByDate: canApprove
          ? targetStatus === 'approved'
            ? verifiedByDate || today
            : verifiedByDate || null
          : undefined,
        aiAnalysis: aiReport,
        items: items.map((it, idx) => ({
          sku: it.sku,
          manualQuantity: it.manualQuantity,
          manualInputUnit: it.manualInputUnit || 'sku',
          manualRawCount: it.manualRawCount ?? it.manualQuantity,
          remarkDamage: it.remarkDamage,
          remarkMissing: it.remarkMissing,
          remarkRecounted: it.remarkRecounted,
          sortOrder: idx,
        })),
      };

      const res = await fetchWithRole(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        showToast('error', data.error || 'Failed to save Stock Count record.');
        return;
      }

      const saved = data.session as StockCountSession;
      setSessionId(saved.id);
      setSessionAuditDate(saved.auditDate);
      setSessionStatus(saved.status);
      updateUrlParams({ scView: 'form', scSession: String(saved.id) }, 'replace');
      setItems(saved.items || []);
      setRemovedItems([]);
      setShowRemovedPanel(false);
      setCheckedByDate(saved.checkedByDate || today);
      setVerifiedByDate(saved.verifiedByDate || '');
      setIsDirty(false);
      loadHistory();

      const msg =
        targetStatus === 'approved'
          ? 'Stock Count verified and approved successfully!'
          : targetStatus === 'submitted'
          ? 'Stock Count submitted & saved! You can now download the PDF or share to WhatsApp.'
          : 'Stock Count draft saved.';
      setSavedBanner(msg);
      showToast('success', msg);
    } catch (err) {
      console.error('Save error:', err);
      showToast('error', 'Network error while saving record.');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  const handleAnalyzeAnomalies = async () => {
    if (analyzingRef.current) return;
    if (items.length === 0) {
      showToast('error', 'No SKUs to check.');
      return;
    }
    analyzingRef.current = true;
    setAnalyzing(true);
    try {
      const res = await fetchWithRole('/api/stock-count/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sessionId,
          auditDate,
          useAi: true,
          items: items.map((i) => ({
            sku: i.sku,
            manualQuantity: i.manualQuantity,
            manualInputUnit: i.manualInputUnit || 'sku',
            manualRawCount: i.manualRawCount ?? i.manualQuantity,
            remarkDamage: i.remarkDamage,
            remarkMissing: i.remarkMissing,
            remarkRecounted: i.remarkRecounted,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.report) {
        showToast('error', data.error || 'Failed to run anomaly check.');
        return;
      }
      setAiReport(data.report as AnomalyReport);
      showToast(
        'success',
        `Check complete: ${data.report.findings.length} system findings recorded.`
      );
    } catch (err) {
      console.error('Analyze error:', err);
      showToast('error', 'Network error during system check.');
    } finally {
      analyzingRef.current = false;
      setAnalyzing(false);
    }
  };

  const downloadPdfFor = async (targetSession: StockCountSession, targetItems: StockCountItem[]) => {
    setExportingPdf(true);
    try {
      const bytes = await generateStockCountPdf(targetSession, targetItems);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const blob = new Blob([buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = getPdfFilename(targetSession.auditDate, targetSession.location);
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      showToast('success', 'Official HIM-FRM-OP-003 PDF downloaded.');
      return { blob, filename: a.download };
    } catch (err) {
      console.error('PDF generation failed:', err);
      showToast('error', 'Failed to generate PDF file.');
      return null;
    } finally {
      setExportingPdf(false);
    }
  };

  const shareWhatsAppFor = async (targetSession: StockCountSession, targetItems: StockCountItem[]) => {
    setSharingWa(true);
    try {
      const summaryText = buildWhatsAppSummaryMessage(targetSession, targetItems);
      const filename = getPdfFilename(targetSession.auditDate, targetSession.location);
      const bytes = await generateStockCountPdf(targetSession, targetItems);
      const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const pdfFile = new File([buffer], filename, { type: 'application/pdf' });

      // Prefer Web Share API with attached PDF file on supporting mobile/Safari browsers
      const canShareFiles =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        navigator.canShare({ files: [pdfFile] });

      if (canShareFiles) {
        try {
          await navigator.share({
            title: `${targetSession.docNo} - Stock Count ${formatAuditDateDisplay(targetSession.auditDate)}`,
            text: summaryText,
            files: [pdfFile],
          });
          showToast('success', 'PDF & summary sent to your device share sheet.');
          return;
        } catch (shareErr: any) {
          if (shareErr?.name === 'AbortError') return; // user cancelled share sheet
          // Otherwise fall through to download + wa.me
        }
      }

      // Desktop / fallback: auto-download PDF + open wa.me with pre-filled summary
      const blob = new Blob([buffer], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 4000);

      const waUrl = `https://wa.me/?text=${encodeURIComponent(summaryText)}`;
      const opened = window.open(waUrl, '_blank', 'noopener,noreferrer');
      if (!opened) {
        setFallbackWaUrl(waUrl);
        showToast(
          'info',
          'PDF downloaded! Your browser blocked the automatic WhatsApp tab — please click the "Open WhatsApp" button below.'
        );
      } else {
        setFallbackWaUrl(null);
        showToast(
          'info',
          'PDF downloaded & WhatsApp opened with a ready-made summary — just attach the PDF file in the chat.'
        );
      }
    } catch (err) {
      console.error('WhatsApp share failed:', err);
      showToast('error', 'Failed to prepare WhatsApp share.');
    } finally {
      setSharingWa(false);
    }
  };

  const handleHistoryAction = async (id: number, action: 'pdf' | 'wa') => {
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${id}`, { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok || !data.success || !data.session) {
        showToast('error', 'Failed to load record for export.');
        return;
      }
      const s = data.session as StockCountSession;
      if (action === 'pdf') {
        await downloadPdfFor(s, s.items || []);
      } else {
        await shareWhatsAppFor(s, s.items || []);
      }
    } catch (err) {
      console.error(err);
      showToast('error', 'Error loading record file.');
    }
  };

  const handleDeleteSession = async (id: number) => {
    if (deletingRef.current) return;
    deletingRef.current = true;
    setDeleting(true);
    try {
      const res = await fetchWithRole(`/api/stock-count/sessions/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (!res.ok || !data.success) {
        showToast('error', data.error || 'Failed to delete record.');
        return;
      }
      setDeleteConfirmId(null);
      if (sessionId === id) {
        setSessionId(null);
        setSessionAuditDate(null);
        setSessionStatus('draft');
        setSavedBanner(null);
        updateUrlParams({ scSession: null }, 'replace');
      }
      loadHistory();
      showToast('success', 'Stock Count record deleted.');
    } catch (err) {
      console.error(err);
      showToast('error', 'Error deleting record.');
    } finally {
      deletingRef.current = false;
      setDeleting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Floating Toast */}
      {toast && (
        <div
          className={`fixed bottom-4 left-4 right-4 sm:left-auto sm:right-5 sm:max-w-md z-50 rounded-xl border px-4 py-3 shadow-lg flex items-start gap-2.5 text-sm font-medium ${
            toast.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : toast.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : 'bg-blue-50 border-blue-200 text-blue-900'
          }`}
        >
          {toast.type === 'success' ? (
            <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0 text-emerald-600" />
          ) : toast.type === 'error' ? (
            <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0 text-red-600" />
          ) : (
            <Info className="w-4 h-4 mt-0.5 shrink-0 text-blue-600" />
          )}
          <span className="flex-1">{toast.message}</span>
          <button type="button" onClick={() => setToast(null)} className="opacity-60 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Top Header */}
      <div className="bg-white rounded-2xl border border-gray-200 p-5 md:p-6 shadow-sm">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md bg-slate-900 text-white text-xs font-semibold tracking-wide">
                {STOCK_COUNT_FORM_META.docNo}
              </span>
              <span className="text-xs text-gray-500">Rev {STOCK_COUNT_FORM_META.revision}</span>
              {sessionId && (
                <span className="text-xs text-gray-500">• Record #{sessionId}</span>
              )}
              {statusBadge(sessionStatus)}
              {isDirty && (
                <span className="text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                  Unsaved changes
                </span>
              )}
            </div>
            <h2 className="text-xl md:text-2xl font-bold text-gray-900">
              Stock Count Audit
            </h2>
            <p className="text-xs md:text-sm text-gray-500 flex items-center gap-1.5">
              <Info className="w-3.5 h-3.5 shrink-0 text-blue-500" />
              <span>Audit record only — saving this count does <strong>NOT</strong> automatically change live system stock.</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div data-tour="view-toggle" className="inline-flex rounded-xl bg-gray-100 p-1 max-w-full">
              {canViewForm && (
                <button
                  type="button"
                  onClick={() => setViewMode('form')}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap transition ${
                    viewMode === 'form'
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <ClipboardCheck className="w-4 h-4" />
                  Audit Form
                </button>
              )}
              {canViewHistory && (
                <button
                  type="button"
                  onClick={() => {
                    setViewMode('history');
                    loadHistory();
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-sm font-semibold whitespace-nowrap transition ${
                    viewMode === 'history'
                      ? 'bg-white text-gray-900 shadow-sm'
                      : 'text-gray-600 hover:text-gray-900'
                  }`}
                >
                  <History className="w-4 h-4" />
                  History ({historyList.length})
                </button>
              )}
            </div>
            {canViewForm && (
              <button
                type="button"
                data-tour="new-audit-btn"
                onClick={handleStartNew}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-sm font-semibold text-gray-700 whitespace-nowrap transition"
              >
                <FilePlus2 className="w-4 h-4" />
                New Audit
              </button>
            )}
            <button
              type="button"
              data-tour="guide-button"
              onClick={handleOpenGuide}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-indigo-200 bg-indigo-50 hover:bg-indigo-100 text-sm font-semibold text-indigo-700 whitespace-nowrap transition"
            >
              <HelpCircle className="w-4 h-4" />
              Guide
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'history' ? (
        /* History List View */
        <div data-tour="history-panel" className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
          <div className="px-6 py-4 border-b border-gray-200 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-gray-900">Stock Count History</h3>
              <p className="text-xs text-gray-500">Reopen a record, download the HIM-FRM-OP-003 PDF, or share to WhatsApp.</p>
            </div>
            <button
              type="button"
              onClick={loadHistory}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-gray-200 hover:bg-gray-50 text-gray-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingHistory ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>

          {loadingHistory ? (
            <div className="p-12 text-center text-gray-500 text-sm">
              <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-blue-600" />
              Loading history...
            </div>
          ) : historyList.length === 0 ? (
            <div className="p-12 text-center text-gray-500 text-sm">
              No Stock Count records saved yet.
            </div>
          ) : (
            <>
              {/* Mobile History Cards */}
              <div className="md:hidden divide-y divide-gray-200">
                {historyList.map((rec) => (
                  <div
                    key={rec.id}
                    className={`p-4 space-y-2.5 ${rec.mismatchedSkus > 0 ? 'bg-red-50/40' : 'bg-white'}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="font-bold text-gray-900 text-sm">
                          {formatAuditDateDisplay(rec.auditDate)}
                        </div>
                        <div className="text-[11px] text-gray-500">
                          #{rec.id} • {rec.docNo}
                        </div>
                      </div>
                      {statusBadge(rec.status)}
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-xs text-gray-600 bg-gray-50/80 rounded-lg p-2.5 border border-gray-100">
                      <div>
                        <span className="text-gray-400 block text-[10px] uppercase">Location</span>
                        <span className="font-medium text-gray-800">{rec.location || '-'}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 block text-[10px] uppercase">Auditor</span>
                        <span className="font-medium text-gray-800">{rec.auditorName || '-'}</span>
                      </div>
                      <div>
                        <span className="text-gray-400 block text-[10px] uppercase">Counted</span>
                        <span className="font-semibold text-gray-800">
                          {rec.countedSkus} / {rec.totalSkus} SKUs
                        </span>
                      </div>
                      <div>
                        <span className="text-gray-400 block text-[10px] uppercase">Mismatch</span>
                        {rec.mismatchedSkus > 0 ? (
                          <span className="font-bold text-red-700">{rec.mismatchedSkus} off</span>
                        ) : rec.countedSkus > 0 ? (
                          <span className="font-semibold text-emerald-700">Tally</span>
                        ) : (
                          <span className="text-gray-400">-</span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleOpenSession(rec.id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold"
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Open
                      </button>
                      <button
                        type="button"
                        onClick={() => handleHistoryAction(rec.id, 'pdf')}
                        className="inline-flex items-center justify-center gap-1 px-3 py-2 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold"
                        title="Download PDF"
                      >
                        <Download className="w-3.5 h-3.5" />
                        PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => handleHistoryAction(rec.id, 'wa')}
                        className="inline-flex items-center justify-center p-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700"
                        title="Share to WhatsApp"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>
                      {rec.status !== 'approved' &&
                        (canApprove || (rec.status === 'draft' && currentUserId !== null && rec.createdBy === currentUserId)) && (
                          <button
                            type="button"
                            onClick={() => setDeleteConfirmId(rec.id)}
                            className="inline-flex items-center justify-center p-2 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                            title="Delete record"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        )}
                    </div>
                  </div>
                ))}
              </div>

              {/* Desktop History Table */}
              <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full divide-y divide-gray-200 text-sm">
                <thead className="bg-gray-50 text-xs font-semibold text-gray-600 uppercase tracking-wider">
                  <tr>
                    <th className="px-4 py-3 text-left">ID / Audit Date</th>
                    <th className="px-4 py-3 text-left">Location / Auditor</th>
                    <th className="px-4 py-3 text-center">Status</th>
                    <th className="px-4 py-3 text-center">Counted / SKU</th>
                    <th className="px-4 py-3 text-center">Mismatch</th>
                    <th className="px-4 py-3 text-left">Checked / Verified</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {historyList.map((rec, recIdx) => (
                    <tr key={rec.id} className={rec.mismatchedSkus > 0 ? 'bg-red-50/40 hover:bg-red-50/70' : 'hover:bg-gray-50'}>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className="font-semibold text-gray-900">
                          {formatAuditDateDisplay(rec.auditDate)}
                        </div>
                        <div className="text-xs text-gray-500">#{rec.id} • {rec.docNo}</div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-gray-900">{rec.location || '-'}</div>
                        <div className="text-xs text-gray-500">Auditor: {rec.auditorName || '-'}</div>
                      </td>
                      <td className="px-4 py-3 text-center">{statusBadge(rec.status)}</td>
                      <td className="px-4 py-3 text-center font-medium text-gray-700">
                        {rec.countedSkus} / {rec.totalSkus}
                      </td>
                      <td className="px-4 py-3 text-center">
                        {rec.mismatchedSkus > 0 ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700">
                            {rec.mismatchedSkus} off
                          </span>
                        ) : rec.countedSkus > 0 ? (
                          <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-700">
                            Tally
                          </span>
                        ) : (
                          <span className="text-xs text-gray-400">-</span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-600">
                        <div>Checked: {rec.checkedByName || '-'}</div>
                        <div>Verified: {rec.verifiedByName || '-'}</div>
                      </td>
                      <td
                        data-tour={recIdx === 0 ? 'history-actions' : undefined}
                        className="px-4 py-3 text-right whitespace-nowrap"
                      >
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenSession(rec.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            Open
                          </button>
                          <button
                            type="button"
                            onClick={() => handleHistoryAction(rec.id, 'pdf')}
                            title="Download PDF"
                            className="p-1.5 rounded-lg bg-gray-100 hover:bg-gray-200 text-gray-700"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleHistoryAction(rec.id, 'wa')}
                            title="Share to WhatsApp"
                            className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                          {rec.status !== 'approved' &&
                            (canApprove || (rec.status === 'draft' && currentUserId !== null && rec.createdBy === currentUserId)) && (
                            <button
                              type="button"
                              onClick={() => setDeleteConfirmId(rec.id)}
                              title="Delete record"
                              className="p-1.5 rounded-lg bg-red-50 hover:bg-red-100 text-red-600"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              </div>
            </>
          )}

          {deleteConfirmId !== null && (
            <div className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-3 sm:p-4">
              <div className="bg-white rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto p-5 sm:p-6 space-y-4 shadow-xl">
                <h4 className="font-bold text-gray-900">Delete Audit Record #{deleteConfirmId}?</h4>
                <p className="text-sm text-gray-600">
                  This will permanently delete this Stock Count audit record (live system stock is not affected).
                </p>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => setDeleteConfirmId(null)}
                    className="px-4 py-2 rounded-xl border border-gray-200 text-sm font-medium text-gray-700 hover:bg-gray-50 disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={deleting}
                    onClick={() => handleDeleteSession(deleteConfirmId)}
                    className="px-4 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {deleting ? 'Deleting...' : 'Yes, Delete'}
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* Main Audit Form View */
        <div className="space-y-6">
          {/* Locked Banner for Verified & Approved Audit (immutable for everyone) */}
          {isLockedForUser && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 flex items-center gap-2.5 text-sm text-emerald-950">
              <Lock className="w-4 h-4 shrink-0 text-emerald-700" />
              <span>
                This record has been <strong>Verified &amp; Approved</strong> and is permanently locked (read-only for everyone, including Admin). You can only view, download PDF, or share to WhatsApp.
              </span>
            </div>
          )}

          {/* Post-save banner with prominent Download PDF & Share WhatsApp actions */}
          {savedBanner && (
            <div data-tour="saved-banner" className="rounded-2xl border border-emerald-200 bg-emerald-50/80 p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3">
              <div className="flex items-start gap-2.5 text-sm text-emerald-900">
                <CheckCircle2 className="w-5 h-5 shrink-0 text-emerald-600 mt-0.5" />
                <div>
                  <div className="font-semibold">{savedBanner}</div>
                  <div className="text-xs text-emerald-700">
                    PDF formatted strictly as <strong>{STOCK_COUNT_FORM_META.docNo}</strong> is ready to download or share.
                  </div>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  disabled={exportingPdf}
                  onClick={() => downloadPdfFor(buildCurrentSessionObject(), items)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition disabled:opacity-60"
                >
                  {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
                  Download PDF
                </button>
                <button
                  type="button"
                  disabled={sharingWa}
                  onClick={() => shareWhatsAppFor(buildCurrentSessionObject(), items)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold transition disabled:opacity-60"
                >
                  {sharingWa ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Share2 className="w-3.5 h-3.5" />}
                  Share to WhatsApp
                </button>
              </div>
            </div>
          )}

          {/* Fallback clickable WhatsApp link if browser blocked automatic popup */}
          {fallbackWaUrl && (
            <div className="rounded-xl border border-green-300 bg-green-50 px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-sm text-green-900">
              <span>PDF downloaded. Click the button beside to open WhatsApp with the ready-made summary:</span>
              <div className="flex items-center gap-2">
                <a
                  href={fallbackWaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => setFallbackWaUrl(null)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-green-600 hover:bg-green-700 text-white text-xs font-semibold"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  Open WhatsApp
                </a>
                <button
                  type="button"
                  onClick={() => setFallbackWaUrl(null)}
                  className="p-1 text-green-700 hover:text-green-900"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Metadata & Custom Date Card */}
          <div className="bg-white rounded-2xl border border-gray-200 p-5 md:p-6 shadow-sm space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {/* Custom Date */}
              <div data-tour="audit-date-group" className="space-y-1.5 md:col-span-2 lg:col-span-1">
                <label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-blue-600" />
                  Audit Date (Custom Date)
                </label>
                <div className="flex gap-2">
                  <input
                    type="date"
                    value={auditDate}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setAuditDate(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    className="flex-1 min-w-0 rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                  />
                  <button
                    type="button"
                    disabled={loadingSnapshot || isLockedForUser}
                    onClick={handleLoadDate}
                    className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold shrink-0 disabled:opacity-60 transition"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSnapshot ? 'animate-spin' : ''}`} />
                    Load
                  </button>
                </div>
                <p className="text-[11px] text-gray-500">
                  Physical warehouse balance (<code>in_warehouse</code>) as of end-of-day 23:59:59 GMT+8.
                </p>
              </div>

              <div
                data-tour="metadata-fields"
                className="md:col-span-2 lg:col-span-3 grid grid-cols-1 md:grid-cols-3 gap-4"
              >
                {/* Auditor Name */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-gray-700">Auditor Name</label>
                  <input
                    type="text"
                    maxLength={255}
                    value={auditorName}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setAuditorName(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    placeholder="e.g. Ahmad Danial"
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                  />
                </div>

                {/* Location */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-gray-700">Location</label>
                    <button
                      type="button"
                      disabled={savingDefaultSlot === 'general' || isLockedForUser}
                      onClick={() => handleSaveDefault('general')}
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 hover:text-blue-800 whitespace-nowrap disabled:opacity-50"
                    >
                      <BookmarkCheck className="w-3 h-3" />
                      {savingDefaultSlot === 'general' ? 'Saving...' : 'Save Default'}
                    </button>
                  </div>
                  <input
                    type="text"
                    maxLength={255}
                    value={location}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setLocation(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    placeholder="e.g. HQ Store / TTDI / Bangi"
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                  />
                </div>

                {/* Copy No. */}
                <div className="space-y-1.5">
                  <label className="text-xs font-semibold text-gray-700">Copy No. (Optional)</label>
                  <input
                    type="text"
                    maxLength={100}
                    value={copyNo}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setCopyNo(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    placeholder="e.g. 01"
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 focus:border-blue-500 disabled:bg-gray-100"
                  />
                  <label
                    data-tour="include-hidden"
                    className="inline-flex items-center gap-2 text-[11px] text-gray-600 cursor-pointer pt-0.5"
                  >
                    <input
                      type="checkbox"
                      checked={includeHidden}
                      disabled={isLockedForUser}
                      onChange={(e) => {
                        const next = e.target.checked;
                        setIncludeHidden(next);
                        fetchSnapshot(auditDate, next, true);
                      }}
                      className="rounded border-gray-300 text-blue-600 focus:ring-blue-500"
                    />
                    Include hidden / dummy SKUs
                  </label>
                </div>
              </div>
            </div>
          </div>

          {/* KPI Summary Strip */}
          <div data-tour="kpi-strip" className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
              <div className="text-xs text-gray-500 font-medium">Total SKUs</div>
              <div className="text-2xl font-bold text-gray-900 mt-0.5">{summary.totalSkus}</div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
              <div className="text-xs text-gray-500 font-medium">Counted</div>
              <div className="text-2xl font-bold text-blue-700 mt-0.5">
                {summary.countedSkus}
                <span className="text-xs font-normal text-gray-400"> / {summary.totalSkus}</span>
              </div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm">
              <div className="text-xs text-gray-500 font-medium">Tally</div>
              <div className="text-2xl font-bold text-emerald-700 mt-0.5">{summary.tallySkus}</div>
            </div>
            <div
              className={`rounded-xl border p-3.5 shadow-sm ${
                summary.mismatchedSkus > 0
                  ? 'bg-red-50 border-red-200'
                  : 'bg-white border-gray-200'
              }`}
            >
              <div
                className={`text-xs font-medium ${
                  summary.mismatchedSkus > 0 ? 'text-red-700' : 'text-gray-500'
                }`}
              >
                Mismatch
              </div>
              <div
                className={`text-2xl font-bold mt-0.5 ${
                  summary.mismatchedSkus > 0 ? 'text-red-700' : 'text-gray-900'
                }`}
              >
                {summary.mismatchedSkus}
              </div>
            </div>
            <div className="bg-white rounded-xl border border-gray-200 p-3.5 shadow-sm col-span-2 sm:col-span-1">
              <div className="text-xs text-gray-500 font-medium">Remarks Filled</div>
              <div className="text-xs font-semibold text-gray-700 mt-1.5 space-x-2">
                <span className="text-amber-700">Dmg: {summary.damageCount}</span>
                <span className="text-red-700">Miss: {summary.missingCount}</span>
                <span className="text-blue-700">Rec: {summary.recountedCount}</span>
              </div>
            </div>
          </div>

          {/* Search, Filter, Restore & AI Anomaly Button */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
            {/* Live Stock Update Notification Banner */}
            {updatedSkuCount > 0 && sessionStatus !== 'approved' && (
              <div className="px-4 py-3 bg-amber-50 border-b border-amber-300 flex flex-col gap-2.5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                  <div className="flex items-start gap-2 text-sm text-amber-950">
                    <span className="relative flex h-5 w-5 shrink-0 mt-0.5 items-center justify-center">
                      <span className="animate-ping absolute inline-flex h-4 w-4 rounded-full bg-amber-400 opacity-75"></span>
                      <Bell className="relative w-4 h-4 text-amber-700" />
                    </span>
                    <div>
                      <div className="font-bold">
                        Live Stock Update Detected ({updatedSkuCount} SKU{updatedSkuCount > 1 ? 's' : ''})
                      </div>
                      <p className="text-xs text-amber-800">
                        System quantities were updated automatically while you count. Your manual counts are safe — please double-check the highlighted SKU(s).
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFilterMode('updated')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold transition"
                    >
                      Show Updated ({updatedSkuCount})
                    </button>
                    <button
                      type="button"
                      onClick={dismissAllLiveChanges}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-xs font-semibold transition"
                    >
                      <Check className="w-3.5 h-3.5" />
                      Mark All Reviewed
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {updatedSkuKeys.map((sku) => {
                    const ch = liveStockChanges[sku];
                    return (
                      <button
                        key={sku}
                        type="button"
                        onClick={() => {
                          if (filterMode !== 'all' && filterMode !== 'updated') {
                            setFilterMode('all');
                          }
                          setTimeout(() => jumpToSkuRow(sku), 50);
                        }}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-white border border-amber-300 hover:bg-amber-100 text-[11px] font-semibold text-amber-900 transition"
                        title={`Updated at ${ch.updatedAt} — click to jump to row`}
                      >
                        <span className="font-mono">{ch.sku}</span>
                        <span className="text-amber-700 inline-flex items-center gap-0.5">
                          {ch.isNewSku ? (
                            `New (${ch.newQty})`
                          ) : (
                            <>
                              {ch.previousQty}
                              <ArrowRight className="w-2.5 h-2.5" />
                              {ch.newQty}
                            </>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            <div className="p-4 border-b border-gray-200 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div data-tour="search-filters" className="flex flex-wrap items-center gap-2">
                <div className="relative w-full sm:w-auto">
                  <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder="Search product name or SKU code..."
                    className="pl-9 pr-3 py-1.5 rounded-xl border border-gray-300 text-sm w-full sm:w-60 focus:ring-2 focus:ring-blue-500 focus:border-blue-500"
                  />
                </div>
                <div className="inline-flex flex-wrap rounded-xl bg-gray-100 p-0.5 text-xs font-semibold">
                  {(
                    [
                      ['all', `All (${summary.totalSkus})`],
                      ['pending', `Pending (${summary.pendingSkus})`],
                      ['mismatch', `Mismatch (${summary.mismatchedSkus})`],
                      ['tally', `Tally (${summary.tallySkus})`],
                      ...(updatedSkuCount > 0
                        ? ([['updated', `Updated (${updatedSkuCount})`]] as Array<[FilterMode, string]>)
                        : []),
                    ] as Array<[FilterMode, string]>
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setFilterMode(key)}
                      className={`px-2.5 py-1.5 rounded-lg transition ${
                        filterMode === key
                          ? key === 'mismatch' && summary.mismatchedSkus > 0
                            ? 'bg-red-600 text-white shadow-sm'
                            : key === 'updated'
                            ? 'bg-amber-600 text-white shadow-sm'
                            : 'bg-white text-gray-900 shadow-sm'
                          : key === 'updated'
                          ? 'text-amber-700 hover:text-amber-900'
                          : 'text-gray-600 hover:text-gray-900'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {sessionStatus !== 'approved' && (
                  <button
                    type="button"
                    onClick={() => checkLiveStockUpdates()}
                    disabled={isLiveChecking || loadingSnapshot}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-[11px] font-semibold transition disabled:opacity-60"
                    title="Auto-checks system stock every 15 seconds while counting. Click to check now."
                  >
                    <span className={`w-2 h-2 rounded-full bg-emerald-500 ${isLiveChecking ? 'animate-ping' : 'animate-pulse'}`} />
                    <span>{isLiveChecking ? 'Checking...' : liveLastCheckedAt ? `Live ${liveLastCheckedAt}` : 'Live Sync'}</span>
                  </button>
                )}
                {removedItems.length > 0 && !isLockedForUser && (
                  <button
                    type="button"
                    data-tour="removed-tray-btn"
                    onClick={() => setShowRemovedPanel((v) => !v)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Removed SKUs ({removedItems.length})
                  </button>
                )}
                <button
                  type="button"
                  data-tour="ai-check-btn"
                  disabled={analyzing || items.length === 0}
                  onClick={handleAnalyzeAnomalies}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm transition disabled:opacity-60"
                >
                  {analyzing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  AI Check Error / Anomaly
                </button>
              </div>
            </div>

            {/* Restorable Removed SKUs Tray */}
            {showRemovedPanel && removedItems.length > 0 && (
              <div className="px-4 py-3 bg-amber-50/70 border-b border-amber-200 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-amber-900">
                    SKUs removed from this audit list:
                  </span>
                  <button
                    type="button"
                    onClick={handleRestoreAll}
                    className="text-xs font-semibold text-blue-700 hover:underline"
                  >
                    Restore All
                  </button>
                </div>
                <div className="flex flex-wrap gap-2">
                  {removedItems.map((rem) => (
                    <button
                      key={rem.sku}
                      type="button"
                      onClick={() => handleRestoreSku(rem.sku)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-white border border-amber-300 text-xs text-gray-800 hover:bg-blue-50 hover:border-blue-300 transition"
                    >
                      <RotateCcw className="w-3 h-3 text-blue-600" />
                      <span>{rem.skuName}</span>
                      <span className="text-gray-400">({rem.sku})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Mobile Card Layout (thumb-friendly for phone counting in store) */}
            <div className="md:hidden divide-y divide-gray-200">
              {loadingSnapshot ? (
                <div className="py-12 px-4 text-center text-gray-500 text-sm">
                  <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-blue-600" />
                  Loading stock balance for {formatAuditDateDisplay(auditDate)}...
                </div>
              ) : filteredItems.length === 0 ? (
                <div className="py-12 px-4 text-center text-gray-500 text-sm">
                  No SKUs match the current filter.
                </div>
              ) : (
                filteredItems.map((item) => {
                  const rowIndex = items.findIndex((x) => x.sku === item.sku) + 1;
                  const stripsFactor = getStripsPerSku(item.sku);
                  const isStripsMode = Boolean(stripsFactor && item.manualInputUnit === 'strips');
                  const displayInputValue = isStripsMode
                    ? item.manualRawCount === null || item.manualRawCount === undefined
                      ? ''
                      : item.manualRawCount
                    : item.manualQuantity === null
                    ? ''
                    : item.manualQuantity;
                  const diff =
                    item.manualQuantity === null
                      ? null
                      : roundQty(item.manualQuantity - item.systemQuantity);
                  const isMismatch = diff !== null && diff !== 0;
                  const isTally = diff === 0;
                  const hasOddStrip =
                    isStripsMode &&
                    item.manualQuantity !== null &&
                    !Number.isInteger(item.manualQuantity);
                  const liveChange = liveStockChanges[item.sku];

                  return (
                    <div
                      key={item.sku}
                      ref={(el) => {
                        mobileRowRefs.current[item.sku] = el;
                      }}
                      className={`p-3.5 space-y-3 transition-colors ${
                        liveChange ? 'border-l-4 border-l-amber-500' : ''
                      } ${
                        liveChange && !isMismatch
                          ? 'bg-amber-50/70'
                          : isMismatch
                          ? 'bg-red-50/80'
                          : isTally
                          ? 'bg-emerald-50/30'
                          : 'bg-white'
                      }`}
                    >
                      {/* Card Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[11px] font-bold text-gray-400">#{rowIndex}</span>
                            <span className="font-semibold text-sm text-gray-900 leading-snug">
                              {item.skuName}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 mt-1">
                            <span className="text-[11px] font-mono text-gray-600 bg-gray-100 px-1.5 py-0.5 rounded">
                              {item.sku}
                            </span>
                            {liveChange && (
                              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded-full">
                                <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                {liveChange.isNewSku
                                  ? `New (${liveChange.updatedAt})`
                                  : `Updated ${liveChange.previousQty}→${liveChange.newQty}`}
                                <button
                                  type="button"
                                  onClick={() => dismissLiveChange(item.sku)}
                                  className="ml-0.5 hover:text-amber-700"
                                  aria-label="Dismiss update badge"
                                >
                                  <X className="w-2.5 h-2.5" />
                                </button>
                              </span>
                            )}
                            {stripsFactor && (
                              <span className="text-[10px] font-semibold text-blue-700 bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded">
                                {item.systemQuantity * stripsFactor} strips (x{stripsFactor})
                              </span>
                            )}
                          </div>
                        </div>
                        <button
                          type="button"
                          disabled={isLockedForUser}
                          onClick={() => handleRemoveSku(item.sku)}
                          className="p-2 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition disabled:opacity-30 shrink-0"
                          aria-label={`Remove ${item.skuName}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>

                      {stripsFactor && !isLockedForUser && (
                        <div className="inline-flex items-center rounded-md bg-gray-100 p-0.5 text-[11px] font-semibold">
                          <button
                            type="button"
                            onClick={() => toggleItemUnit(item.sku, 'strips')}
                            className={`px-2.5 py-1 rounded transition ${
                              isStripsMode ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-600'
                            }`}
                          >
                            Strips (÷{stripsFactor})
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleItemUnit(item.sku, 'sku')}
                            className={`px-2.5 py-1 rounded transition ${
                              !isStripsMode ? 'bg-gray-800 text-white shadow-sm' : 'text-gray-600'
                            }`}
                          >
                            SKU Unit
                          </button>
                        </div>
                      )}

                      {/* Numbers Grid */}
                      <div className="grid grid-cols-3 gap-2 items-stretch">
                        <div
                          className={`rounded-xl border p-2 text-center flex flex-col justify-center ${
                            liveChange
                              ? 'bg-amber-100/70 border-amber-300'
                              : 'bg-gray-50 border-gray-200'
                          }`}
                        >
                          <div className="text-[10px] font-semibold text-gray-500 uppercase flex items-center justify-center gap-0.5">
                            <Lock className="w-2.5 h-2.5" />
                            System
                          </div>
                          <div
                            className={`text-lg font-bold tabular-nums mt-0.5 ${
                              liveChange ? 'text-amber-900' : 'text-gray-800'
                            }`}
                          >
                            {item.systemQuantity}
                          </div>
                          {liveChange && !liveChange.isNewSku && (
                            <div className="text-[10px] font-semibold text-amber-800">
                              was {liveChange.previousQty}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-col">
                          <label className="text-[10px] font-semibold text-gray-500 uppercase text-center mb-1">
                            Manual
                          </label>
                          <input
                            ref={(el) => {
                              mobileManualInputRefs.current[item.sku] = el;
                            }}
                            type="number"
                            inputMode={stripsFactor && !isStripsMode ? 'decimal' : 'numeric'}
                            min={0}
                            step={stripsFactor && !isStripsMode ? '0.5' : '1'}
                            disabled={isLockedForUser}
                            value={displayInputValue}
                            onChange={(e) =>
                              updateItemField(item.sku, 'manualQuantity', e.target.value)
                            }
                            placeholder={isStripsMode ? 'Strips' : 'Qty'}
                            className={`w-full flex-1 rounded-xl border px-2 py-2 text-center font-bold text-base tabular-nums focus:ring-2 focus:outline-none disabled:bg-gray-100 ${
                              isMismatch
                                ? 'border-red-300 bg-white text-red-700 focus:ring-red-400'
                                : isTally
                                ? 'border-emerald-300 bg-white text-emerald-700 focus:ring-emerald-400'
                                : 'border-gray-300 bg-white text-gray-900 focus:ring-blue-500'
                            }`}
                          />
                        </div>

                        <div className="rounded-xl border border-gray-200 bg-white/80 p-2 text-center flex flex-col justify-center">
                          <div className="text-[10px] font-semibold text-gray-500 uppercase">
                            Diff
                          </div>
                          <div className="mt-1">
                            {diff === null ? (
                              <span className="text-sm text-gray-300">-</span>
                            ) : isTally ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-bold bg-emerald-100 text-emerald-700">
                                0
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700 tabular-nums">
                                {diff > 0 ? `+${formatQty(diff)}` : formatQty(diff)}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      {isStripsMode && item.manualQuantity !== null && stripsFactor && (
                        <div
                          className={`text-[11px] font-semibold text-center ${
                            hasOddStrip
                              ? 'text-red-700'
                              : isTally
                              ? 'text-emerald-700'
                              : 'text-blue-700'
                          }`}
                        >
                          = {formatQty(item.manualQuantity)} SKU unit{item.manualQuantity === 1 ? '' : 's'}
                          {hasOddStrip ? ' (check odd strips)' : ''}
                        </div>
                      )}

                      {/* Compact Remarks Row */}
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="block text-[10px] font-semibold text-amber-700 mb-0.5">
                            Damage
                          </label>
                          <input
                            type="text"
                            maxLength={255}
                            disabled={isLockedForUser}
                            value={item.remarkDamage}
                            onChange={(e) =>
                              updateItemField(item.sku, 'remarkDamage', e.target.value)
                            }
                            placeholder="-"
                            className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-red-700 mb-0.5">
                            Missing
                          </label>
                          <input
                            type="text"
                            maxLength={255}
                            disabled={isLockedForUser}
                            value={item.remarkMissing}
                            onChange={(e) =>
                              updateItemField(item.sku, 'remarkMissing', e.target.value)
                            }
                            placeholder="-"
                            className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-blue-700 mb-0.5">
                            Recounted
                          </label>
                          <input
                            type="text"
                            maxLength={255}
                            disabled={isLockedForUser}
                            value={item.remarkRecounted}
                            onChange={(e) =>
                              updateItemField(item.sku, 'remarkRecounted', e.target.value)
                            }
                            placeholder="-"
                            className="w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                          />
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            {/* Desktop Main Audit Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="min-w-full border-collapse text-sm">
                <thead>
                  <tr className="bg-gray-50 text-gray-700 border-b border-gray-200 text-xs uppercase tracking-wider">
                    <th rowSpan={2} className="px-3 py-2.5 border-r border-gray-200 text-center w-12">
                      No
                    </th>
                    <th rowSpan={2} className="px-4 py-2.5 border-r border-gray-200 text-left min-w-[230px]">
                      Items
                    </th>
                    <th data-tour="col-system-qty" rowSpan={2} className="px-3 py-2.5 border-r border-gray-200 text-center w-28">
                      <div className="inline-flex items-center gap-1">
                        <Lock className="w-3 h-3 text-gray-400" />
                        System Quantity
                      </div>
                    </th>
                    <th data-tour="col-manual-count" rowSpan={2} className="px-3 py-2.5 border-r border-gray-200 text-center w-32">
                      Manual Count Quantity
                    </th>
                    <th data-tour="col-difference" rowSpan={2} className="px-2 py-2.5 border-r border-gray-200 text-center w-20">
                      Diff
                    </th>
                    <th data-tour="col-remarks" colSpan={3} className="px-3 py-1.5 border-r border-b border-gray-200 text-center">
                      Remarks
                    </th>
                    <th data-tour="col-remove" rowSpan={2} className="px-2 py-2.5 text-center w-14">
                      Remove
                    </th>
                  </tr>
                  <tr className="bg-gray-50 text-gray-600 border-b border-gray-200 text-[11px] font-semibold uppercase">
                    <th className="px-2 py-1.5 border-r border-gray-200 text-center min-w-[100px]">
                      Damage
                    </th>
                    <th className="px-2 py-1.5 border-r border-gray-200 text-center min-w-[100px]">
                      Missing
                    </th>
                    <th className="px-2 py-1.5 border-r border-gray-200 text-center min-w-[115px]">
                      Recounted
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-200">
                  {loadingSnapshot ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-500">
                        <Loader2 className="w-6 h-6 animate-spin mx-auto mb-2 text-blue-600" />
                        Loading stock balance for {formatAuditDateDisplay(auditDate)}...
                      </td>
                    </tr>
                  ) : filteredItems.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-gray-500 text-sm">
                        No SKUs match the current filter.
                      </td>
                    </tr>
                  ) : (
                    filteredItems.map((item) => {
                      const rowIndex = items.findIndex((x) => x.sku === item.sku) + 1;
                      const stripsFactor = getStripsPerSku(item.sku);
                      const isStripsMode = Boolean(stripsFactor && item.manualInputUnit === 'strips');
                      const displayInputValue = isStripsMode
                        ? item.manualRawCount === null || item.manualRawCount === undefined
                          ? ''
                          : item.manualRawCount
                        : item.manualQuantity === null
                        ? ''
                        : item.manualQuantity;
                      const diff =
                        item.manualQuantity === null
                          ? null
                          : roundQty(item.manualQuantity - item.systemQuantity);
                      const isMismatch = diff !== null && diff !== 0;
                      const isTally = diff === 0;
                      const hasOddStrip =
                        isStripsMode &&
                        item.manualQuantity !== null &&
                        !Number.isInteger(item.manualQuantity);

                      const liveChange = liveStockChanges[item.sku];

                      return (
                        <tr
                          key={item.sku}
                          ref={(el) => {
                            rowRefs.current[item.sku] = el;
                          }}
                          className={`transition-colors ${
                            liveChange ? 'border-l-4 border-l-amber-500' : ''
                          } ${
                            liveChange && !isMismatch
                              ? 'bg-amber-50/70 hover:bg-amber-50'
                              : isMismatch
                              ? 'bg-red-50/90 hover:bg-red-100/70'
                              : isTally
                              ? 'bg-emerald-50/30 hover:bg-emerald-50/50'
                              : 'bg-white hover:bg-gray-50/80'
                          }`}
                        >
                          <td className="px-3 py-2.5 border-r border-gray-200 text-center text-xs font-medium text-gray-500">
                            {rowIndex}
                          </td>

                          <td className="px-4 py-2.5 border-r border-gray-200">
                            <div className="font-semibold text-gray-900 leading-snug">
                              {item.skuName}
                            </div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="text-xs font-mono text-gray-500 bg-gray-100 px-1.5 py-0.5 rounded">
                                {item.sku}
                              </span>
                              {liveChange && (
                                <span className="inline-flex items-center gap-1 text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-1.5 py-0.5 rounded-full">
                                  <span className="w-1.5 h-1.5 rounded-full bg-amber-500 animate-pulse" />
                                  {liveChange.isNewSku
                                    ? `New SKU (${liveChange.updatedAt})`
                                    : `Updated ${liveChange.previousQty}→${liveChange.newQty} (${liveChange.updatedAt})`}
                                  <button
                                    type="button"
                                    onClick={() => dismissLiveChange(item.sku)}
                                    className="ml-0.5 hover:text-amber-700"
                                    title="Mark reviewed / dismiss badge"
                                  >
                                    <X className="w-2.5 h-2.5" />
                                  </button>
                                </span>
                              )}
                              {!item.hasHistoryOnDate && (
                                <span className="text-[10px] text-amber-700 bg-amber-50 border border-amber-200 px-1.5 py-0.5 rounded">
                                  No transactions before this date
                                </span>
                              )}
                            </div>
                            {item.skuNote && (
                              <div className="mt-1 space-y-1">
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-blue-700">
                                  <span>{item.skuNote}</span>
                                  {stripsFactor && (
                                    <span className="bg-blue-50 border border-blue-200 px-1.5 py-0.5 rounded font-semibold">
                                      = {item.systemQuantity * stripsFactor} strips (x{stripsFactor})
                                    </span>
                                  )}
                                </div>
                                {stripsFactor && !isLockedForUser && (
                                  <div
                                    data-tour="tadigra-unit-toggle"
                                    className="inline-flex items-center rounded-md bg-gray-100 p-0.5 text-[10px] font-semibold"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => toggleItemUnit(item.sku, 'strips')}
                                      className={`px-2 py-0.5 rounded transition ${
                                        isStripsMode
                                          ? 'bg-blue-600 text-white shadow-sm'
                                          : 'text-gray-600 hover:text-gray-900'
                                      }`}
                                    >
                                      Strips (÷{stripsFactor})
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleItemUnit(item.sku, 'sku')}
                                      className={`px-2 py-0.5 rounded transition ${
                                        !isStripsMode
                                          ? 'bg-gray-800 text-white shadow-sm'
                                          : 'text-gray-600 hover:text-gray-900'
                                      }`}
                                    >
                                      SKU Unit
                                    </button>
                                  </div>
                                )}
                              </div>
                            )}
                          </td>

                          {/* Locked System Quantity */}
                          <td
                            className={`px-3 py-2.5 border-r border-gray-200 text-center select-all ${
                              liveChange ? 'bg-amber-100/70' : 'bg-gray-50/60'
                            }`}
                            title={
                              liveChange
                                ? `Updated live from ${liveChange.previousQty} to ${liveChange.newQty} at ${liveChange.updatedAt}`
                                : 'System data — read-only'
                            }
                          >
                            <span
                              className={`inline-block font-bold text-base tabular-nums ${
                                liveChange ? 'text-amber-900' : 'text-gray-800'
                              }`}
                            >
                              {item.systemQuantity}
                            </span>
                            {liveChange && !liveChange.isNewSku && (
                              <div className="text-[10px] font-semibold text-amber-800 leading-tight mt-0.5">
                                was {liveChange.previousQty}
                              </div>
                            )}
                          </td>

                          {/* Editable Manual Count */}
                          <td className="px-2.5 py-2 border-r border-gray-200 text-center">
                            <input
                              ref={(el) => {
                                manualInputRefs.current[item.sku] = el;
                              }}
                              type="number"
                              inputMode={stripsFactor && !isStripsMode ? 'decimal' : 'numeric'}
                              min={0}
                              step={stripsFactor && !isStripsMode ? '0.5' : '1'}
                              disabled={isLockedForUser}
                              value={displayInputValue}
                              onChange={(e) =>
                                updateItemField(item.sku, 'manualQuantity', e.target.value)
                              }
                              onKeyDown={(e) => handleManualKeyDown(e, item.sku)}
                              placeholder={isStripsMode ? 'Strips...' : 'Qty...'}
                              className={`w-24 rounded-lg border px-2.5 py-1.5 text-center font-semibold text-sm tabular-nums focus:ring-2 focus:outline-none disabled:bg-gray-100 ${
                                isMismatch
                                  ? 'border-red-300 bg-white text-red-700 focus:ring-red-400'
                                  : isTally
                                  ? 'border-emerald-300 bg-white text-emerald-700 focus:ring-emerald-400'
                                  : 'border-gray-300 bg-white text-gray-900 focus:ring-blue-500'
                              }`}
                            />
                            {isStripsMode && item.manualQuantity !== null && stripsFactor && (
                              <div
                                className={`mt-1 text-[10px] font-semibold leading-tight ${
                                  hasOddStrip
                                    ? 'text-red-700'
                                    : isTally
                                    ? 'text-emerald-700'
                                    : 'text-blue-700'
                                }`}
                              >
                                {formatQty(item.manualRawCount)} ÷ {stripsFactor} ={' '}
                                {formatQty(item.manualQuantity)} SKU
                                {hasOddStrip ? ' (odd!)' : ''}
                              </div>
                            )}
                            {stripsFactor && !isStripsMode && item.manualQuantity !== null && (
                              <div className="mt-1 text-[10px] text-gray-500 leading-tight">
                                = {formatQty(roundQty(item.manualQuantity * stripsFactor))} strips
                              </div>
                            )}
                          </td>

                          {/* Live Difference */}
                          <td className="px-2 py-2.5 border-r border-gray-200 text-center">
                            {diff === null ? (
                              <span className="text-xs text-gray-300">-</span>
                            ) : diff === 0 ? (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-semibold bg-emerald-100 text-emerald-800">
                                0
                              </span>
                            ) : (
                              <span className="inline-flex px-2 py-0.5 rounded-full text-xs font-bold bg-red-100 text-red-700 border border-red-200 tabular-nums">
                                {diff > 0 ? `+${formatQty(diff)}` : formatQty(diff)}
                              </span>
                            )}
                          </td>

                          {/* Remarks sub-columns */}
                          <td className="px-2 py-2 border-r border-gray-200">
                            <input
                              type="text"
                              maxLength={255}
                              disabled={isLockedForUser}
                              value={item.remarkDamage}
                              onChange={(e) =>
                                updateItemField(item.sku, 'remarkDamage', e.target.value)
                              }
                              placeholder="-"
                              className="w-full rounded-lg border border-gray-200 bg-white/90 px-2 py-1 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                            />
                          </td>
                          <td className="px-2 py-2 border-r border-gray-200">
                            <input
                              type="text"
                              maxLength={255}
                              disabled={isLockedForUser}
                              value={item.remarkMissing}
                              onChange={(e) =>
                                updateItemField(item.sku, 'remarkMissing', e.target.value)
                              }
                              placeholder="-"
                              className="w-full rounded-lg border border-gray-200 bg-white/90 px-2 py-1 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                            />
                          </td>
                          <td className="px-2 py-2 border-r border-gray-200">
                            <input
                              type="text"
                              maxLength={255}
                              disabled={isLockedForUser}
                              value={item.remarkRecounted}
                              onChange={(e) =>
                                updateItemField(item.sku, 'remarkRecounted', e.target.value)
                              }
                              placeholder="-"
                              className="w-full rounded-lg border border-gray-200 bg-white/90 px-2 py-1 text-xs focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                            />
                          </td>

                          {/* Remove SKU */}
                          <td className="px-2 py-2 text-center">
                            <button
                              type="button"
                              disabled={isLockedForUser}
                              onClick={() => handleRemoveSku(item.sku)}
                              title={`Remove ${item.skuName} from this count`}
                              className="p-1.5 rounded-lg text-gray-400 hover:text-red-600 hover:bg-red-50 transition disabled:opacity-30 disabled:cursor-not-allowed"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* AI / Smart System Diagnostic Results */}
          {aiReport && (
            <div data-tour="ai-report-panel" className="bg-white rounded-2xl border border-indigo-200 shadow-sm overflow-hidden">
              <div className="px-5 py-4 bg-gradient-to-r from-indigo-50 to-purple-50 border-b border-indigo-100 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-5 h-5 text-indigo-600" />
                  <div>
                    <h3 className="text-sm font-bold text-indigo-950">
                      System Error &amp; Anomaly Report
                    </h3>
                    <p className="text-[11px] text-indigo-700">
                      Scan window: {formatAuditDateDisplay(aiReport.windowFrom)} – {formatAuditDateDisplay(aiReport.windowTo)} • {aiReport.checkedSkus.length} SKUs checked
                    </p>
                  </div>
                </div>
                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-semibold bg-white text-indigo-700 border border-indigo-200">
                  {aiReport.ai.provider === 'gemini'
                    ? `Gemini AI (${aiReport.ai.model || 'flash'})`
                    : aiReport.ai.provider === 'openai'
                    ? `OpenAI (${aiReport.ai.model || 'mini'})`
                    : 'Auto Smart Check'}
                </span>
              </div>

              <div className="p-5 space-y-4">
                <p className="text-sm text-gray-800 leading-relaxed font-medium">
                  {aiReport.ai.summary}
                </p>

                {aiReport.ai.note && (
                  <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 text-xs text-amber-800 flex items-start gap-2">
                    <Info className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                    <span>{aiReport.ai.note}</span>
                  </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-xl border border-gray-200 p-4 bg-gray-50/50 space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700">
                      Possible Causes
                    </h4>
                    <ul className="space-y-1.5 text-xs text-gray-700 list-disc pl-4">
                      {aiReport.ai.possibleCauses.map((cause, idx) => (
                        <li key={idx}>{cause}</li>
                      ))}
                    </ul>
                  </div>
                  <div className="rounded-xl border border-gray-200 p-4 bg-gray-50/50 space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-gray-700">
                      Recommended Checks
                    </h4>
                    <ul className="space-y-1.5 text-xs text-gray-700 list-disc pl-4">
                      {aiReport.ai.recommendedChecks.map((step, idx) => (
                        <li key={idx}>{step}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {aiReport.findings.length > 0 && (
                  <div className="space-y-2">
                    <h4 className="text-xs font-bold uppercase tracking-wider text-gray-600">
                      System Findings ({aiReport.findings.length})
                    </h4>
                    <div className="space-y-2 max-h-80 overflow-y-auto pr-1">
                      {aiReport.findings.map((f) => (
                        <div
                          key={f.id}
                          className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 ${
                            f.severity === 'high'
                              ? 'bg-red-50/70 border-red-200'
                              : f.severity === 'medium'
                              ? 'bg-amber-50/70 border-amber-200'
                              : 'bg-gray-50 border-gray-200'
                          }`}
                        >
                          <div className="space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`px-1.5 py-0.5 rounded font-bold uppercase text-[10px] ${
                                  f.severity === 'high'
                                    ? 'bg-red-200 text-red-900'
                                    : f.severity === 'medium'
                                    ? 'bg-amber-200 text-amber-900'
                                    : 'bg-gray-200 text-gray-800'
                                }`}
                              >
                                {f.severity === 'high' ? 'High' : f.severity === 'medium' ? 'Medium' : 'Info'}
                              </span>
                              <span className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-gray-200">
                                {f.sku}
                              </span>
                              <span className="font-bold text-gray-900">{f.title}</span>
                            </div>
                            <p className="text-gray-700">{f.description}</p>
                          </div>
                          {f.timestamp && (
                            <span className="text-[11px] text-gray-500 whitespace-nowrap">
                              {f.timestamp}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Checked By & Verified & Approved By Section (exact match to HIM-FRM-OP-003) */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Checked By */}
            <div data-tour="checked-by-card" className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <h3 className="text-base font-bold text-gray-900">Checked By:</h3>
                <button
                  type="button"
                  disabled={savingDefaultSlot === 'checked_by' || isLockedForUser}
                  onClick={() => handleSaveDefault('checked_by')}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 text-xs font-semibold transition disabled:opacity-50"
                >
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  {savingDefaultSlot === 'checked_by' ? 'Saving...' : 'Save as Default'}
                </button>
              </div>

              <SignaturePad
                label="Checked By"
                value={checkedBySignature}
                onChange={(url) => {
                  setCheckedBySignature(url);
                  setIsDirty(true);
                  setSavedBanner(null);
                }}
                disabled={isLockedForUser}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Name</label>
                  <input
                    type="text"
                    maxLength={255}
                    value={checkedByName}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setCheckedByName(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    placeholder="Checker name"
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Date (Auto, editable)</label>
                  <input
                    type="date"
                    value={checkedByDate}
                    disabled={isLockedForUser}
                    onChange={(e) => {
                      setCheckedByDate(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-blue-500 disabled:bg-gray-100"
                  />
                </div>
              </div>
            </div>

            {/* Verified & Approved By */}
            <div data-tour="verified-by-card" className="bg-white rounded-2xl border border-gray-200 p-5 shadow-sm space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-100 pb-3">
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-gray-900">Verified &amp; Approved By:</h3>
                  {!canApprove && (
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                      <Lock className="w-3 h-3" />
                      Admin/Dev
                    </span>
                  )}
                </div>
                {canApprove && !isLockedForUser && (
                  <button
                    type="button"
                    disabled={savingDefaultSlot === 'verified_by'}
                    onClick={() => handleSaveDefault('verified_by')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 text-xs font-semibold transition disabled:opacity-50"
                  >
                    <BookmarkCheck className="w-3.5 h-3.5" />
                    {savingDefaultSlot === 'verified_by' ? 'Saving...' : 'Save as Default'}
                  </button>
                )}
              </div>

              <SignaturePad
                label="Verified & Approved By"
                value={verifiedBySignature}
                onChange={(url) => {
                  setVerifiedBySignature(url);
                  if (url && !verifiedByDate) setVerifiedByDate(today);
                  setIsDirty(true);
                  setSavedBanner(null);
                }}
                disabled={!canApprove || isLockedForUser}
                disabledHint={isLockedForUser ? 'Locked after approval' : 'Authorized verifier only'}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Name</label>
                  <input
                    type="text"
                    maxLength={255}
                    value={verifiedByName}
                    disabled={!canApprove || isLockedForUser}
                    onChange={(e) => {
                      setVerifiedByName(e.target.value);
                      if (e.target.value && !verifiedByDate) setVerifiedByDate(today);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    placeholder={canApprove ? 'Approver name' : 'Filled by authorized verifier'}
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-100 disabled:text-gray-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs font-semibold text-gray-600">Date (Auto, editable)</label>
                  <input
                    type="date"
                    value={verifiedByDate}
                    disabled={!canApprove || isLockedForUser}
                    onChange={(e) => {
                      setVerifiedByDate(e.target.value);
                      setIsDirty(true);
                      setSavedBanner(null);
                    }}
                    className="w-full rounded-xl border border-gray-300 px-3 py-2 text-sm focus:ring-2 focus:ring-emerald-500 disabled:bg-gray-100 disabled:text-gray-500"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Action Bar */}
          <div className="sticky bottom-2 sm:bottom-3 z-20 bg-white/95 backdrop-blur rounded-2xl border border-gray-200 shadow-lg p-3 sm:p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-2.5 sm:gap-3">
            <div data-tour="action-bar-save" className="flex flex-wrap items-center gap-2">
              {isLockedForUser && (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs sm:text-sm font-semibold">
                  <Lock className="w-4 h-4" />
                  Locked (Verified &amp; Approved)
                </span>
              )}
              {!isLockedForUser && (
                <>
                  <button
                    type="button"
                    disabled={saving || items.length === 0}
                    onClick={() => handleSave('draft')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-gray-300 bg-white hover:bg-gray-50 text-gray-800 text-sm font-semibold transition disabled:opacity-60"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                    Save Draft
                  </button>
                  <button
                    type="button"
                    disabled={saving || items.length === 0}
                    onClick={() => handleSave('submitted')}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60"
                  >
                    {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                    Submit Audit
                  </button>
                </>
              )}
              {canApprove && !isLockedForUser && (
                <button
                  type="button"
                  disabled={saving || items.length === 0}
                  onClick={() => handleSave('approved')}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold shadow-sm transition disabled:opacity-60"
                >
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShieldCheck className="w-4 h-4" />}
                  Verify &amp; Approve
                </button>
              )}
            </div>

            <div data-tour="action-bar-export" className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={exportingPdf || items.length === 0}
                onClick={() => downloadPdfFor(buildCurrentSessionObject(), items)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {exportingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                Download PDF
              </button>
              <button
                type="button"
                disabled={sharingWa || items.length === 0}
                onClick={() => shareWhatsAppFor(buildCurrentSessionObject(), items)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-green-600 hover:bg-green-700 text-white text-sm font-semibold transition disabled:opacity-50"
              >
                {sharingWa ? <Loader2 className="w-4 h-4 animate-spin" /> : <Share2 className="w-4 h-4" />}
                Share to WhatsApp
              </button>
            </div>
          </div>
        </div>
      )}

      <StockCountGuide
        isOpen={showGuide}
        currentViewMode={viewMode}
        onRequestViewMode={(mode) => {
          setViewMode(mode);
          if (mode === 'history') loadHistory();
        }}
        onClose={handleCloseGuide}
        canApprove={canApprove}
        hasRemovedItems={removedItems.length > 0}
        hasAiReport={Boolean(aiReport)}
        hasSavedBanner={Boolean(savedBanner)}
      />
    </div>
  );
}
