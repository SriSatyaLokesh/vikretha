import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const getDoc = vi.fn();
  const batchSet = vi.fn();
  const batchUpdate = vi.fn();
  const batchCommit = vi.fn().mockResolvedValue(undefined);
  const writeBatch = vi.fn(() => ({
    set: batchSet,
    update: batchUpdate,
    commit: batchCommit,
  }));
  return {
    getDoc,
    batchSet,
    batchUpdate,
    batchCommit,
    writeBatch,
  };
});

vi.mock('firebase/firestore', () => ({
  doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
  getDoc: mockState.getDoc,
  increment: vi.fn((n: number) => ({ __increment: n })),
  serverTimestamp: vi.fn(() => ({ __serverTimestamp: true })),
  writeBatch: mockState.writeBatch,
}));

vi.mock('@/lib/firebase', () => ({
  getFirebaseDb: vi.fn(() => ({ __mockDb: true })),
}));

import { appendItemsToBatch, createPurchaseBatch } from '@/lib/batches';
import type { InventoryItemRecord, PurchaseBatchRecord } from '@/lib/costing';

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
