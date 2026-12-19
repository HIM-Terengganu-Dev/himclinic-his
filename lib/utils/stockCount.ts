import { AnomalyReport, ManualInputUnit, StockCountItem, StockCountSession } from '@/types/stockCount';

/**
 * Exact form constants matching HIM-FRM-OP-003 (Stock Count Audit Form)
 */
export const STOCK_COUNT_FORM_META = {
  company: 'AXORA CLINIC SDN BHD',
  title: 'STOCK COUNT AUDIT FORM',
  docNo: 'HIM-FRM-OP-003',
  revision: '0.0',
  originDate: '01/01/2025',
  effectiveDate: '01/01/2025',
  copyright: 'COPYRIGHT HIM WELLNESS SDN BHD 2025',
  copyrightBody:
    'The contents of this document is owned by HIM WELLNESS SDN BHD and shall not be reproduced in part or whole except with the expressed written permission of the Company.',
};

/**
 * Special SKU counting notes carried directly from HIM-FRM-OP-003 PDF.
 */
export const SKU_AUDIT_NOTES: Record<string, string> = {
  'tad20/4tab': '(For no. of strips, sku unit x 2)',
};

/**
 * Strip-to-SKU conversion factors.
 * Tadigra 20mg (tad20/4tab): new brand has 4 strips (8 tabs) per box => 1 strip = 2 tabs,
 * while 1 SKU = 4 tabs = 2 strips. So manual strip count must be divided by 2.
 */
export const SKU_STRIPS_PER_UNIT: Record<string, number> = {
  'tad20/4tab': 2,
};

export function getStripsPerSku(sku: string): number | null {
  return SKU_STRIPS_PER_UNIT[sku] ?? null;
}

export function getSkuAuditNote(sku: string): string {
  return SKU_AUDIT_NOTES[sku] || '';
}

/**
 * Format numeric quantity cleanly without trailing .00 (e.g. 60 -> "60", 59.5 -> "59.5").
 */
export function formatQty(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return '';
  const rounded = Math.round(Number(val) * 100) / 100;
  return Number.isInteger(rounded) ? String(rounded) : String(rounded);
}

/**
 * Round to 2 decimal places safely to avoid floating-point artifacts.
 */
export function roundQty(val: number): number {
  return Math.round(val * 100) / 100;
}

/**
 * Normalize manual count given SKU, input unit ('sku' | 'strips'), and raw count.
 * Server and client share this exact formula for zero drift.
 */
export function normalizeManualCount(params: {
  sku: string;
  inputUnit?: ManualInputUnit;
  rawCount: number | null | undefined;
}): {
  manualInputUnit: ManualInputUnit;
  manualRawCount: number | null;
  manualQuantity: number | null;
} {
  const factor = getStripsPerSku(params.sku);
  const unit: ManualInputUnit =
    factor && params.inputUnit === 'strips' ? 'strips' : 'sku';

  if (params.rawCount === null || params.rawCount === undefined || !Number.isFinite(Number(params.rawCount))) {
    return { manualInputUnit: unit, manualRawCount: null, manualQuantity: null };
  }

  const cleanRaw = Math.max(0, Number(params.rawCount));
  if (factor && unit === 'strips') {
    const rawInt = Math.floor(cleanRaw); // strips are whole counts
    return {
      manualInputUnit: 'strips',
      manualRawCount: rawInt,
      manualQuantity: roundQty(rawInt / factor),
    };
  }

  if (factor) {
    // Allow .5 SKU increments directly when staff enters SKU units for strip-convertible SKUs
    const rounded = roundQty(cleanRaw);
    return {
      manualInputUnit: 'sku',
      manualRawCount: rounded,
      manualQuantity: rounded,
    };
  }

  const intQty = Math.floor(cleanRaw);
  return {
    manualInputUnit: 'sku',
    manualRawCount: intQty,
    manualQuantity: intQty,
  };
}

/**
 * Today's date in YYYY-MM-DD under Asia/Kuala_Lumpur (GMT+8).
 */
export function getTodayDateGMT8(): string {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kuala_Lumpur',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  return formatter.format(new Date());
}

/**
 * Validate strict YYYY-MM-DD calendar date string.
 */
export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

/**
 * Format YYYY-MM-DD -> DD/MM/YYYY for PDF & WhatsApp display.
 */
export function formatAuditDateDisplay(isoDate: string | null | undefined): string {
  if (!isoDate) return '';
  const match = String(isoDate).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return String(isoDate);
  const [, y, m, d] = match;
  return `${d}/${m}/${y}`;
}

/**
 * Compute end-of-day cutoff timestamp in GMT+8 for a given YYYY-MM-DD.
 */
export function toEndOfDayGMT8Iso(isoDate: string): string {
  return `${isoDate}T23:59:59.999+08:00`;
}

/**
 * Sanitize & validate signature data URL.
 * Only PNG/JPEG base64 images up to ~450KB encoded string are accepted.
 */
export const MAX_SIGNATURE_DATA_URL_LENGTH = 450_000;

export function validateSignatureDataUrl(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string') {
    throw new Error('Format tandatangan tidak sah.');
  }
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^data:image\/(png|jpeg|jpg);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    throw new Error('Tandatangan mesti dalam format gambar PNG atau JPEG.');
  }
  if (trimmed.length > MAX_SIGNATURE_DATA_URL_LENGTH) {
    throw new Error('Saiz gambar tandatangan terlalu besar (had maksimum ~300KB).');
  }
  return trimmed;
}

/**
 * Normalize short text field safely.
 */
export function sanitizeText(value: unknown, maxLen = 255): string {
  if (value === null || value === undefined) return '';
  return String(value).trim().slice(0, maxLen);
}

/**
 * Compute safe summary stats for a list of items.
 */
export function computeStockCountSummary(items: StockCountItem[]) {
  let countedSkus = 0;
  let tallySkus = 0;
  let mismatchedSkus = 0;
  let pendingSkus = 0;
  let damageCount = 0;
  let missingCount = 0;
  let recountedCount = 0;

  for (const item of items) {
    if (item.manualQuantity === null || item.manualQuantity === undefined) {
      pendingSkus += 1;
    } else {
      countedSkus += 1;
      const diff = item.manualQuantity - item.systemQuantity;
      if (diff === 0) tallySkus += 1;
      else mismatchedSkus += 1;
    }
    if (item.remarkDamage?.trim()) damageCount += 1;
    if (item.remarkMissing?.trim()) missingCount += 1;
    if (item.remarkRecounted?.trim()) recountedCount += 1;
  }

  return {
    totalSkus: items.length,
    countedSkus,
    tallySkus,
    mismatchedSkus,
    pendingSkus,
    damageCount,
    missingCount,
    recountedCount,
  };
}

/**
 * Build a crisp Bahasa Melayu WhatsApp summary message for sharing alongside the PDF.
 */
export function buildWhatsAppSummaryMessage(
  session: Pick<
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
  items: StockCountItem[]
): string {
  const stats = computeStockCountSummary(items);
  const mismatched = items.filter(
    (it) => it.manualQuantity !== null && it.manualQuantity - it.systemQuantity !== 0
  );

  const lines: string[] = [
    `*STOCK COUNT AUDIT (${session.docNo || 'HIM-FRM-OP-003'})*`,
    `Tarikh Audit: ${formatAuditDateDisplay(session.auditDate)}`,
    `Lokasi: ${session.location || '-'}`,
    `Auditor: ${session.auditorName || '-'}`,
  ];

  if (session.copyNo) {
    lines.push(`Copy No.: ${session.copyNo}`);
  }

  lines.push(
    `Status: ${session.status === 'approved' ? 'Verified & Approved' : session.status === 'submitted' ? 'Submitted' : 'Draft'}`,
    '',
    `*Ringkasan Kiraan:*`,
    `• Jumlah SKU: ${stats.totalSkus}`,
    `• Sudah dikira: ${stats.countedSkus} (Tally: ${stats.tallySkus} | Lari: ${stats.mismatchedSkus})`,
    `• Belum dikira: ${stats.pendingSkus}`,
    `• Remarks — Damage: ${stats.damageCount} | Missing: ${stats.missingCount} | Recounted: ${stats.recountedCount}`
  );

  if (mismatched.length > 0) {
    lines.push('', `*Item Tidak Tally (${mismatched.length}):*`);
    mismatched.slice(0, 15).forEach((item) => {
      const diff = roundQty((item.manualQuantity ?? 0) - item.systemQuantity);
      const diffLabel = diff > 0 ? `+${formatQty(diff)}` : `${formatQty(diff)}`;
      const stripNote =
        item.manualInputUnit === 'strips' &&
        item.manualRawCount !== null &&
        item.manualRawCount !== undefined &&
        getStripsPerSku(item.sku)
          ? ` (${formatQty(item.manualRawCount)} strips / ${getStripsPerSku(item.sku)})`
          : '';
      const tags: string[] = [];
      if (item.remarkDamage?.trim()) tags.push(`Damage: ${item.remarkDamage.trim()}`);
      if (item.remarkMissing?.trim()) tags.push(`Missing: ${item.remarkMissing.trim()}`);
      if (item.remarkRecounted?.trim()) tags.push(`Recounted: ${item.remarkRecounted.trim()}`);
      lines.push(
        `• ${item.skuName} (${item.sku}): Sistem ${formatQty(item.systemQuantity)} vs Manual ${formatQty(item.manualQuantity)}${stripNote} (${diffLabel})${tags.length ? ` [${tags.join(', ')}]` : ''}`
      );
    });
    if (mismatched.length > 15) {
      lines.push(`...dan ${mismatched.length - 15} lagi item (rujuk PDF).`);
    }
  } else if (stats.countedSkus > 0) {
    lines.push('', `Semua ${stats.countedSkus} item yang dikira *TALLY* dengan sistem.`);
  }

  if (session.checkedByName || session.verifiedByName) {
    lines.push('');
    if (session.checkedByName) lines.push(`Checked By: ${session.checkedByName}`);
    if (session.verifiedByName) lines.push(`Verified & Approved By: ${session.verifiedByName}`);
  }

  lines.push('', `Sila rujuk fail PDF rasmi ${session.docNo || 'HIM-FRM-OP-003'} yang dilampirkan.`);
  return lines.join('\n');
}

export function getPdfFilename(auditDate: string, location?: string): string {
  const safeDate = isValidIsoDate(auditDate) ? auditDate : getTodayDateGMT8();
  const safeLoc = (location || '')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 24);
  return safeLoc
    ? `HIM-FRM-OP-003_Stock-Count_${safeDate}_${safeLoc}.pdf`
    : `HIM-FRM-OP-003_Stock-Count_${safeDate}.pdf`;
}

/**
 * Mask common accidental PII patterns (emails, phone numbers, long numeric IDs)
 * before sending any text snippet to an external AI provider.
 */
export function maskPotentialPii(text: string | null | undefined): string {
  if (!text) return '';
  return String(text)
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/(?:\+?60|0)[\s-]?1\d(?:[\s-]?\d){7,9}/g, '[phone]')
    .replace(/\b\d{6}[-]?\d{2}[-]?\d{4}\b/g, '[id]')
    .replace(/\b\d{9,12}\b/g, '[num]');
}

/**
 * Safely validate an AnomalyReport payload before persisting to JSONB so malformed
 * objects can never crash the UI when a saved session is reopened.
 */
export function sanitizeAiAnalysis(value: unknown): AnomalyReport | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const v = value as Record<string, any>;
  if (!v.ai || typeof v.ai !== 'object') return null;
  const provider =
    v.ai.provider === 'gemini' || v.ai.provider === 'openai' ? v.ai.provider : 'rules-only';

  const findings = Array.isArray(v.findings)
    ? v.findings
        .filter((f: any) => f && typeof f === 'object')
        .slice(0, 100)
        .map((f: any, idx: number) => ({
          id: sanitizeText(f.id || `finding-${idx}`, 120),
          severity:
            f.severity === 'high' || f.severity === 'medium' ? f.severity : ('low' as const),
          category: [
            'duplicate_tx',
            'failed_webhook',
            'stuck_order',
            'manual_adjustment',
            'negative_stock',
            'processing_drift',
          ].includes(f.category)
            ? f.category
            : ('manual_adjustment' as const),
          sku: sanitizeText(f.sku, 255),
          title: sanitizeText(f.title, 200),
          description: sanitizeText(f.description, 500),
          orderId:
            f.orderId !== null && f.orderId !== undefined && f.orderId !== '' && Number.isFinite(Number(f.orderId))
              ? Number(f.orderId)
              : null,
          txId:
            f.txId !== null && f.txId !== undefined && f.txId !== '' && Number.isFinite(Number(f.txId))
              ? Number(f.txId)
              : null,
          quantity:
            f.quantity !== null && f.quantity !== undefined && f.quantity !== '' && Number.isFinite(Number(f.quantity))
              ? Number(f.quantity)
              : null,
          timestamp: f.timestamp ? sanitizeText(f.timestamp, 80) : null,
        }))
    : [];

  return {
    checkedAt: sanitizeText(v.checkedAt, 80) || new Date().toISOString(),
    auditDate: isValidIsoDate(v.auditDate) ? v.auditDate : getTodayDateGMT8(),
    windowFrom: isValidIsoDate(v.windowFrom) ? v.windowFrom : getTodayDateGMT8(),
    windowTo: isValidIsoDate(v.windowTo) ? v.windowTo : getTodayDateGMT8(),
    checkedSkus: Array.isArray(v.checkedSkus)
      ? v.checkedSkus.map((s: any) => sanitizeText(s, 255)).filter(Boolean).slice(0, 200)
      : [],
    mismatchedCount: Number.isFinite(Number(v.mismatchedCount)) ? Number(v.mismatchedCount) : 0,
    findings,
    ai: {
      provider,
      model: v.ai.model ? sanitizeText(v.ai.model, 80) : undefined,
      summary: sanitizeText(v.ai.summary, 1000),
      possibleCauses: Array.isArray(v.ai.possibleCauses)
        ? v.ai.possibleCauses.map((s: any) => sanitizeText(s, 500)).filter(Boolean).slice(0, 15)
        : [],
      recommendedChecks: Array.isArray(v.ai.recommendedChecks)
        ? v.ai.recommendedChecks.map((s: any) => sanitizeText(s, 500)).filter(Boolean).slice(0, 15)
        : [],
      note: v.ai.note ? sanitizeText(v.ai.note, 500) : undefined,
    },
  };
}
