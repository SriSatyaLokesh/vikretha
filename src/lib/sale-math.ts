export type LineDiscountMode = 'pct' | 'flat' | 'final_price';
export type OverallDiscountMode = 'pct' | 'flat';
export type PaymentMode = 'cash' | 'upi' | 'card' | 'split' | 'kaatha';
export type PaymentStatus = 'paid' | 'partial' | 'unpaid';
export type SettlementMode = 'cash' | 'upi' | 'card';

export interface PaymentSplit {
  cash: number;
  upi: number;
  card: number;
  kaatha?: number;
}

export interface KaathaSettlement {
  amount: number;
  mode: SettlementMode;
  note?: string | null;
  settled_at: string;
  settled_by: string | null;
}

export interface LineDiscountResult {
  lineGross: number;
  discountMode: LineDiscountMode | null;
  discountValue: number;
  discountAmount: number;
  discountPct: number;
  lineTotal: number;
}

export function round2(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(Math.max(value, min), max);
}

/**
 * Compute per-line discount math.
 * - `pct`: percentage off the line gross total (`0`–`100`).
 * - `flat`: currency amount off the line gross total (`0`–`lineGross`).
 * - `final_price`: bargained total price for the **entire line** (`0`–`lineGross`).
 */
export function computeLineDiscount(
  unitPrice: number,
  qty: number,
  mode?: LineDiscountMode | null,
  rawValue?: number | string | null,
): LineDiscountResult {
  const safePrice = Math.max(0, Number(unitPrice) || 0);
  const safeQty = Math.max(0, Number(qty) || 0);
  const lineGross = round2(safePrice * safeQty);

  const rawStr = rawValue == null ? '' : String(rawValue).trim();
  const parsedVal = rawStr === '' ? NaN : Number.parseFloat(rawStr);

  if (!mode || rawStr === '' || Number.isNaN(parsedVal)) {
    return {
      lineGross,
      discountMode: null,
      discountValue: 0,
      discountAmount: 0,
      discountPct: 0,
      lineTotal: lineGross,
    };
  }

  let discountAmount = 0;
  let normalizedValue = parsedVal;

  if (mode === 'pct') {
    normalizedValue = clamp(parsedVal, 0, 100);
    discountAmount = round2((lineGross * normalizedValue) / 100);
  } else if (mode === 'flat') {
    normalizedValue = clamp(parsedVal, 0, lineGross);
    discountAmount = round2(normalizedValue);
  } else if (mode === 'final_price') {
    const finalTotal = clamp(parsedVal, 0, lineGross);
    normalizedValue = round2(finalTotal);
    discountAmount = round2(lineGross - finalTotal);
  }

  const lineTotal = round2(Math.max(0, lineGross - discountAmount));
  const discountPct = lineGross > 0 ? round2((discountAmount / lineGross) * 100) : 0;

  return {
    lineGross,
    discountMode: mode,
    discountValue: normalizedValue,
    discountAmount,
    discountPct,
    lineTotal,
  };
}

export interface BillTotalsInput {
  lines: Array<{
    price: number;
    qty: number;
    discount_mode?: LineDiscountMode | null;
    discount_raw?: string;
  }>;
  extraOverallEnabled: boolean;
  overallMode: OverallDiscountMode;
  overallRaw: string;
}

export interface BillTotalsResult {
  grossSubtotal: number;
  itemDiscountTotal: number;
  itemDiscountPct: number;
  subtotalAfterItemDisc: number;
  extraOverallDiscount: number;
  extraOverallValue: number;
  totalDiscount: number;
  totalDiscountPct: number;
  total: number;
  lineResults: LineDiscountResult[];
}

export function computeBillTotals({
  lines,
  extraOverallEnabled,
  overallMode,
  overallRaw,
}: BillTotalsInput): BillTotalsResult {
  const lineResults = lines.map((line) =>
    computeLineDiscount(line.price, line.qty, line.discount_mode ?? null, line.discount_raw ?? ''),
  );

  const grossSubtotal = round2(lineResults.reduce((s, r) => s + r.lineGross, 0));
  const itemDiscountTotal = round2(lineResults.reduce((s, r) => s + r.discountAmount, 0));
  const itemDiscountPct =
    grossSubtotal > 0 ? round2((itemDiscountTotal / grossSubtotal) * 100) : 0;
  const subtotalAfterItemDisc = round2(Math.max(0, grossSubtotal - itemDiscountTotal));

  const parsedOverall = Number.parseFloat(overallRaw);
  const safeOverall = Number.isFinite(parsedOverall) ? parsedOverall : 0;

  let extraOverallDiscount = 0;
  let extraOverallValue = 0;

  if (extraOverallEnabled && safeOverall > 0 && subtotalAfterItemDisc > 0) {
    if (overallMode === 'pct') {
      extraOverallValue = clamp(safeOverall, 0, 100);
      extraOverallDiscount = round2((subtotalAfterItemDisc * extraOverallValue) / 100);
    } else {
      extraOverallValue = clamp(safeOverall, 0, subtotalAfterItemDisc);
      extraOverallDiscount = round2(extraOverallValue);
    }
  }

  const totalDiscount = round2(itemDiscountTotal + extraOverallDiscount);
  const totalDiscountPct =
    grossSubtotal > 0 ? round2((totalDiscount / grossSubtotal) * 100) : 0;
  const total = round2(Math.max(0, subtotalAfterItemDisc - extraOverallDiscount));

  return {
    grossSubtotal,
    itemDiscountTotal,
    itemDiscountPct,
    subtotalAfterItemDisc,
    extraOverallDiscount,
    extraOverallValue,
    totalDiscount,
    totalDiscountPct,
    total,
    lineResults,
  };
}

export interface KaathaPaymentResult {
  paidNow: number;
  amountDue: number;
  paymentStatus: PaymentStatus;
  split: PaymentSplit;
  overpaid: boolean;
}

export function computeKaathaPayment(
  total: number,
  cashRaw: string | number,
  upiRaw: string | number,
  cardRaw: string | number,
): KaathaPaymentResult {
  const safeTotal = round2(Math.max(0, Number(total) || 0));
  const cash = round2(Math.max(0, Number.parseFloat(String(cashRaw || 0)) || 0));
  const upi = round2(Math.max(0, Number.parseFloat(String(upiRaw || 0)) || 0));
  const card = round2(Math.max(0, Number.parseFloat(String(cardRaw || 0)) || 0));
  const paidNow = round2(cash + upi + card);
  const overpaid = paidNow > safeTotal + 0.01;
  const amountDue = round2(Math.max(0, safeTotal - paidNow));

  let paymentStatus: PaymentStatus = 'unpaid';
  if (amountDue <= 0.009) {
    paymentStatus = 'paid';
  } else if (paidNow > 0.009) {
    paymentStatus = 'partial';
  }

  return {
    paidNow,
    amountDue,
    paymentStatus,
    split: { cash, upi, card, kaatha: amountDue },
    overpaid,
  };
}

export interface SettlementSaleLike {
  total: number;
  payment_mode?: string;
  payment_split?: { cash?: number; upi?: number; card?: number; kaatha?: number } | null;
  amount_paid?: number;
  amount_due?: number;
  payment_status?: PaymentStatus;
  settlements?: KaathaSettlement[];
}

export interface SettlementUpdateResult {
  amountPaid: number;
  amountDue: number;
  paymentStatus: PaymentStatus;
  paymentSplit: PaymentSplit;
  settlement: KaathaSettlement;
  settlements: KaathaSettlement[];
}

export function computeSettlementUpdate(
  sale: SettlementSaleLike,
  amount: number,
  mode: SettlementMode,
  note: string | null | undefined,
  settledBy: string | null,
  settledAtIso: string = new Date().toISOString(),
): SettlementUpdateResult {
  const total = round2(Math.max(0, Number(sale.total || 0)));
  const currentDue = round2(
    sale.amount_due != null
      ? Math.max(0, Number(sale.amount_due))
      : sale.payment_mode === 'kaatha'
        ? Math.max(0, total - Number(sale.amount_paid || 0))
        : 0,
  );
  const currentPaid = round2(
    sale.amount_paid != null ? Math.max(0, Number(sale.amount_paid)) : Math.max(0, total - currentDue),
  );

  const settleAmount = round2(clamp(Number(amount) || 0, 0, currentDue));
  if (settleAmount <= 0) {
    throw new Error('Settlement amount must be greater than 0 and not exceed the due balance.');
  }

  const nextAmountPaid = round2(currentPaid + settleAmount);
  const nextAmountDue = round2(Math.max(0, total - nextAmountPaid));
  const nextStatus: PaymentStatus = nextAmountDue <= 0.009 ? 'paid' : 'partial';

  const prevSplit = sale.payment_split || {};
  const nextSplit: PaymentSplit = {
    cash: round2(Number(prevSplit.cash || 0) + (mode === 'cash' ? settleAmount : 0)),
    upi: round2(Number(prevSplit.upi || 0) + (mode === 'upi' ? settleAmount : 0)),
    card: round2(Number(prevSplit.card || 0) + (mode === 'card' ? settleAmount : 0)),
    kaatha: nextAmountDue,
  };

  const settlement: KaathaSettlement = {
    amount: settleAmount,
    mode,
    note: note && String(note).trim() ? String(note).trim() : null,
    settled_at: settledAtIso,
    settled_by: settledBy || null,
  };

  const prevSettlements = Array.isArray(sale.settlements) ? sale.settlements : [];
  return {
    amountPaid: nextAmountPaid,
    amountDue: nextAmountDue,
    paymentStatus: nextStatus,
    paymentSplit: nextSplit,
    settlement,
    settlements: [...prevSettlements, settlement],
  };
}
