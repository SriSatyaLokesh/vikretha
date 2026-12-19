# Session Handoff — `feat/sale-discounts-and-kaatha`

## Branch & Environment
- **Branch:** `feat/sale-discounts-and-kaatha` (created from `upstream/main` — `67d513c`)
- **Upstream Remote:** `https://github.com/SriSatyaLokesh/vikretha.git` (`upstream`)
- **Firebase Plan Constraint:** **100% Firebase Spark (Free) Tier** compatible (client-side + existing Firestore collections only; no Cloud Functions).
- **Spec:** [sale-discounts-and-kaatha.md](./spec/sale-discounts-and-kaatha.md)

---

## Completed Work

1. **Pure Math Helpers (`src/lib/sale-math.ts`, `tests/unit/sale-math.test.ts`):**
   - `computeLineDiscount` supporting `%`, flat `₹`, and line-total `final_price` bargain mode (e.g., `qty 2 × ₹720 = ₹1,440 → ₹500` gives `₹940 off / 65.28%`).
   - `computeBillTotals` applying the optional extra overall discount strictly to the **remaining subtotal after item discounts**.
   - `computeKaathaPayment` handling full (`₹0` paid) and partial Kaatha payments with overpayment detection.
   - `computeSettlementUpdate` supporting unlimited partial installments, accumulating `payment_split`, flipping `payment_status` (`partial` → `paid`), and appending `{ amount, mode, note, settled_at, settled_by }` to `settlements[]`.

2. **Per-Shop Kaatha Configuration (`src/lib/shop-context.tsx`, `src/components/settings/SettingsWorkspace.tsx`, `src/pages/SettingsPage.tsx`):**
   - Added `kaathaEnabled`, `kaathaRequirePhone`, and `kaathaRequireNote` to `ShopDocConfig` (`shops/{SHOP_ID}/config/main`, all defaulting to `false`).
   - Added owner-only **Kaatha (Credit / Pay Later)** card in the **Shop & Tax** settings tab.

3. **Sale Creation, Mobile Sticky Search & Confirmation (`src/components/billing/BillingWorkspace.tsx`, `src/pages/BillingPage.tsx`, `src/components/billing/SaleConfirmationView.tsx`):**
   - Inline per-item discount / bargain controls (`%` | `₹` | `Final`) with live `₹ off (%)` feedback and strikethrough gross vs. net line total.
   - Item-discount summary line paired with the **`Add extra overall discount`** checkbox.
   - New **Sale Note** field (optional by default; required on Kaatha when `kaathaRequireNote` is enabled).
   - **Kaatha** payment mode (hidden unless `kaathaEnabled` is true) with mandatory customer name, configurable phone/note requirements, and optional upfront Cash/UPI/Card inputs for partial Kaatha.
   - Accurate per-item batch revenue allocation using each item's discounted unit price scaled by `extraRatio`.
   - Sticky search bar on small screens (`< lg`) with a quick-add dropdown list (up to 6 matches) so cashiers scrolled into the cart don't have to scroll back up. Desktop uses `lg:grid-rows-[auto_1fr]` so the search bar sits tight above the catalog with no empty gap or dropdown.
   - Sale confirmation screen displays **Total Payable**, **Paid**, and **Kaatha Due** for credit sales.

4. **Receipts (`src/lib/receipt-canvas.ts`, `src/components/receipt/ReceiptView.tsx`):**
   - Added per-item discount lines, split discount breakdown (`Item` + `Extra` + `Total`), Sale Note, `Paid Now` / `Kaatha Due`, and WhatsApp share text updates.

5. **Reports, Export & Kaatha Settlement (`src/lib/export-xlsx.ts`, `src/components/reports/report-helpers.ts`, `src/components/reports/ReportsWorkspace.tsx`, `src/components/reports/SaleDetailSheet.tsx`, `src/pages/ReportsPage.tsx`):**
   - Extended `SalePaymentBreakdown` with `kaatha` and fixed `getSalePaymentBreakdown` so Kaatha due is never counted as Cash.
   - Added `Kaatha` filter pill, `Kaatha Due` summary card and row badge, note search, and Excel export columns (`Item Discounts`, `Extra Discount`, `Payment Status`, `Kaatha Due`, `Note`).
   - Added **Record Settlement** flow inside `SaleDetailSheet` supporting multiple partial installments (`cash | upi | card`, optional note, quick fill full balance) and full **Settlement History** log showing amount, mode, date/time, note, and `settled_by`.

6. **Firestore Security Rules (`firestore.rules`):**
   - Added a dedicated `allow update` rule on `/shops/{shopId}/sales/{saleId}` for Kaatha settlements:
     - Permitted for `sales.amend`, `billing.create`, or `reports.view`.
     - Restricts `affectedKeys()` strictly to `['amount_paid', 'amount_due', 'payment_status', 'payment_split', 'settlements']`.
     - Enforces `amount_due >= 0`, `amount_paid >= 0`, `amount_due <= resource.data.total`, and `payment_status in ['paid', 'partial', 'unpaid']`.
   - No other collection rules required changes (`config/main` is already owner-writable; `sales` create rule accepts all new optional fields).

---

## Action Required Before Testing Live Settlement
Deploy the updated `firestore.rules` to Firebase (`npm run deploy-rules` or paste into **Firebase Console → Firestore Database → Rules → Publish**). Without deploying the rule, Kaatha settlement returns `Missing or insufficient permissions.`

---

## Verification Status
- `npm run typecheck`: passed (`tsc --noEmit`).
- `npm run build`: passed (`vite build`).
- `npm run test:run`: **22 passed (22 test files), 106 passed (106 tests)**.
- Live UI tested by user for per-item discounts, bargain pricing, Kaatha creation, sticky mobile search, and desktop grid alignment. Settlement needs re-test after publishing `firestore.rules`.

## Deferred / Next Steps
1. Publish updated `firestore.rules` and verify partial/multi-installment Kaatha settlement end-to-end.
2. Decide Dashboard & `daily_summary`/`monthly_summary` accrual vs. cash-basis revenue rules for Kaatha sales.
3. Optional: add Customer Directory aggregate `totalDue` / Kaatha ledger view.
4. Open PR from `feat/sale-discounts-and-kaatha` into `upstream/main` (`SriSatyaLokesh/vikretha`).
