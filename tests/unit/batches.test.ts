import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const getDoc = vi.fn();
  const getDocs = vi.fn();
  const batchSet = vi.fn();
  const batchUpdate = vi.fn();
  const batchDelete = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);
  const writeBatch = vi.fn(() => ({
    set: batchSet,
    update: batchUpdate,
    delete: batchDelete,
    commit: batchCommit,
  }));
  return {
    getDoc,
    getDocs,
    batchSet,
    batchUpdate,
    batchDelete,
    batchCommit,
    writeBatch,
  };
});

vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  getDoc: mockState.getDoc,
  getDocs: mockState.getDocs,
  increment: vi.fn((n: number) => ({ __increment: n })),
  query: vi.fn((ref: unknown, ...constraints: unknown[]) => ({ ref, constraints })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
  where: vi.fn((field: string, op: string, val: unknown) => ({ field, op, val })),
  writeBatch: mockState.writeBatch,
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseDb: vi.fn(() => ({ __mockDb: true })),
}));

import {
  appendItemsToBatch,
  commitChunkedBatchOps,
  createPurchaseBatch,
  deletePurchaseBatch,
  tagItemsToBatch,
  updateBatchItemQty,
  type ChunkedBatchOp,
} from '@/lib/batches';
import {
  recomputeWACOnBatchRemoval,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';

describe('Step 4: Purchase batch helpers (createPurchaseBatch & appendItemsToBatch)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('creates a batch, updates inventory stock + WAC, and increments daily_summary', async () => {
    const inventoryItems: InventoryItemRecord[] = [
      { id: 'item-1', name: 'PVC Pipe', stock: 10, purchase_price: 100, price: 150 },
    ];

    const created = await createPurchaseBatch({
      shopId: 'shop-1',
      userEmail: 'owner@test.com',
      date: '2026-12-18',
      label: 'Morning Truck',
      entries: [
        {
          item_id: 'item-1',
          name: 'PVC Pipe',
          qty_bought: 10,
          unit_cost: 120,
          selling_price_at_purchase: 150,
        },
      ],
      inventoryItems,
      skipInventoryUpdate: false,
    });

    expect(created.id).toMatch(/^BATCH-20261218-/);
    expect(created.totals.total_qty).toBe(10);
    expect(created.totals.total_cost).toBe(1200);
    expect(created.totals.projected_revenue).toBe(1500);
    expect(created.totals.projected_profit).toBe(300);

    // Batch doc + daily_summary doc
    expect(mockState.batchSet).toHaveBeenCalledTimes(2);
    expect(mockState.batchSet.mock.calls[0][0]).toEqual({
      path: `shops/shop-1/batches/${created.id}`,
    });
    expect(mockState.batchSet.mock.calls[1][0]).toEqual({
      path: 'shops/shop-1/daily_summary/2026-12-18',
    });
    expect(mockState.batchSet.mock.calls[1][1]).toMatchObject({
      date: '2026-12-18',
      batch_cost: { __increment: 1200 },
      batch_count: { __increment: 1 },
    });

    // Inventory stock & WAC update
    expect(mockState.batchUpdate).toHaveBeenCalledTimes(1);
    expect(mockState.batchUpdate.mock.calls[0][0]).toEqual({
      path: 'shops/shop-1/inventory/item-1',
    });
    expect(mockState.batchUpdate.mock.calls[0][1]).toMatchObject({
      stock: { __increment: 10 },
      purchase_price: 110,
    });
    expect(mockState.batchCommit).toHaveBeenCalledTimes(1);
  });

  it('skips daily_summary update for empty QuickBatch when skipInventoryUpdate is true', async () => {
    const created = await createPurchaseBatch({
      shopId: 'shop-1',
      userEmail: 'owner@test.com',
      date: '2026-12-18',
      label: 'Empty Shell',
      entries: [],
      skipInventoryUpdate: true,
    });

    expect(created.totals.total_cost).toBe(0);
    expect(mockState.batchSet).toHaveBeenCalledTimes(1);
    expect(mockState.batchUpdate).not.toHaveBeenCalled();
  });

  it('merges matching (item_id, size_key) with weighted average unit_cost in appendItemsToBatch', async () => {
    const existingBatch: PurchaseBatchRecord = {
      id: 'BATCH-20261218-ABCD',
      batch_id: 'BATCH-20261218-ABCD',
      date: '2026-12-18',
      status: 'sold_out',
      items: [
        {
          item_id: 'item-1',
          name: 'PVC Pipe',
          size_key: null,
          qty_bought: 10,
          qty_sold: 10,
          qty_remaining: 0,
          unit_cost: 100,
          line_cost: 1000,
          selling_price_at_purchase: 150,
          realized_revenue: 1500,
          realized_profit: 500,
        },
      ],
    };

    await appendItemsToBatch({
      shopId: 'shop-1',
      batchId: 'BATCH-20261218-ABCD',
      existingBatch,
      newEntries: [
        {
          item_id: 'item-1',
          name: 'PVC Pipe',
          size_key: null,
          qty_bought: 10,
          unit_cost: 120,
          selling_price_at_purchase: 155,
        },
        {
          item_id: 'item-2',
          name: 'Elbow Joint',
          size_key: '25mm',
          qty_bought: 5,
          unit_cost: 20,
          selling_price_at_purchase: 35,
        },
      ],
    });

    expect(mockState.batchUpdate).toHaveBeenCalledTimes(1);
    const updatePayload = mockState.batchUpdate.mock.calls[0][1];
    expect(updatePayload.status).toBe('open');
    expect(updatePayload.total_qty).toBe(25);
    expect(updatePayload.total_cost).toBe(2300);
    expect(updatePayload.items).toHaveLength(2);
    expect(updatePayload.items[0]).toMatchObject({
      item_id: 'item-1',
      qty_bought: 20,
      qty_remaining: 10,
      unit_cost: 110,
      line_cost: 2200,
    });
    expect(updatePayload.items[1]).toMatchObject({
      item_id: 'item-2',
      size_key: '25mm',
      qty_bought: 5,
      unit_cost: 20,
    });

    expect(mockState.batchSet).toHaveBeenCalledTimes(1);
    expect(mockState.batchSet.mock.calls[0][1]).toMatchObject({
      date: '2026-12-18',
      batch_cost: { __increment: 1300 },
    });
  });
});

describe('Step 5: Batch CRUD helpers (chunked ops, updateBatchItemQty, tagItemsToBatch, deletePurchaseBatch)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('commits more than 450 operations across chunked writeBatch calls', async () => {
    const ops: ChunkedBatchOp[] = Array.from({ length: 910 }, (_, idx) => {
      const ref = { path: `shops/shop-1/inventory/item-${idx}` } as unknown as ChunkedBatchOp['ref'];
      if (idx % 3 === 0) return { type: 'set', ref, data: { idx }, options: { merge: true } };
      if (idx % 3 === 1) return { type: 'update', ref, data: { idx } };
      return { type: 'delete', ref };
    });

    await commitChunkedBatchOps(ops);

    expect(mockState.writeBatch).toHaveBeenCalledTimes(3);
    expect(mockState.batchCommit).toHaveBeenCalledTimes(3);
    expect(mockState.batchSet.mock.calls.length + mockState.batchUpdate.mock.calls.length + mockState.batchDelete.mock.calls.length).toBe(910);
    expect(mockState.batchSet.mock.calls[0][2]).toEqual({ merge: true });
  });

  it('validates and updates batch item qty, daily_summary, size stock, status, and WAC', async () => {
    const batchDoc: PurchaseBatchRecord = {
      id: 'BATCH-1',
      batch_id: 'BATCH-1',
      date: '2026-12-18',
      status: 'open',
      items: [
        {
          item_id: 'item-1',
          name: 'Pipe (M)',
          size_key: 'm',
          qty_bought: 10,
          qty_sold: 4,
          qty_remaining: 6,
          unit_cost: 100,
          line_cost: 1000,
          selling_price_at_purchase: 150,
        },
      ],
    };
    const otherBatch: PurchaseBatchRecord = {
      id: 'BATCH-2',
      batch_id: 'BATCH-2',
      date: '2026-12-17',
      status: 'open',
      items: [
        {
          item_id: 'item-1',
          name: 'Pipe (M)',
          size_key: 'm',
          qty_bought: 4,
          qty_sold: 0,
          qty_remaining: 4,
          unit_cost: 80,
          line_cost: 320,
          selling_price_at_purchase: 150,
        },
      ],
    };
    const inventoryItems: InventoryItemRecord[] = [
      {
        id: 'item-1',
        name: 'Pipe',
        stock: 10,
        hasSizes: true,
        sizes: { m: { label: 'M', stock: 10 } },
        purchase_price: 92,
      },
    ];

    await expect(
      updateBatchItemQty({
        shopId: 'shop-1',
        batchDoc,
        itemIdx: 0,
        newQtyBought: 3,
        newUnitCost: 100,
        allBatches: [batchDoc, otherBatch],
        inventoryItems,
      }),
    ).rejects.toThrow(/at least 4/i);

    await expect(
      updateBatchItemQty({
        shopId: 'shop-1',
        batchDoc,
        itemIdx: 0,
        newQtyBought: 10,
        newUnitCost: -5,
        allBatches: [batchDoc, otherBatch],
        inventoryItems,
      }),
    ).rejects.toThrow(/0 or more/i);

    // Increase bought from 10 -> 14 (+4) and unit_cost from 100 -> 110
    await updateBatchItemQty({
      shopId: 'shop-1',
      batchDoc,
      itemIdx: 0,
      newQtyBought: 14,
      newUnitCost: 110,
      allBatches: [batchDoc, otherBatch],
      inventoryItems,
    });

    // Batch update: qty_bought=14, qty_remaining=10, line_cost=1540, total_cost=1540, status=open
    const batchUpdateCall = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/batches/BATCH-1',
    );
    expect(batchUpdateCall?.[1]).toMatchObject({
      total_qty: 14,
      total_cost: 1540,
      projected_revenue: 2100,
      projected_profit: 560,
      status: 'open',
    });
    expect(batchUpdateCall?.[1].items[0]).toMatchObject({
      qty_bought: 14,
      qty_remaining: 10,
      unit_cost: 110,
      line_cost: 1540,
    });

    // daily_summary costDelta = 1540 - 1000 = +540
    expect(mockState.batchSet).toHaveBeenCalledTimes(1);
    expect(mockState.batchSet.mock.calls[0][1]).toMatchObject({
      date: '2026-12-18',
      batch_cost: { __increment: 540 },
    });

    // Inventory stock: 10+4=14, sizes.m.stock=14, WAC = (10*110 + 4*80)/14 = 1420/14 = 101.43
    const invUpdateCall = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/inventory/item-1',
    );
    expect(invUpdateCall?.[1]).toMatchObject({
      stock: 14,
      'sizes.m.stock': 14,
      purchase_price: 101.43,
    });

    // Setting qty_bought equal to qty_sold marks batch sold_out
    vi.clearAllMocks();
    await updateBatchItemQty({
      shopId: 'shop-1',
      batchDoc,
      itemIdx: 0,
      newQtyBought: 4,
      newUnitCost: 100,
      allBatches: [batchDoc, otherBatch],
      inventoryItems,
    });
    const soldOutCall = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/batches/BATCH-1',
    );
    expect(soldOutCall?.[1].status).toBe('sold_out');
  });

  it('tags items to an existing batch and sets batch_id only on tagged inventory docs', async () => {
    const batchDoc: PurchaseBatchRecord = {
      id: 'BATCH-TAG',
      batch_id: 'BATCH-TAG',
      date: '2026-12-18',
      status: 'open',
      items: [],
    };

    await tagItemsToBatch({
      shopId: 'shop-1',
      batchDoc,
      taggedEntries: [
        {
          item_id: 'item-a',
          name: 'Item A',
          size_key: null,
          qty_bought: 8,
          unit_cost: 50,
          selling_price_at_purchase: 80,
        },
      ],
    });

    const batchUpdateCall = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/batches/BATCH-TAG',
    );
    expect(batchUpdateCall?.[1]).toMatchObject({
      total_qty: 8,
      total_cost: 400,
      status: 'open',
    });

    const invUpdateCall = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/inventory/item-a',
    );
    expect(invUpdateCall?.[1]).toMatchObject({
      batch_id: 'BATCH-TAG',
    });
    expect(invUpdateCall?.[1]).not.toHaveProperty('stock');
  });

  it('deletes batch in detag mode (deleteItems: false) and reassigns batch_id to next open batch or null', async () => {
    const batchToDelete: PurchaseBatchRecord = {
      id: 'BATCH-DEL',
      batch_id: 'BATCH-DEL',
      date: '2026-12-18',
      total_cost: 600,
      status: 'open',
      items: [
        { item_id: 'shared-item', name: 'Shared', qty_bought: 5, qty_sold: 0, qty_remaining: 5, unit_cost: 60 },
        { item_id: 'solo-item', name: 'Solo', qty_bought: 5, qty_sold: 0, qty_remaining: 5, unit_cost: 60 },
      ],
    };
    const otherOpenBatch: PurchaseBatchRecord = {
      id: 'BATCH-OPEN',
      batch_id: 'BATCH-OPEN',
      date: '2026-12-17',
      status: 'open',
      items: [
        { item_id: 'shared-item', name: 'Shared', qty_bought: 4, qty_sold: 0, qty_remaining: 4, unit_cost: 50 },
      ],
    };

    mockState.getDocs.mockResolvedValueOnce({
      forEach: (cb: (d: { id: string; data: () => Record<string, unknown> }) => void) => {
        cb({ id: 'shared-item', data: () => ({ name: 'Shared', batch_id: 'BATCH-DEL', stock: 9 }) });
        cb({ id: 'solo-item', data: () => ({ name: 'Solo', batch_id: 'BATCH-DEL', stock: 5 }) });
      },
    });

    await deletePurchaseBatch({
      shopId: 'shop-1',
      batchDoc: batchToDelete,
      deleteItems: false,
      allBatches: [batchToDelete, otherOpenBatch],
    });

    const sharedUpdate = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/inventory/shared-item',
    );
    const soloUpdate = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/inventory/solo-item',
    );
    expect(sharedUpdate?.[1]).toMatchObject({ batch_id: 'BATCH-OPEN' });
    expect(soloUpdate?.[1]).toMatchObject({ batch_id: null });
    expect(mockState.batchSet.mock.calls[0][1]).toMatchObject({
      date: '2026-12-18',
      batch_cost: { __increment: -600 },
      batch_count: { __increment: -1 },
    });
    expect(mockState.batchDelete).toHaveBeenCalledWith({ path: 'shops/shop-1/batches/BATCH-DEL' });
  });

  it('deletes exclusive items and adjusts shared stock + recomputes WAC when deleteItems is true', async () => {
    const batchToDelete: PurchaseBatchRecord = {
      id: 'BATCH-DEL',
      batch_id: 'BATCH-DEL',
      date: '2026-12-18',
      total_cost: 1200,
      status: 'open',
      items: [
        { item_id: 'exclusive-1', name: 'Exclusive', qty_bought: 6, qty_sold: 0, qty_remaining: 6, unit_cost: 100 },
        { item_id: 'shared-1', name: 'Shared Pipe', size_key: 'm', qty_bought: 6, qty_sold: 2, qty_remaining: 4, unit_cost: 150 },
      ],
    };
    const remainingBatch: PurchaseBatchRecord = {
      id: 'BATCH-KEEP',
      batch_id: 'BATCH-KEEP',
      date: '2026-12-17',
      status: 'open',
      items: [
        { item_id: 'shared-1', name: 'Shared Pipe', size_key: 'm', qty_bought: 6, qty_sold: 0, qty_remaining: 6, unit_cost: 100 },
      ],
    };
    const inventoryItems: InventoryItemRecord[] = [
      { id: 'exclusive-1', name: 'Exclusive', batch_id: 'BATCH-DEL', stock: 6, purchase_price: 100 },
      {
        id: 'shared-1',
        name: 'Shared Pipe',
        batch_id: 'BATCH-DEL',
        stock: 10,
        hasSizes: true,
        sizes: { m: { label: 'M', stock: 10 } },
        purchase_price: 120,
      },
    ];

    expect(
      recomputeWACOnBatchRemoval({
        currentStock: 10,
        currentCost: 120,
        removedQty: 4,
        removedUnitCost: 150,
        remainingBatchEntries: [{ qty_remaining: 6, unit_cost: 100 }],
      }),
    ).toBe(100);

    await deletePurchaseBatch({
      shopId: 'shop-1',
      batchDoc: batchToDelete,
      deleteItems: true,
      allBatches: [batchToDelete, remainingBatch],
      inventoryItems,
    });

    expect(mockState.batchDelete).toHaveBeenCalledWith({
      path: 'shops/shop-1/inventory/exclusive-1',
    });
    expect(mockState.batchDelete).toHaveBeenCalledWith({
      path: 'shops/shop-1/batches/BATCH-DEL',
    });

    const sharedUpdate = mockState.batchUpdate.mock.calls.find(
      (c) => (c[0] as { path: string }).path === 'shops/shop-1/inventory/shared-1',
    );
    expect(sharedUpdate?.[1]).toMatchObject({
      stock: 6,
      'sizes.m.stock': 6,
      purchase_price: 100,
      batch_id: 'BATCH-KEEP',
    });
  });
});
