export type V2StockStatus = 'out' | 'low' | 'healthy';

export interface V2BatchInfo {
  batchId: string | null;
  expiredDate: string;
  quantity: number;
}

export interface V2SingleSkuItem {
  id?: number;
  sku: string;
  name: string;
  inWarehouse: number;
  availableForPurchase: number;
  processing: number;
  pendingConsult: number;
  pendingReview: number;
  backOrder: number;
  lowStockThreshold: number;
  status: V2StockStatus;
  batches: V2BatchInfo[];
}

export interface V2ComboItem {
  sku: string;
  name: string;
  maxAvailable: number;
  limitingSku?: string;
}

export interface V2InventoryResponse {
  success: boolean;
  singleSkus?: Record<string, number>;
  inWarehouseStock?: Record<string, number>;
  availableForPurchaseStock?: Record<string, number>;
  processingStock?: Record<string, number>;
  pendingConsultStock?: Record<string, number>;
  pendingReviewStock?: Record<string, number>;
  backOrderStock?: Record<string, number>;
  pendingStock?: Record<string, number>;
  comboAvailability?: Array<{
    sku: string;
    name: string;
    maxAvailable: number;
    limitingComponent?: string;
    components?: Array<{
      sku: string;
      name?: string;
      required: number;
      available: number;
      maxCombos: number;
    }>;
  }>;
  singleSkuList?: Array<{
    id?: number;
    sku: string;
    name: string;
    low_stock_threshold?: number | null;
    batches?: V2BatchInfo[];
  }>;
}

export interface V2NavItem {
  id: string;
  label: string;
  href?: string;
  comingSoon?: boolean;
  phaseNote?: string;
}
