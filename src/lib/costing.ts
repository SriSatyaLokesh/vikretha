export interface InventoryVariant {
  color?: string;
  size?: string;
  barcode?: string;
  stock?: number;
  price?: number;
  purchase_price?: number;
  [key: string]: unknown;
}

export interface InventorySizeEntry {
  stock?: number;
  price?: number;
  purchase_price?: number;
  barcode?: string;
  [key: string]: unknown;
}

export interface InventoryItemRecord {
  id: string;
  name?: string;
  barcode?: string;
  has_colors?: boolean;
  variants?: InventoryVariant[];
  hasSizes?: boolean;
  sizes?: Record<string, InventorySizeEntry>;
  stock?: number;
  price?: number;
  purchase_price?: number;
  [key: string]: unknown;
}

export interface BarcodeLookupMatch {
  item: InventoryItemRecord;
  variant: InventoryVariant | InventorySizeEntry | null;
  sizeKey?: string;
  variantType?: 'color_variant' | 'size_variant';
}

export interface BatchItemEntry {
  item_id?: string;
  size_key?: string | null;
  qty_bought?: number;
  qty_sold?: number;
  qty_remaining?: number;
  unit_cost?: number;
  selling_price_at_purchase?: number;
  realized_revenue?: number;
  realized_profit?: number;
  [key: string]: unknown;
}

export interface PurchaseBatchRecord {
  id: string;
  batch_id?: string;
  date?: string;
  status?: 'open' | 'sold_out' | string;
  sold_qty?: number;
  realized_revenue?: number;
  realized_cogs?: number;
  realized_profit?: number;
  created_at?: { toMillis?: () => number; seconds?: number } | null;
  items?: BatchItemEntry[];
  [key: string]: unknown;
}

export interface BatchAllocation {
  batch_doc_id: string;
  batch_id: string;
  qty: number;
  unit_cost: number;
  revenue: number;
  cogs: number;
  profit: number;
}

export function applyGst(baseAmount: number, gstPct: number): number {
  const base = Number(baseAmount) || 0;
  const pct = Number(gstPct) || 0;
  if (base <= 0 || pct <= 0) return Math.round(base * 100) / 100;
  return Math.round(base * (1 + pct / 100) * 100) / 100;
}

export function computeWAC(
  currentStock: number,
  currentCost: number,
  addedQty: number,
  newBatchCost: number,
): number {
  const stock = Number(currentStock) || 0;
  const cost = Number(currentCost) || 0;
  const addQty = Number(addedQty) || 0;
  const addCost = Number(newBatchCost) || 0;

  if (addQty <= 0) return Math.round(cost * 100) / 100;
  if (stock <= 0 || cost <= 0) {
    return Math.round(addCost * 100) / 100;
  }

  const blendedUnitCost = (stock * cost + addQty * addCost) / (stock + addQty);
  return Math.round(blendedUnitCost * 100) / 100;
}

export function recomputeWACOnBatchRemoval({
  currentStock,
  currentCost,
  removedQty,
  removedUnitCost,
  remainingBatchEntries = [],
}: {
  currentStock: number;
  currentCost: number;
  removedQty: number;
  removedUnitCost: number;
  remainingBatchEntries?: Array<{ qty_remaining: number; unit_cost: number }>;
}): number {
  const curStock = Number(currentStock) || 0;
  const curCost = Number(currentCost) || 0;
  const remQty = Math.max(0, Number(removedQty) || 0);
  const remCost = Number(removedUnitCost) || 0;
  const newStock = Math.max(0, curStock - remQty);

  if (newStock <= 0 || remQty <= 0) {
    return Math.round(curCost * 100) / 100;
  }

  let sumQty = 0;
  let sumVal = 0;
  for (const entry of remainingBatchEntries) {
    const q = Math.max(0, Number(entry.qty_remaining) || 0);
    const c = Number(entry.unit_cost) || 0;
    if (q > 0) {
      sumQty += q;
      sumVal += q * c;
    }
  }

  if (sumQty > 0 && sumQty >= newStock) {
    return Math.round((sumVal / sumQty) * 100) / 100;
  }

  const remainingVal = curStock * curCost - remQty * remCost;
  if (remainingVal <= 0) {
    return sumQty > 0 ? Math.round((sumVal / sumQty) * 100) / 100 : 0;
  }
  return Math.round((remainingVal / newStock) * 100) / 100;
}

export function calculateUnitMargin(
  sellingPrice: number,
  purchasePrice: number,
): { profit: number; marginPct: number } {
  const sp = Number(sellingPrice) || 0;
  const pp = Number(purchasePrice) || 0;
  const profit = Math.round((sp - pp) * 100) / 100;
  const marginPct = sp > 0 ? Math.round((profit / sp) * 100 * 10) / 10 : 0;
  return { profit, marginPct };
}

export function calculateSaleFinancials(
  cartItems: Array<{ qty?: number; quantity?: number; purchase_price?: number }>,
  totalSaleAmount: number,
): { cogs: number; gross_profit: number; profit_margin_pct: number } {
  const total = Number(totalSaleAmount) || 0;
  if (!Array.isArray(cartItems) || cartItems.length === 0) {
    return { cogs: 0, gross_profit: total, profit_margin_pct: total > 0 ? 100 : 0 };
  }

  const cogsRaw = cartItems.reduce((acc, item) => {
    const qty = Number(item.qty ?? item.quantity ?? 0);
    const purchasePrice = Number(item.purchase_price || 0);
    return acc + qty * purchasePrice;
  }, 0);

  const cogs = Math.round(cogsRaw * 100) / 100;
  const grossProfit = Math.round((total - cogs) * 100) / 100;
  const profitMarginPct = total > 0 ? Math.round((grossProfit / total) * 100 * 100) / 100 : 0;

  return {
    cogs,
    gross_profit: grossProfit,
    profit_margin_pct: profitMarginPct,
  };
}

export function findItemByBarcode(
  inventory: InventoryItemRecord[],
  barcode: string,
): BarcodeLookupMatch | null {
  if (!barcode || !Array.isArray(inventory)) return null;
  const code = String(barcode).trim();
  if (!code) return null;

  for (const item of inventory) {
    if (item.barcode && String(item.barcode).trim() === code) {
      return { item, variant: null };
    }
    if (item.has_colors && Array.isArray(item.variants)) {
      const matchedVariant = item.variants.find((v) => v.barcode && String(v.barcode).trim() === code);
      if (matchedVariant) {
        return { item, variant: matchedVariant, variantType: 'color_variant' };
      }
    }
    if (item.hasSizes && item.sizes && typeof item.sizes === 'object') {
      for (const [key, sizeObj] of Object.entries(item.sizes)) {
        if (sizeObj && sizeObj.barcode && String(sizeObj.barcode).trim() === code) {
          return { item, variant: sizeObj, sizeKey: key, variantType: 'size_variant' };
        }
      }
    }
  }

  return null;
}

export function isBarcodeDuplicate(
  inventory: InventoryItemRecord[],
  barcode: string,
  currentItemId: string | null = null,
): boolean {
  if (!barcode || !Array.isArray(inventory)) return false;
  const code = String(barcode).trim();
  if (!code) return false;

  for (const it of inventory) {
    if (currentItemId && it.id === currentItemId) continue;
    if (it.barcode && String(it.barcode).trim() === code) return true;
    if (it.has_colors && Array.isArray(it.variants)) {
      if (it.variants.some((v) => v.barcode && String(v.barcode).trim() === code)) return true;
    }
    if (it.hasSizes && it.sizes && typeof it.sizes === 'object') {
      if (Object.values(it.sizes).some((s) => s && s.barcode && String(s.barcode).trim() === code)) {
        return true;
      }
    }
  }

  return false;
}

export class WACCostingStrategy {
  calculateRestockCost(currentStock: number, currentCost: number, addedQty: number, newBatchCost: number): number {
    return computeWAC(currentStock, currentCost, addedQty, newBatchCost);
  }

  resolveSaleCOGS(
    cartItems: Array<{ qty?: number; quantity?: number; purchase_price?: number }>,
    totalSaleAmount: number,
  ) {
    return calculateSaleFinancials(cartItems, totalSaleAmount);
  }
}

const STRATEGIES: Record<string, WACCostingStrategy> = {
  wac: new WACCostingStrategy(),
};

export function getCostingStrategy(method = 'wac'): WACCostingStrategy {
  return STRATEGIES[method] || STRATEGIES.wac;
}

export function computeBatchTotals(items: BatchItemEntry[]): {
  total_qty: number;
  total_cost: number;
  projected_revenue: number;
  projected_profit: number;
} {
  if (!Array.isArray(items) || items.length === 0) {
    return { total_qty: 0, total_cost: 0, projected_revenue: 0, projected_profit: 0 };
  }

  let totalQty = 0;
  let totalCost = 0;
  let projectedRev = 0;

  for (const it of items) {
    const qty = Number(it.qty_bought || 0);
    const unitCost = Number(it.unit_cost || 0);
    const sellPrice = Number(it.selling_price_at_purchase || 0);
    if (qty <= 0) continue;
    totalQty += qty;
    totalCost += qty * unitCost;
    projectedRev += qty * sellPrice;
  }

  totalCost = Math.round(totalCost * 100) / 100;
  projectedRev = Math.round(projectedRev * 100) / 100;
  const projectedProfit = Math.round((projectedRev - totalCost) * 100) / 100;

  return {
    total_qty: totalQty,
    total_cost: totalCost,
    projected_revenue: projectedRev,
    projected_profit: projectedProfit,
  };
}

export function allocateSaleToBatches(
  openBatches: PurchaseBatchRecord[],
  itemId: string,
  sizeKey: string | null,
  qtyToSell: number,
  effectiveUnitSellPrice: number,
): { allocations: BatchAllocation[]; updatedBatches: Map<string, PurchaseBatchRecord> } {
  const allocations: BatchAllocation[] = [];
  const updatedBatches = new Map<string, PurchaseBatchRecord>();
  let remainingToAllocate = Number(qtyToSell || 0);

  if (!itemId || remainingToAllocate <= 0 || !Array.isArray(openBatches) || openBatches.length === 0) {
    return { allocations, updatedBatches };
  }

  const normSize = sizeKey || null;
  const sorted = [...openBatches].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return da.localeCompare(db);
    const ta = a.created_at?.toMillis ? a.created_at.toMillis() : a.created_at?.seconds ? a.created_at.seconds * 1000 : 0;
    const tb = b.created_at?.toMillis ? b.created_at.toMillis() : b.created_at?.seconds ? b.created_at.seconds * 1000 : 0;
    return ta - tb;
  });

  for (const batch of sorted) {
    if (remainingToAllocate <= 0) break;
    if (!Array.isArray(batch.items)) continue;

    const working: PurchaseBatchRecord = updatedBatches.get(batch.id) || {
      ...batch,
      items: batch.items.map((it) => ({ ...it })),
    };

    let touched = false;
    for (const bItem of working.items || []) {
      if (remainingToAllocate <= 0) break;
      const bSize = bItem.size_key || null;
      if (bItem.item_id !== itemId || bSize !== normSize) continue;

      const avail = Number(
        bItem.qty_remaining != null ? bItem.qty_remaining : Number(bItem.qty_bought || 0) - Number(bItem.qty_sold || 0),
      );
      if (avail <= 0) continue;

      const take = Math.min(avail, remainingToAllocate);
      const unitCost = Number(bItem.unit_cost || 0);
      const rev = Math.round(take * Number(effectiveUnitSellPrice || 0) * 100) / 100;
      const cogs = Math.round(take * unitCost * 100) / 100;
      const profit = Math.round((rev - cogs) * 100) / 100;

      bItem.qty_sold = Number(bItem.qty_sold || 0) + take;
      bItem.qty_remaining = Math.max(0, avail - take);
      bItem.realized_revenue = Math.round((Number(bItem.realized_revenue || 0) + rev) * 100) / 100;
      bItem.realized_profit = Math.round((Number(bItem.realized_profit || 0) + profit) * 100) / 100;

      working.sold_qty = Number(working.sold_qty || 0) + take;
      working.realized_revenue = Math.round((Number(working.realized_revenue || 0) + rev) * 100) / 100;
      working.realized_cogs = Math.round((Number(working.realized_cogs || 0) + cogs) * 100) / 100;
      working.realized_profit = Math.round((Number(working.realized_profit || 0) + profit) * 100) / 100;

      allocations.push({
        batch_doc_id: batch.id,
        batch_id: batch.batch_id || batch.id,
        qty: take,
        unit_cost: unitCost,
        revenue: rev,
        cogs,
        profit,
      });

      remainingToAllocate -= take;
      touched = true;
    }

    if (touched) {
      const allSoldOut = (working.items || []).every((it) => Number(it.qty_remaining || 0) <= 0);
      working.status = allSoldOut ? 'sold_out' : 'open';
      updatedBatches.set(batch.id, working);
    }
  }

  return { allocations, updatedBatches };
}
