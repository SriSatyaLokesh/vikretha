import { describe, expect, it } from 'vitest';
import {
  allocateSaleToBatches,
  applyGst,
  calculateSaleFinancials,
  calculateUnitMargin,
  computeBatchTotals,
  computeWAC,
  findItemByBarcode,
  getInventoryStockTotal,
  getInventoryThreshold,
  getItemBatchBreakdown,
  isBarcodeDuplicate,
  isInventoryLowStock,
  recomputeWACOnBatchRemoval,
  slugifySizeKey,
} from '@/lib/costing';

describe('Task 2: inventory costing & FIFO batch allocation', () => {
  it('computes GST and moving WAC accurately', () => {
    expect(applyGst(100, 18)).toBe(118);
    expect(computeWAC(10, 50, 10, 70)).toBe(60);
    expect(computeWAC(0, 0, 5, 42.5)).toBe(42.5);
  });

  it('recomputes WAC cleanly when removing a batch', () => {
    expect(
      recomputeWACOnBatchRemoval({
        currentStock: 20,
        currentCost: 60,
        removedQty: 10,
        removedUnitCost: 70,
        remainingBatchEntries: [{ qty_remaining: 10, unit_cost: 50 }],
      }),
    ).toBe(50);
  });

  it('computes unit margin and sale financials', () => {
    expect(calculateUnitMargin(200, 150)).toEqual({ profit: 50, marginPct: 25 });
    expect(calculateSaleFinancials([{ qty: 2, purchase_price: 80 }], 250)).toEqual({
      cogs: 160,
      gross_profit: 90,
      profit_margin_pct: 36,
    });
  });

  it('finds and validates barcodes across items, color variants, and size maps', () => {
    const inv = [
      { id: 'i1', barcode: '111', has_colors: false, hasSizes: false },
      { id: 'i2', has_colors: true, variants: [{ color: 'Red', barcode: '222' }] },
      { id: 'i3', hasSizes: true, sizes: { M: { barcode: '333' } } },
    ];
    expect(findItemByBarcode(inv, '222')?.variantType).toBe('color_variant');
    expect(findItemByBarcode(inv, '333')?.sizeKey).toBe('M');
    expect(isBarcodeDuplicate(inv, '111', 'i2')).toBe(true);
    expect(isBarcodeDuplicate(inv, '111', 'i1')).toBe(false);
  });

  it('allocates sold quantities FIFO across open batches and updates totals', () => {
    expect(
      computeBatchTotals([
        { qty_bought: 10, unit_cost: 40, selling_price_at_purchase: 60 },
      ]),
    ).toEqual({
      total_qty: 10,
      total_cost: 400,
      projected_revenue: 600,
      projected_profit: 200,
    });

    const batches = [
      {
        id: 'b2',
        batch_id: 'B2',
        date: '2026-06-05',
        items: [{ item_id: 'i1', size_key: null, qty_bought: 5, qty_sold: 0, qty_remaining: 5, unit_cost: 50 }],
      },
      {
        id: 'b1',
        batch_id: 'B1',
        date: '2026-06-01',
        items: [{ item_id: 'i1', size_key: null, qty_bought: 3, qty_sold: 0, qty_remaining: 3, unit_cost: 40 }],
      },
    ];

    const res = allocateSaleToBatches(batches, 'i1', null, 5, 80);
    expect(res.allocations).toHaveLength(2);
    expect(res.allocations[0]).toMatchObject({ batch_id: 'B1', qty: 3, unit_cost: 40 });
    expect(res.allocations[1]).toMatchObject({ batch_id: 'B2', qty: 2, unit_cost: 50 });
    expect(res.updatedBatches.get('b1')?.status).toBe('sold_out');
    expect(res.updatedBatches.get('b2')?.status).toBe('open');
  });

  it('computes inventory stock total, threshold, and low-stock flags across variants and sizes', () => {
    const colorItem = {
      id: 'c1',
      has_colors: true,
      variants: [
        { color: 'Red', qty: 3 },
        { color: 'Blue', stock: 4 },
      ],
      stock: 99,
      threshold: 8,
    };
    expect(getInventoryStockTotal(colorItem)).toBe(7);
    expect(getInventoryThreshold(colorItem)).toBe(8);
    expect(isInventoryLowStock(colorItem)).toBe(true);

    const emptyVariants = { id: 'c2', has_colors: true, variants: [], stock: 12 };
    expect(getInventoryStockTotal(emptyVariants)).toBe(12);
    expect(getInventoryThreshold(emptyVariants)).toBe(5);
    expect(isInventoryLowStock(emptyVariants)).toBe(false);

    const sizedItem = {
      id: 's1',
      hasSizes: true,
      sizes: {
        s: { label: 'S', stock: 2 },
        m: { label: 'M', stock: 10 },
      },
      lowStockThreshold: 5,
    };
    expect(getInventoryStockTotal(sizedItem)).toBe(12);
    expect(isInventoryLowStock(sizedItem)).toBe(true);

    const disabledThreshold = { id: 'z1', stock: 0, threshold: 0 };
    expect(isInventoryLowStock(disabledThreshold)).toBe(false);
  });

  it('builds FIFO-sorted per-item batch breakdown with unbatched stock calculation', () => {
    const item = { id: 'i1', stock: 12 };
    const batches = [
      {
        id: 'b2',
        label: 'Batch B',
        date: '2026-06-10',
        created_at: { seconds: 200 },
        items: [{ item_id: 'i1', qty_bought: 6, qty_sold: 1, qty_remaining: 5, unit_cost: 55 }],
      },
      {
        id: 'b1',
        batch_id: 'B-001',
        date: '2026-06-01',
        created_at: { seconds: 100 },
        items: [{ item_id: 'i1', qty_bought: 4, qty_sold: 0, unit_cost: 45 }],
      },
      {
        id: 'b3',
        date: '2026-06-01',
        created_at: { seconds: 50 },
        items: [{ item_id: 'i1', qty_bought: 2, qty_sold: 2, qty_remaining: 0, unit_cost: 40 }],
      },
    ];

    const breakdown = getItemBatchBreakdown(item, batches);
    expect(breakdown.rows).toHaveLength(2);
    expect(breakdown.rows[0]).toMatchObject({ batchId: 'b1', label: 'B-001', qtyRemaining: 4, unitCost: 45 });
    expect(breakdown.rows[1]).toMatchObject({ batchId: 'b2', label: 'Batch B', qtyRemaining: 5, unitCost: 55 });
    expect(breakdown.totalBatchRemaining).toBe(9);
    expect(breakdown.unbatchedQty).toBe(3);
    expect(breakdown.totalStock).toBe(12);
  });

  it('slugifies size keys with optional color within length bounds', () => {
    expect(slugifySizeKey('Extra Large')).toBe('extra-large');
    expect(slugifySizeKey('12mm Pipe', 'Sky Blue')).toBe('12mm-pipe-sky-blue');
    expect(slugifySizeKey('  M  ', '   ')).toBe('m');
    expect(slugifySizeKey('VeryLongSizeLabelExceedingLimit', 'VeryLongColorNameExceeding').length).toBeLessThanOrEqual(40);
  });
});
