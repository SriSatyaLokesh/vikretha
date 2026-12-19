# Spec & Implementation Plan: Per-Item Discounts, Bargain Pricing & Kaatha Sales

**Branch:** `feat/sale-discounts-and-kaatha` (from `upstream/main` @ `67d513c`)

---

## 1. Confirmed Scope

| # | Feature | Behavior |
|---|---|---|
| 1 | Per-item discount | Each cart line supports its own discount independent of other items (`%`, flat `₹`, or line-total `Final` price). |
| 2 | Combined discount + extra overall discount | Live summary displays total item-wise discount (`₹` and `%`) right at the **`Add extra overall discount`** checkbox. Checking it reveals the overall `%` / `₹` input, which applies to the **remaining subtotal after item discounts**. |
| 3 | Bargain / Final Price field | Setting a flat price on a line applies to the **entire line total** (e.g., `qty 2 × ₹720 = ₹1,440` → entering `500` makes the line total `₹500`, showing `₹940 off (65.3%)`). |
| 4 | Kaatha / Credit sale | Supports both **full Kaatha** (`₹0` paid now) and **partial Kaatha** (part Cash/UPI/Card now, remainder on Kaatha). |
| 5 | Kaatha customer & note rules | Customer **Name** is mandatory. **Mobile No** and **Sale Note** (new field) are optional by default, and the **owner can configure each as mandatory or optional** per shop. |
| 6 | Per-shop toggle | Kaatha is enabled/disabled **per shop** via Firestore shop config (`shops/{SHOP_ID}/config/main`). Disabled by default unless turned on by the owner. |
| 7 | Kaatha Settlement (in this phase) | Record full or partial repayments (`cash`, `upi`, `card`) against a Kaatha / partial sale directly from **Sale Details** in Reports, updating `amount_paid`, `amount_due`, `payment_status`, `payment_split`, and appending a `settlements[]` audit history entry. |
| 8 | Dashboard revenue (TBD) | Accrual vs. cash-basis treatment for Kaatha sales in Dashboard / daily & monthly summaries will be discussed separately. |

---

## 2. Calculation Rules

All currency calculations are rounded to 2 decimal places (`round2`).

### Per-Line Calculations
For each cart line with `unitPrice = line.price`, `qty = line.qty`, and `lineGross = round2(unitPrice × qty)`:

| Mode | Input Meaning | `lineDiscount` | `lineTotal` | `lineDiscountPct` |
|---|---|---|---|---|
| `none` | No discount | `0` | `lineGross` | `0%` |
| `pct` | `%` off line (`0`–`100`) | `round2(lineGross × clamp(val, 0, 100) / 100)` | `round2(lineGross - lineDiscount)` | `clamp(val, 0, 100)` |
| `flat` | `₹` off line (`0`–`lineGross`) | `round2(clamp(val, 0, lineGross))` | `round2(lineGross - lineDiscount)` | `lineGross > 0 ? round2(lineDiscount / lineGross × 100) : 0` |
| `final_price` | Bargained **total** for the entire line (`0`–`lineGross`) | `round2(lineGross - clamp(val, 0, lineGross))` | `round2(clamp(val, 0, lineGross))` | `lineGross > 0 ? round2(lineDiscount / lineGross × 100) : 0` |

### Bill-Level Calculations
```text
grossSubtotal         = round2(sum(lineGross))
itemDiscountTotal     = round2(sum(lineDiscount))
itemDiscountPct       = grossSubtotal > 0 ? round2(itemDiscountTotal / grossSubtotal × 100) : 0
subtotalAfterItemDisc = round2(grossSubtotal - itemDiscountTotal)

extraOverallDiscount  = extraOverallEnabled
  ? (discMode === 'pct'
      ? round2(subtotalAfterItemDisc × clamp(discNum, 0, 100) / 100)
      : round2(clamp(discNum, 0, subtotalAfterItemDisc)))
  : 0

totalDiscount         = round2(itemDiscountTotal + extraOverallDiscount)
totalDiscountPct      = grossSubtotal > 0 ? round2(totalDiscount / grossSubtotal × 100) : 0
total                 = round2(subtotalAfterItemDisc - extraOverallDiscount)
```

### Batch Allocation Consistency
```text
extraRatio = subtotalAfterItemDisc > 0 ? total / subtotalAfterItemDisc : 1
effectiveUnitPrice = line.qty > 0 ? (line.lineTotal × extraRatio) / line.qty : 0
```

### Payment Breakdown & Settlement
```text
Full Cash / UPI / Card : amountPaid = total, amountDue = 0, paymentStatus = 'paid'
Full Kaatha            : amountPaid = 0,     amountDue = total, paymentStatus = 'unpaid'
Partial Kaatha         : paidNow = clamp(cash + upi + card, 0, total)
                         amountPaid = paidNow
                         amountDue  = round2(total - paidNow)
                         paymentStatus = amountDue <= 0 ? 'paid' : (amountPaid > 0 ? 'partial' : 'unpaid')
```

When settling an existing Kaatha / partial sale:
```text
settleAmount      = clamp(enteredAmount, 0, currentAmountDue)
nextAmountPaid    = round2(currentAmountPaid + settleAmount)
nextAmountDue     = round2(Math.max(0, total - nextAmountPaid))
nextPaymentStatus = nextAmountDue <= 0.009 ? 'paid' : 'partial'
nextPaymentSplit  = updated { cash, upi, card, kaatha: nextAmountDue }
```
Each settlement appends an entry to `settlements[]`:
```ts
{
  amount: number;
  mode: 'cash' | 'upi' | 'card';
  note?: string | null;
  settled_at: string; // ISO timestamp (server-safe inside arrays)
  settled_by: string | null;
}
```

---

## 3. Data Model Changes (Backward Compatible)

### Shop Settings — `shops/{SHOP_ID}/config/main`
```ts
kaathaEnabled?: boolean;        // default: false
kaathaRequirePhone?: boolean;   // default: false
kaathaRequireNote?: boolean;    // default: false
```

### Sale Document — `shops/{SHOP_ID}/sales/{saleId}`
```ts
subtotal: number;
item_discount_total?: number;
overall_discount?: number;
overall_discount_mode?: 'pct' | 'flat';
overall_discount_value?: number;
discount: number;
discount_pct?: number;
total: number;

note?: string | null;
payment_mode: 'cash' | 'upi' | 'card' | 'split' | 'kaatha';
payment_split: { cash: number; upi: number; card: number; kaatha?: number } | null;
payment_status?: 'paid' | 'partial' | 'unpaid';
amount_paid?: number;
amount_due?: number;
settlements?: KaathaSettlement[];
```

### Sale Line Item — `sales/{saleId}.items[]`
```ts
price: number;
qty: number;
line_gross?: number;
discount_mode?: 'pct' | 'flat' | 'final_price' | null;
discount_value?: number;
discount_amount?: number;
discount_pct?: number;
line_total: number;
line_cost: number;
line_profit: number;
```

---

## 4. Files to Update

1. `src/lib/sale-math.ts` (new): Pure helpers for per-line discounts, combined totals, Kaatha payment calculation, and settlement math.
2. `src/lib/shop-context.tsx`: Add `kaathaEnabled`, `kaathaRequirePhone`, `kaathaRequireNote` to `ShopDocConfig` & `deriveShopMeta`.
3. `src/components/settings/SettingsWorkspace.tsx` & `src/pages/SettingsPage.tsx`: Owner Kaatha configuration card in Shop settings tab.
4. `src/components/billing/BillingWorkspace.tsx` & `src/pages/BillingPage.tsx`: Per-item discount controls, bargain `Final` price mode, combined discount summary + `Add extra overall discount` checkbox, Sale Note field, Kaatha mode (full/partial) gated by `kaathaEnabled`, and sticky mobile search bar with quick-add results (`lg:grid-rows-[auto_1fr]` on desktop).
5. `src/components/billing/SaleConfirmationView.tsx`: Show Paid Now & Kaatha Due for credit sales.
6. `src/lib/receipt-canvas.ts` & `src/components/receipt/ReceiptView.tsx`: Per-item discounts, combined discount breakdown, sale note, Kaatha Due, and WhatsApp text update.
7. `src/lib/export-xlsx.ts`: Add `kaatha` to `SalePaymentBreakdown`, fix `getSalePaymentBreakdown`, and export discount/Kaatha/note columns.
8. `src/components/reports/report-helpers.ts`, `src/components/reports/ReportsWorkspace.tsx`, `src/components/reports/SaleDetailSheet.tsx`, & `src/pages/ReportsPage.tsx`: Kaatha filter pill, Kaatha Due summary metric, sale note search, discount/Kaatha display, and **Record Settlement / Mark Paid** flow (including `settled_by` audit log) in `SaleDetailSheet`.
9. `firestore.rules`: Dedicated `allow update` rule for Kaatha settlements restricting writes to `['amount_paid', 'amount_due', 'payment_status', 'payment_split', 'settlements']`, enforcing `amount_due >= 0`, `amount_paid >= 0`, `amount_due <= resource.data.total`, and valid `payment_status`.

---

## 5. Deferred / Future Discussion
- Dashboard & summary revenue rules (accrual vs. cash basis for Kaatha sales).
- Customer directory aggregate `totalDue` / Kaatha ledger view.
