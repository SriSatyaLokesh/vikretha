import {
  collection,
  doc,
  getDoc,
  getDocs,
  increment,
  query,
  serverTimestamp,
  where,
  writeBatch,
  type DocumentReference,
  type SetOptions,
} from 'firebase/firestore';
import {
  computeBatchTotals,
  computeWAC,
  getInventoryStockTotal,
  recomputeWACOnBatchRemoval,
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

export type ChunkedBatchOp =
  | { type: 'set'; ref: DocumentReference; data: Record<string, unknown>; options?: SetOptions }
  | { type: 'update'; ref: DocumentReference; data: Record<string, unknown> }
  | { type: 'delete'; ref: DocumentReference };

/**
 * Commit Firestore write operations in chunks of 450 to stay safely below
 * the 500-operation Firestore writeBatch limit.
 */
export async function commitChunkedBatchOps(ops: ChunkedBatchOp[]): Promise<void> {
  if (!Array.isArray(ops) || ops.length === 0) return;
  const db = getFirebaseDb();
  const CHUNK_SIZE = 450;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const wb = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      if (op.type === 'delete') {
        wb.delete(op.ref);
      } else if (op.type === 'update') {
        wb.update(op.ref, op.data);
      } else if (op.type === 'set') {
        if (op.options) wb.set(op.ref, op.data, op.options);
        else wb.set(op.ref, op.data);
      }
    }
    await wb.commit();
  }
}

export interface UpdateBatchItemQtyParams {
  shopId: string;
  batchDoc: PurchaseBatchRecord;
  itemIdx: number;
  newQtyBought: number;
  newUnitCost?: number;
  allBatches: PurchaseBatchRecord[];
  inventoryItems: InventoryItemRecord[];
}

/**
 * Update a single batch line item's bought quantity and optional unit cost,
 * syncing batch totals/status, daily_summary.batch_cost, inventory stock, and WAC.
 */
export async function updateBatchItemQty({
  shopId,
  batchDoc,
  itemIdx,
  newQtyBought,
  newUnitCost,
  allBatches,
  inventoryItems,
}: UpdateBatchItemQtyParams): Promise<void> {
  const currentItems = Array.isArray(batchDoc.items) ? batchDoc.items : [];
  const entry = currentItems[itemIdx];
  if (!entry) {
    throw new Error('Batch item entry not found.');
  }

  const oldBought = Number(entry.qty_bought || 0);
  const qtySold = Number(entry.qty_sold || 0);
  const oldCost = Number(entry.unit_cost || 0);

  if (!Number.isFinite(newQtyBought) || newQtyBought < qtySold) {
    throw new Error(`Bought quantity must be at least ${qtySold} (already sold).`);
  }

  const effectiveCost = newUnitCost !== undefined ? Number(newUnitCost) : oldCost;
  if (!Number.isFinite(effectiveCost) || effectiveCost < 0) {
    throw new Error('Unit cost must be 0 or more.');
  }

  const delta = newQtyBought - oldBought;
  const roundedCost = Math.round(effectiveCost * 100) / 100;
  const oldLineCost = Number(entry.line_cost != null ? entry.line_cost : oldBought * oldCost);
  const newLineCost = Math.round(newQtyBought * roundedCost * 100) / 100;
  const costDelta = Math.round((newLineCost - oldLineCost) * 100) / 100;

  const updatedItems = currentItems.map((it, i) => {
    if (i !== itemIdx) return { ...it };
    return {
      ...it,
      qty_bought: newQtyBought,
      qty_remaining: newQtyBought - qtySold,
      unit_cost: roundedCost,
      line_cost: newLineCost,
    };
  });

  const totals = computeBatchTotals(updatedItems);
  const soldQty = updatedItems.reduce((s, it) => s + Number(it.qty_sold || 0), 0);
  const newStatus = totals.total_qty > 0 && soldQty >= totals.total_qty ? 'sold_out' : 'open';

  const db = getFirebaseDb();
  const wb = writeBatch(db);
  wb.update(doc(db, 'shops', shopId, 'batches', batchDoc.id), {
    items: updatedItems,
    total_qty: totals.total_qty,
    total_cost: totals.total_cost,
    projected_revenue: totals.projected_revenue,
    projected_profit: totals.projected_profit,
    status: newStatus,
    updated_at: serverTimestamp(),
  });

  if (costDelta !== 0 && batchDoc.date) {
    wb.set(
      doc(db, 'shops', shopId, 'daily_summary', batchDoc.date),
      {
        date: batchDoc.date,
        batch_cost: increment(costDelta),
        last_updated: serverTimestamp(),
      },
      { merge: true },
    );
  }

  const invItem = entry.item_id
    ? inventoryItems.find((it) => it.id === entry.item_id)
    : undefined;
  if (entry.item_id && invItem && (delta !== 0 || roundedCost !== oldCost)) {
    const invUpdates: Record<string, unknown> = {};
    if (delta !== 0) {
      const curStock =
        invItem.stock != null ? Number(invItem.stock) : getInventoryStockTotal(invItem);
      invUpdates.stock = Math.max(0, curStock + delta);
      if (entry.size_key && invItem.sizes?.[entry.size_key]) {
        const curSizeStk = Number(invItem.sizes[entry.size_key].stock || 0);
        invUpdates[`sizes.${entry.size_key}.stock`] = Math.max(0, curSizeStk + delta);
      }
    }

    const remainingEntries: Array<{ qty_remaining: number; unit_cost: number }> = [];
    let seenCurrentBatch = false;
    for (const b of allBatches) {
      const isCurrent = b.id === batchDoc.id;
      if (isCurrent) seenCurrentBatch = true;
      const itemsArr = isCurrent ? updatedItems : b.items || [];
      for (const bi of itemsArr) {
        if (bi.item_id !== entry.item_id) continue;
        const rem = Number(
          bi.qty_remaining != null
            ? bi.qty_remaining
            : Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0),
        );
        if (rem > 0) {
          remainingEntries.push({
            qty_remaining: rem,
            unit_cost: Number(bi.unit_cost || 0),
          });
        }
      }
    }
    if (!seenCurrentBatch) {
      for (const bi of updatedItems) {
        if (bi.item_id !== entry.item_id) continue;
        const rem = Number(
          bi.qty_remaining != null
            ? bi.qty_remaining
            : Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0),
        );
        if (rem > 0) {
          remainingEntries.push({
            qty_remaining: rem,
            unit_cost: Number(bi.unit_cost || 0),
          });
        }
      }
    }

    if (remainingEntries.length > 0) {
      const sumQty = remainingEntries.reduce((s, e) => s + e.qty_remaining, 0);
      const sumVal = remainingEntries.reduce((s, e) => s + e.qty_remaining * e.unit_cost, 0);
      invUpdates.purchase_price = Math.round((sumVal / sumQty) * 100) / 100;
    }

    if (Object.keys(invUpdates).length > 0) {
      invUpdates.updated_at = serverTimestamp();
      wb.update(doc(db, 'shops', shopId, 'inventory', entry.item_id), invUpdates);
    }
  }

  await wb.commit();
}

export interface TagItemsToBatchParams {
  shopId: string;
  batchDoc: PurchaseBatchRecord;
  taggedEntries: BatchEntryInput[];
  allBatches?: PurchaseBatchRecord[];
  inventoryItems?: InventoryItemRecord[];
}

/**
 * Tag existing inventory items into a purchase batch without mutating inventory stock,
 * appending entries to the batch and updating each tagged item's batch_id.
 */
export async function tagItemsToBatch({
  shopId,
  batchDoc,
  taggedEntries,
}: TagItemsToBatchParams): Promise<void> {
  const validEntries = taggedEntries.filter((e) => Number(e.qty_bought || 0) > 0 && e.item_id);
  if (validEntries.length === 0) return;

  await appendItemsToBatch({
    shopId,
    batchId: batchDoc.id,
    newEntries: validEntries,
    existingBatch: batchDoc,
  });

  const db = getFirebaseDb();
  const uniqueIds = Array.from(new Set(validEntries.map((e) => e.item_id)));
  const ops: ChunkedBatchOp[] = uniqueIds.map((itemId) => ({
    type: 'update',
    ref: doc(db, 'shops', shopId, 'inventory', itemId),
    data: {
      batch_id: batchDoc.id,
      updated_at: serverTimestamp(),
    },
  }));

  await commitChunkedBatchOps(ops);
}

export interface DeletePurchaseBatchParams {
  shopId: string;
  batchDoc: PurchaseBatchRecord;
  deleteItems: boolean;
  allBatches?: PurchaseBatchRecord[];
  inventoryItems?: InventoryItemRecord[];
}

/**
 * Delete a purchase batch, either detagging linked items (default) or deleting
 * exclusive items and subtracting remaining stock + recomputing WAC for shared items.
 */
export async function deletePurchaseBatch({
  shopId,
  batchDoc,
  deleteItems,
  allBatches,
  inventoryItems,
}: DeletePurchaseBatchParams): Promise<void> {
  const db = getFirebaseDb();

  let batchesList = allBatches;
  if (!batchesList) {
    const allBatchesSnap = await getDocs(collection(db, 'shops', shopId, 'batches'));
    batchesList = allBatchesSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as PurchaseBatchRecord,
    );
  }

  const otherBatchesByItem = new Map<
    string,
    Array<{ batchId: string; status: string; qty_remaining: number; unit_cost: number }>
  >();
  for (const b of batchesList) {
    if (b.id === batchDoc.id) continue;
    for (const it of b.items || []) {
      if (!it.item_id) continue;
      if (!otherBatchesByItem.has(it.item_id)) otherBatchesByItem.set(it.item_id, []);
      const rem = Number(
        it.qty_remaining != null
          ? it.qty_remaining
          : Number(it.qty_bought || 0) - Number(it.qty_sold || 0),
      );
      otherBatchesByItem.get(it.item_id)!.push({
        batchId: b.id,
        status: b.status || 'open',
        qty_remaining: Math.max(0, rem),
        unit_cost: Number(it.unit_cost || 0),
      });
    }
  }

  const taggedDocsMap = new Map<string, InventoryItemRecord>();
  if (inventoryItems) {
    for (const it of inventoryItems) {
      if (it.batch_id === batchDoc.id) {
        taggedDocsMap.set(it.id, it);
      }
    }
  } else {
    const taggedInvSnap = await getDocs(
      query(collection(db, 'shops', shopId, 'inventory'), where('batch_id', '==', batchDoc.id)),
    );
    taggedInvSnap.forEach((d) => {
      taggedDocsMap.set(d.id, {
        id: d.id,
        ...(d.data() as Record<string, unknown>),
      } as InventoryItemRecord);
    });
  }

  const ops: ChunkedBatchOp[] = [];

  if (!deleteItems) {
    for (const invId of taggedDocsMap.keys()) {
      const otherEntries = otherBatchesByItem.get(invId) || [];
      const nextOpen = otherEntries.find((e) => e.status !== 'sold_out');
      ops.push({
        type: 'update',
        ref: doc(db, 'shops', shopId, 'inventory', invId),
        data: {
          batch_id: nextOpen ? nextOpen.batchId : null,
          updated_at: serverTimestamp(),
        },
      });
    }
  } else {
    const removedByItem = new Map<
      string,
      { removedQty: number; totalVal: number; sizeRemovals: Map<string, number> }
    >();

    for (const it of batchDoc.items || []) {
      if (!it.item_id) continue;
      const rem = Math.max(
        0,
        Number(
          it.qty_remaining != null
            ? it.qty_remaining
            : Number(it.qty_bought || 0) - Number(it.qty_sold || 0),
        ),
      );
      const unitCost = Number(it.unit_cost || 0);
      if (!removedByItem.has(it.item_id)) {
        removedByItem.set(it.item_id, { removedQty: 0, totalVal: 0, sizeRemovals: new Map() });
      }
      const agg = removedByItem.get(it.item_id)!;
      agg.removedQty += rem;
      agg.totalVal += rem * unitCost;
      if (it.size_key) {
        agg.sizeRemovals.set(it.size_key, (agg.sizeRemovals.get(it.size_key) || 0) + rem);
      }
    }

    for (const invId of taggedDocsMap.keys()) {
      if (!removedByItem.has(invId)) {
        removedByItem.set(invId, { removedQty: 0, totalVal: 0, sizeRemovals: new Map() });
      }
    }

    const missingIds = [...removedByItem.keys()].filter((id) => !taggedDocsMap.has(id));
    if (missingIds.length > 0 && inventoryItems) {
      for (const id of missingIds) {
        const found = inventoryItems.find((it) => it.id === id);
        if (found) taggedDocsMap.set(id, found);
      }
    }
    const stillMissingIds = [...removedByItem.keys()].filter((id) => !taggedDocsMap.has(id));
    if (stillMissingIds.length > 0) {
      const fetched = await Promise.all(
        stillMissingIds.map((id) => getDoc(doc(db, 'shops', shopId, 'inventory', id))),
      );
      for (const snap of fetched) {
        if (snap.exists()) {
          taggedDocsMap.set(snap.id, {
            id: snap.id,
            ...(snap.data() as Record<string, unknown>),
          } as InventoryItemRecord);
        }
      }
    }

    for (const [itemId, agg] of removedByItem.entries()) {
      const invData = taggedDocsMap.get(itemId);
      if (!invData) continue;
      const invRef = doc(db, 'shops', shopId, 'inventory', itemId);
      const otherEntries = otherBatchesByItem.get(itemId) || [];

      if (otherEntries.length === 0) {
        ops.push({ type: 'delete', ref: invRef });
      } else {
        const curStock =
          invData.stock != null ? Number(invData.stock) : getInventoryStockTotal(invData);
        const curCost = Number(invData.purchase_price || 0);
        const removedUnitCost = agg.removedQty > 0 ? agg.totalVal / agg.removedQty : 0;
        const newStock = Math.max(0, curStock - agg.removedQty);
        const newCost = recomputeWACOnBatchRemoval({
          currentStock: curStock,
          currentCost: curCost,
          removedQty: agg.removedQty,
          removedUnitCost,
          remainingBatchEntries: otherEntries,
        });

        const updates: Record<string, unknown> = {
          stock: newStock,
          purchase_price: newCost,
          updated_at: serverTimestamp(),
        };
        if (invData.batch_id === batchDoc.id) {
          const nextOpen = otherEntries.find((e) => e.status !== 'sold_out');
          updates.batch_id = nextOpen ? nextOpen.batchId : null;
        }
        for (const [sizeKey, sRem] of agg.sizeRemovals.entries()) {
          if (invData.sizes && invData.sizes[sizeKey]) {
            updates[`sizes.${sizeKey}.stock`] = Math.max(
              0,
              Number(invData.sizes[sizeKey].stock || 0) - sRem,
            );
          }
        }
        ops.push({ type: 'update', ref: invRef, data: updates });
      }
    }
  }

  if (batchDoc.date) {
    ops.push({
      type: 'set',
      ref: doc(db, 'shops', shopId, 'daily_summary', batchDoc.date),
      data: {
        date: batchDoc.date,
        batch_cost: increment(-Math.round(Number(batchDoc.total_cost || 0) * 100) / 100),
        batch_count: increment(-1),
        last_updated: serverTimestamp(),
      },
      options: { merge: true },
    });
  }

  ops.push({
    type: 'delete',
    ref: doc(db, 'shops', shopId, 'batches', batchDoc.id),
  });

  await commitChunkedBatchOps(ops);
}
