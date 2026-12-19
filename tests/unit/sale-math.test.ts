import { describe, expect, it } from 'vitest';
import { getSalePaymentBreakdown } from '@/lib/export-xlsx';
import {
  computeBillTotals,
  computeKaathaPayment,
  computeLineDiscount,
  computeSettlementUpdate,
} from '@/lib/sale-math';

describe('computeLineDiscount', () => {
  it('returns gross total when no discount is applied', () => {
    const res = computeLineDiscount(720, 2, null, '');
    expect(res.lineGross).toBe(1440);
    expect(res.discountAmount).toBe(0);
    expect(res.discountPct).toBe(0);
    expect(res.lineTotal).toBe(1440);
  });

  it('applies percentage discount and clamps to 0-100', () => {
    const res = computeLineDiscount(500, 2, 'pct', '15');
    expect(res.lineGross).toBe(1000);
    expect(res.discountAmount).toBe(150);
    expect(res.discountPct).toBe(15);
    expect(res.lineTotal).toBe(850);

    const over = computeLineDiscount(500, 1, 'pct', '150');
    expect(over.discountAmount).toBe(500);
    expect(over.lineTotal).toBe(0);
  });

  it('applies flat amount discount clamped to line gross', () => {
    const res = computeLineDiscount(720, 1, 'flat', '220');
    expect(res.lineGross).toBe(720);
    expect(res.discountAmount).toBe(220);
    expect(res.lineTotal).toBe(500);
    expect(res.discountPct).toBeCloseTo(30.56, 2);
  });

  it('treats final_price as bargained total for the ENTIRE line', () => {
    const res = computeLineDiscount(720, 2, 'final_price', '500');
    expect(res.lineGross).toBe(1440);
    expect(res.lineTotal).toBe(500);
    expect(res.discountAmount).toBe(940);
    expect(res.discountPct).toBeCloseTo(65.28, 2);
  });

  it('clamps final_price above lineGross to lineGross (no negative discount)', () => {
    const res = computeLineDiscount(720, 1, 'final_price', '900');
    expect(res.lineTotal).toBe(720);
    expect(res.discountAmount).toBe(0);
    expect(res.discountPct).toBe(0);
  });
});

describe('computeBillTotals', () => {
  it('applies extra overall discount on remaining subtotal after item discounts', () => {
    const res = computeBillTotals({
      lines: [
        { price: 720, qty: 1, discount_mode: 'final_price', discount_raw: '500' }, // 220 off -> 500
        { price: 1000, qty: 1, discount_mode: 'pct', discount_raw: '10' }, // 100 off -> 900
      ],
      extraOverallEnabled: true,
      overallMode: 'pct',
      overallRaw: '10',
    });

    expect(res.grossSubtotal).toBe(1720);
    expect(res.itemDiscountTotal).toBe(320);
    expect(res.subtotalAfterItemDisc).toBe(1400);
    // 10% of remaining 1400 = 140 (NOT 172)
    expect(res.extraOverallDiscount).toBe(140);
    expect(res.totalDiscount).toBe(460);
    expect(res.total).toBe(1260);
  });

  it('ignores extra overall discount when checkbox is disabled', () => {
    const res = computeBillTotals({
      lines: [{ price: 500, qty: 1 }],
      extraOverallEnabled: false,
      overallMode: 'pct',
      overallRaw: '20',
    });
    expect(res.extraOverallDiscount).toBe(0);
    expect(res.total).toBe(500);
  });
});

describe('computeKaathaPayment', () => {
  it('handles full Kaatha (0 paid now)', () => {
    const res = computeKaathaPayment(1000, '', '', '');
    expect(res.paidNow).toBe(0);
    expect(res.amountDue).toBe(1000);
    expect(res.paymentStatus).toBe('unpaid');
    expect(res.overpaid).toBe(false);
    expect(res.split).toEqual({ cash: 0, upi: 0, card: 0, kaatha: 1000 });
  });

  it('handles partial Kaatha (part cash/upi now, rest due)', () => {
    const res = computeKaathaPayment(1000, '300', '100', '');
    expect(res.paidNow).toBe(400);
    expect(res.amountDue).toBe(600);
    expect(res.paymentStatus).toBe('partial');
    expect(res.overpaid).toBe(false);
    expect(res.split).toEqual({ cash: 300, upi: 100, card: 0, kaatha: 600 });
  });

  it('flags overpayment when upfront exceeds total', () => {
    const res = computeKaathaPayment(500, '600', '', '');
    expect(res.overpaid).toBe(true);
  });
});

describe('computeSettlementUpdate', () => {
  it('records partial then full settlement and accumulates split & history', () => {
    const baseSale = {
      total: 1000,
      payment_mode: 'kaatha',
      payment_split: { cash: 200, upi: 0, card: 0, kaatha: 800 },
      amount_paid: 200,
      amount_due: 800,
      payment_status: 'partial' as const,
      settlements: [],
    };

    const first = computeSettlementUpdate(baseSale, 300, 'upi', 'Part payment', 'owner@shop.com', '2026-12-19T10:00:00Z');
    expect(first.amountPaid).toBe(500);
    expect(first.amountDue).toBe(500);
    expect(first.paymentStatus).toBe('partial');
    expect(first.paymentSplit).toEqual({ cash: 200, upi: 300, card: 0, kaatha: 500 });
    expect(first.settlements).toHaveLength(1);

    const second = computeSettlementUpdate(
      {
        ...baseSale,
        amount_paid: first.amountPaid,
        amount_due: first.amountDue,
        payment_status: first.paymentStatus,
        payment_split: first.paymentSplit,
        settlements: first.settlements,
      },
      500,
      'cash',
      'Final',
      'owner@shop.com',
      '2026-12-20T10:00:00Z',
    );
    expect(second.amountPaid).toBe(1000);
    expect(second.amountDue).toBe(0);
    expect(second.paymentStatus).toBe('paid');
    expect(second.paymentSplit).toEqual({ cash: 700, upi: 300, card: 0, kaatha: 0 });
    expect(second.settlements).toHaveLength(2);
  });
});

describe('getSalePaymentBreakdown with Kaatha', () => {
  it('separates upfront paid and kaatha due cleanly', () => {
    const res = getSalePaymentBreakdown({
      total: 1000,
      payment_mode: 'kaatha',
      payment_split: { cash: 400, upi: 0, card: 0, kaatha: 600 },
      amount_paid: 400,
      amount_due: 600,
    });
    expect(res).toEqual({ cash: 400, upi: 0, card: 0, kaatha: 600 });
  });

  it('returns full amount under kaatha for unpaid credit bill', () => {
    const res = getSalePaymentBreakdown({
      total: 750,
      payment_mode: 'kaatha',
    });
    expect(res).toEqual({ cash: 0, upi: 0, card: 0, kaatha: 750 });
  });
});
