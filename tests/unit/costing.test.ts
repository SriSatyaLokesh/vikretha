import { describe, expect, it } from 'vitest';
import {
  allocateSaleToBatches,
  applyGst,
  calculateSaleFinancials,
  calculateUnitMargin,
  computeBatchTotals,
  computeWAC,
  findItemByBarcode,
  isBarcodeDuplicate,
  recomputeWACOnBatchRemoval,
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
});
