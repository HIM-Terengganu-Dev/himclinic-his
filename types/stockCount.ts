export type StockCountStatus = 'draft' | 'submitted' | 'approved';

export type ManualInputUnit = 'sku' | 'strips';

export type StockCountDefaultSlot = 'checked_by' | 'verified_by' | 'general';

export interface StockCountSnapshotRow {
  singleSkuId: number;
  sku: string;
  skuName: string;
  skuNote: string;
  systemQuantity: number;
  hasHistoryOnDate: boolean;
  lastTxAt: string | null;
}

export interface StockCountItem {
  id?: number;
  sessionId?: number;
  singleSkuId: number | null;
  sku: string;
  skuName: string;
  skuNote: string;
  systemQuantity: number;
  manualQuantity: number | null;
  manualInputUnit?: ManualInputUnit;
  manualRawCount?: number | null;
  difference: number | null;
  remarkDamage: string;
  remarkMissing: string;
  remarkRecounted: string;
  sortOrder: number;
  hasHistoryOnDate: boolean;
}

export interface AnomalyFinding {
  id: string;
  severity: 'high' | 'medium' | 'low';
  category:
    | 'duplicate_tx'
    | 'failed_webhook'
    | 'stuck_order'
    | 'manual_adjustment'
    | 'negative_stock'
    | 'processing_drift';
  sku: string;
  title: string;
  description: string;
  orderId?: number | null;
  txId?: number | null;
  quantity?: number | null;
  timestamp?: string | null;
}

export interface AnomalyAiNarrative {
  provider: 'gemini' | 'openai' | 'rules-only';
  model?: string;
  summary: string;
  possibleCauses: string[];
  recommendedChecks: string[];
  note?: string;
}

export interface AnomalyReport {
  checkedAt: string;
  auditDate: string;
  windowFrom: string;
  windowTo: string;
  checkedSkus: string[];
  mismatchedCount: number;
  findings: AnomalyFinding[];
  ai: AnomalyAiNarrative;
}

export interface StockCountSession {
  id: number;
  docNo: string;
  revision: string;
  originDate: string;
  effectiveDate: string;
  copyNo: string;
  auditDate: string; // YYYY-MM-DD
  auditorName: string;
  location: string;
  status: StockCountStatus;
  totalSkus: number;
  countedSkus: number;
  mismatchedSkus: number;
  checkedByName: string;
  checkedBySignature: string | null;
  checkedByDate: string | null; // YYYY-MM-DD
  checkedByUserId: number | null;
  verifiedByName: string;
  verifiedBySignature: string | null;
  verifiedByDate: string | null; // YYYY-MM-DD
  verifiedByUserId: number | null;
  aiAnalysis: AnomalyReport | null;
  createdBy: number | null;
  createdByName?: string | null;
  createdAt: string;
  updatedBy: number | null;
  updatedByName?: string | null;
  updatedAt: string;
  items?: StockCountItem[];
}

export interface StockCountDefaults {
  checkedBy: {
    name: string;
    signature: string | null;
    updatedAt: string | null;
  };
  verifiedBy: {
    name: string;
    signature: string | null;
    updatedAt: string | null;
  };
  general: {
    location: string;
    auditorName: string;
    updatedAt: string | null;
  };
}
