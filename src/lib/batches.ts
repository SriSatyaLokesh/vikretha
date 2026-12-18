import {
  doc,
  getDoc,
  increment,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import {
  computeBatchTotals,
  computeWAC,
  getInventoryStockTotal,
  type BatchItemEntry,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import { getFirebaseDb } from '@/lib/firebase';

export interface BatchEntryInput {
  item_id: string;
  name: string;
  size_key?: string | null;
  qty_bought: number;
  unit_cost: number;
  selling_price_at_purchase?: number;
}

export interface CreatePurchaseBatchParams {
  shopId: string;
  userEmail?: string | null;
  date?: string;
  label?: string;
  entries?: BatchEntryInput[];
  inventoryItems?: InventoryItemRecord[];
  skipInventoryUpdate?: boolean;
}

export interface CreatedPurchaseBatch {
  id: string;
  batch_id: string;
  date: string;
  label: string;
  status: 'open' | 'sold_out';
  items: BatchItemEntry[];
  totals: ReturnType<typeof computeBatchTotals>;
}

/**
 * Create a new purchase batch document in Firestore, optionally updating
 * inventory stock + cumulative WAC and incrementing daily_summary batch metrics.
 */
export async function createPurchaseBatch({
  shopId,
  userEmail = null,
  date,
  label = '',
  entries = [],
  inventoryItems = [],
  skipInventoryUpdate = false,
}: CreatePurchaseBatchParams): Promise<CreatedPurchaseBatch> {
  const db = getFirebaseDb();
  const batchDate = date || new Date().toISOString().slice(0, 10);
  const cleanDate = batchDate.replace(/-/g, '');
  const batchId = `BATCH-${cleanDate}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const cleanLabel = String(label || '').trim();

  const batchItems: BatchItemEntry[] = entries
    .filter((e) => Number(e.qty_bought || 0) > 0)
    .map((e) => {
      const qty = Number(e.qty_bought || 0);
      const unitCost = Math.round(Number(e.unit_cost || 0) * 100) / 100;
      const lineCost = Math.round(qty * unitCost * 100) / 100;
      return {
        item_id: e.item_id,
        name: e.name,
        size_key: e.size_key || null,
        qty_bought: qty,
        qty_sold: 0,
        qty_remaining: qty,
        unit_cost: unitCost,
        line_cost: lineCost,
        selling_price_at_purchase: Math.round(Number(e.selling_price_at_purchase || 0) * 100) / 100,
        realized_revenue: 0,
        realized_profit: 0,
      };
    });

  const totals = computeBatchTotals(batchItems);
  const wb = writeBatch(db);

  wb.set(doc(db, 'shops', shopId, 'batches', batchId), {
    batch_id: batchId,
    date: batchDate,
    label: cleanLabel,
    status: 'open',
    total_cost: totals.total_cost,
    projected_revenue: totals.projected_revenue,
    projected_profit: totals.projected_profit,
    realized_revenue: 0,
    realized_cogs: 0,
    realized_profit: 0,
    total_qty: totals.total_qty,
    sold_qty: 0,
    items: batchItems,
    created_by: userEmail ?? null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp(),
  });

  if (!skipInventoryUpdate && batchItems.length > 0) {
    const byItem = new Map<string, BatchItemEntry[]>();
    for (const entry of batchItems) {
      if (!entry.item_id) continue;
      const list = byItem.get(entry.item_id) || [];
      list.push(entry);
      byItem.set(entry.item_id, list);
    }

    for (const [itemId, itemEntries] of byItem.entries()) {
      const invItem = inventoryItems.find((it) => it.id === itemId);
      if (!invItem) continue;
      const invRef = doc(db, 'shops', shopId, 'inventory', itemId);

      let runningStock = getInventoryStockTotal(invItem);
      let runningCost = Number(invItem.purchase_price || 0);
      const updates: Record<string, unknown> = {};

      for (const entry of itemEntries) {
        const q = Number(entry.qty_bought || 0);
        runningCost = computeWAC(runningStock, runningCost, q, Number(entry.unit_cost || 0));
        runningStock += q;
        if (entry.size_key) {
          updates[`sizes.${entry.size_key}.stock`] = increment(q);
        }
      }

      const totalAdded = itemEntries.reduce((s, x) => s + Number(x.qty_bought || 0), 0);
      updates.stock = increment(totalAdded);
      updates.purchase_price = runningCost;
      updates.updated_at = serverTimestamp();
      wb.update(invRef, updates);
    }
  }

  if (totals.total_cost > 0 || !skipInventoryUpdate) {
    wb.set(
      doc(db, 'shops', shopId, 'daily_summary', batchDate),
      {
        date: batchDate,
        batch_cost: increment(totals.total_cost),
        batch_count: increment(1),
        last_updated: serverTimestamp(),
      },
      { merge: true },
    );
  }

  await wb.commit();
  return {
    id: batchId,
    batch_id: batchId,
    date: batchDate,
    label: cleanLabel,
    status: 'open',
    items: batchItems,
    totals,
  };
}

export interface AppendItemsToBatchParams {
  shopId: string;
  batchId: string;
  newEntries: BatchEntryInput[];
  existingBatch?: PurchaseBatchRecord | null;
}

/**
 * Append or merge item entries into an existing purchase batch, recomputing
 * batch totals, ensuring status is 'open', and incrementing daily_summary.batch_cost.
 */
export async function appendItemsToBatch({
  shopId,
  batchId,
  newEntries,
  existingBatch = null,
}: AppendItemsToBatchParams): Promise<void> {
  if (!batchId || !Array.isArray(newEntries) || newEntries.length === 0) return;
  const db = getFirebaseDb();
  const batchRef = doc(db, 'shops', shopId, 'batches', batchId);

  let batchDoc = existingBatch;
  if (!batchDoc) {
    const snap = await getDoc(batchRef);
    if (!snap.exists()) return;
    batchDoc = { id: snap.id, ...(snap.data() as Record<string, unknown>) } as PurchaseBatchRecord;
  }

  const existingItems: BatchItemEntry[] = Array.isArray(batchDoc.items)
    ? batchDoc.items.map((it) => ({ ...it }))
    : [];
  let addedCost = 0;

  for (const e of newEntries) {
    const qty = Number(e.qty_bought || 0);
    if (qty <= 0) continue;
    const unitCost = Math.round(Number(e.unit_cost || 0) * 100) / 100;
    const lineCost = Math.round(qty * unitCost * 100) / 100;
    const normSize = e.size_key || null;
    addedCost += lineCost;

    const match = existingItems.find(
      (it) => it.item_id === e.item_id && (it.size_key || null) === normSize,
    );

    if (match) {
      const prevQty = Number(match.qty_bought || 0);
      const prevRemaining = Number(
        match.qty_remaining != null ? match.qty_remaining : prevQty - Number(match.qty_sold || 0),
      );
      const prevUnitCost = Number(match.unit_cost || 0);
      const nextQtyBought = prevQty + qty;
      const nextUnitCost =
        nextQtyBought > 0
          ? Math.round(((prevQty * prevUnitCost + qty * unitCost) / nextQtyBought) * 100) / 100
          : unitCost;

      match.qty_bought = nextQtyBought;
      match.qty_remaining = prevRemaining + qty;
      match.unit_cost = nextUnitCost;
      match.line_cost = Math.round(nextQtyBought * nextUnitCost * 100) / 100;
      if (e.selling_price_at_purchase != null) {
        match.selling_price_at_purchase =
          Math.round(Number(e.selling_price_at_purchase || 0) * 100) / 100;
      }
    } else {
      existingItems.push({
        item_id: e.item_id,
        name: e.name,
        size_key: normSize,
        qty_bought: qty,
        qty_sold: 0,
        qty_remaining: qty,
        unit_cost: unitCost,
        line_cost: lineCost,
        selling_price_at_purchase: Math.round(Number(e.selling_price_at_purchase || 0) * 100) / 100,
        realized_revenue: 0,
        realized_profit: 0,
      });
    }
  }

  const totals = computeBatchTotals(existingItems);
  const allSoldOut =
    existingItems.length > 0 && existingItems.every((it) => Number(it.qty_remaining || 0) <= 0);
  const wb = writeBatch(db);
  wb.update(batchRef, {
    items: existingItems,
    total_qty: totals.total_qty,
    total_cost: totals.total_cost,
    projected_revenue: totals.projected_revenue,
    projected_profit: totals.projected_profit,
    status: allSoldOut ? 'sold_out' : 'open',
    updated_at: serverTimestamp(),
  });

  if (addedCost > 0 && batchDoc.date) {
    wb.set(
      doc(db, 'shops', shopId, 'daily_summary', batchDoc.date),
      {
        date: batchDoc.date,
        batch_cost: increment(Math.round(addedCost * 100) / 100),
        last_updated: serverTimestamp(),
      },
      { merge: true },
    );
  }

  await wb.commit();
}
