import { describe, expect, it, vi } from 'vitest';
import {
  buildInventoryExportRows,
  buildSalesExportRows,
  getSalePaymentBreakdown,
} from '@/lib/export-xlsx';
import { drawReceiptCanvas } from '@/lib/receipt-canvas';

describe('Step 1: export-xlsx & receipt-canvas', () => {
  it('reconciles cash, upi, card, and split payment breakdowns accurately', () => {
    expect(getSalePaymentBreakdown({ total: 500, payment_mode: 'cash' })).toEqual({ cash: 500, upi: 0, card: 0, kaatha: 0 });
    expect(getSalePaymentBreakdown({ total: 500, payment_mode: 'upi' })).toEqual({ cash: 0, upi: 500, card: 0, kaatha: 0 });
    expect(getSalePaymentBreakdown({ total: 500, payment_mode: 'card' })).toEqual({ cash: 0, upi: 0, card: 500, kaatha: 0 });
    expect(getSalePaymentBreakdown({ total: 0, payment_mode: 'upi' })).toEqual({ cash: 0, upi: 0, card: 0, kaatha: 0 });

    // Rounding penny adjustment goes to largest split bucket
    expect(
      getSalePaymentBreakdown({
        total: 100,
        payment_mode: 'split',
        payment_split: { cash: 60, upi: 39.99, card: 0 },
      }),
    ).toEqual({ cash: 60.01, upi: 39.99, card: 0, kaatha: 0 });

    // Proportional scaling after bill amendment
    expect(
      getSalePaymentBreakdown({
        total: 200,
        payment_mode: 'split',
        payment_split: { cash: 50, upi: 50, card: 0 },
      }),
    ).toEqual({ cash: 100, upi: 100, card: 0, kaatha: 0 });
  });

  it('builds sales export rows with split columns, margin %, and PII/profit redaction', () => {
    const sales = [
      {
        saleId: '42',
        subtotal: 550,
        discount: 50,
        total: 500,
        cogs: 320,
        gross_profit: 180,
        profit_margin_pct: 36,
        payment_mode: 'split',
        payment_split: { cash: 200, upi: 300, card: 0 },
        customer_name: 'Asha',
        customer_phone: '9876543210',
        items: [
          { name: 'Rice', qty: 2, price: 200 },
          { name: 'Dal', quantity: 1, price: 150 },
        ],
        timestamp: new Date('2026-06-15T10:30:00Z'),
      },
    ];

    const redacted = buildSalesExportRows(sales, { includePii: false, includeProfit: false });
    expect(redacted[0]).toMatchObject({
      'Bill ID': '42',
      Date: '2026-06-15',
      Customer: 'Asha',
      'Payment Mode': 'SPLIT',
      Items: 'Rice x2, Dal x1',
      Qty: 3,
      Subtotal: 550,
      Discount: 50,
      Total: 500,
      Cash: 200,
      UPI: 300,
      Card: 0,
    });
    expect(redacted[0]).not.toHaveProperty('Customer Phone');
    expect(redacted[0]).not.toHaveProperty('COGS');
    expect(redacted[0]).not.toHaveProperty('Gross Profit');
    expect(redacted[0]).not.toHaveProperty('Margin %');

    const full = buildSalesExportRows(sales, { includePii: true, includeProfit: true });
    expect(full[0]['Customer Phone']).toBe('9876543210');
    expect(full[0].COGS).toBe(320);
    expect(full[0]['Gross Profit']).toBe(180);
    expect(full[0]['Margin %']).toBe('36%');
  });

  it('expands color variants and size entries in inventory export and gates cost column', () => {
    const items = [
      {
        id: 'i-color',
        name: 'T-Shirt',
        type: 'Apparel',
        brand: 'CottonCo',
        unit: 'pcs',
        price: 499,
        purchase_price: 250,
        threshold: 5,
        has_colors: true,
        variants: [
          { color: 'Red', size: 'M', qty: 2, barcode: 'BC-RED-M' },
          { color: 'Blue', size: 'L', qty: 10, barcode: 'BC-BLU-L' },
        ],
      },
      {
        id: 'i-size',
        name: 'PVC Pipe',
        type: 'Plumbing',
        unit: 'pcs',
        price: 180,
        purchase_price: 110,
        threshold: 4,
        hasSizes: true,
        sizes: {
          half_inch: { label: '0.5 inch', stock: 3, barcode: 'BC-HALF' },
        },
      },
      {
        id: 'i-flat',
        name: 'Adhesive',
        unit: 'btl',
        price: 90,
        purchase_price: 55,
        stock: 8,
        threshold: 5,
      },
    ];

    const noCost = buildInventoryExportRows(items, { includeCost: false });
    expect(noCost).toHaveLength(4);
    expect(noCost.map((r) => r.Name)).toEqual(['Adhesive', 'PVC Pipe', 'T-Shirt', 'T-Shirt']);
    expect(noCost[0]).not.toHaveProperty('Purchase Cost');
    expect(noCost[1]).toMatchObject({
      ID: 'i-size',
      Size: '0.5 inch',
      Stock: 3,
      Threshold: 4,
      Status: 'Low Stock',
    });
    expect(noCost[2]).toMatchObject({
      Color: 'Red',
      Size: 'M',
      Stock: 2,
      Status: 'Low Stock',
    });
    expect(noCost[3]).toMatchObject({
      Color: 'Blue',
      Size: 'L',
      Stock: 10,
      Status: 'OK',
    });

    const withCost = buildInventoryExportRows(items, { includeCost: true });
    expect(withCost[0]['Purchase Cost']).toBe(55);
    expect(withCost[2]['Purchase Cost']).toBe(250);
  });

  it('draws thermal receipt layout with zero-padded bill # and Code 39 barcode', () => {
    // Graceful null context fallback
    const nullCanvas = { getContext: () => null } as unknown as HTMLCanvasElement;
    expect(() =>
      drawReceiptCanvas(
        nullCanvas,
        { saleId: '42', items: [], subtotal: 0, total: 0 },
        { shopName: 'Sumukha', currency: 'Rs.' },
      ),
    ).not.toThrow();

    const fillText = vi.fn();
    const fillRect = vi.fn();
    const mockCtx = {
      scale: vi.fn(),
      fillRect,
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      save: vi.fn(),
      restore: vi.fn(),
      setLineDash: vi.fn(),
      measureText: vi.fn((txt: string) => ({ width: txt.length * 7 })),
      fillText,
      drawImage: vi.fn(),
      fillStyle: '#000000',
      strokeStyle: '#000000',
      lineWidth: 1,
      font: '',
      textAlign: 'left',
    };
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => mockCtx,
    } as unknown as HTMLCanvasElement;

    drawReceiptCanvas(
      canvas,
      {
        saleId: '42',
        items: [{ name: 'Premium Basmati Rice Bag', qty: 2, price: 150, line_total: 300, size_label: '5kg Pack' }],
        subtotal: 300,
        discount: 20,
        total: 280,
        customer_name: 'Ramesh',
        customer_phone: '9876543210',
        timestamp: new Date('2026-06-15T10:30:00Z'),
      },
      {
        shopName: 'Sumukha Mart',
        currency: 'Rs.',
        footer: 'Visit Again!',
        themeColor: '#2563eb',
        locale: 'en-IN',
      },
    );

    const renderedTexts = fillText.mock.calls.map((c) => String(c[0]));
    expect(renderedTexts).toContain('SUMUKHA MART');
    expect(renderedTexts).toContain('* * * *  SALES RECEIPT  * * * *');
    expect(renderedTexts).toContain('00000042');
    expect(renderedTexts).toContain('5KG PACK');
    expect(renderedTexts).toContain('SUBTOTAL');
    expect(renderedTexts).toContain('DISCOUNT');
    expect(renderedTexts).toContain('TOTAL');
    expect(renderedTexts).toContain('CUSTOMER : RAMESH');
    expect(renderedTexts).toContain('PHONE    : 9876543210');
    expect(renderedTexts).toContain('VISIT AGAIN!');
    expect(renderedTexts).toContain('* 00000042 *');

    // Background rect + Code 39 bars (10 chars * 5 bars = 50 bar rects)
    expect(fillRect.mock.calls.length).toBeGreaterThanOrEqual(51);
    expect(canvas.width).toBe(760);
    expect(canvas.height).toBeGreaterThan(400);
  });
});
