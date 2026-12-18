import type { InventorySizeEntry, InventoryVariant } from '@/lib/costing';

export interface PendingRestockPayload {
  qty: number;
  unit_cost: number;
  targetBatchId: string;
}

export interface InventoryItemFormValues {
  id?: string;
  name: string;
  unitType: 'pieces' | 'other';
  unit: string;
  price: number;
  stock: number;
  threshold: number;
  hasSizes: boolean;
  sizes?: Record<string, InventorySizeEntry>;
  type: string;
  brand: string;
  color: string;
  has_colors: boolean;
  has_sizes: boolean;
  variants: InventoryVariant[] | null;
  barcode: string;
  purchase_price: number | null;
  selling_gst_applied: boolean;
  selling_gst_pct: number;
  selling_base_price: number | null;
  purchase_gst_applied: boolean;
  purchase_gst_pct: number;
  purchase_base_price: number | null;
  costing_method: 'wac';
  batch_id: string | null;
  pendingRestock?: PendingRestockPayload | null;
}

export interface QuickBatchResult {
  id: string;
  batch_id: string;
  date: string;
  label: string;
}
