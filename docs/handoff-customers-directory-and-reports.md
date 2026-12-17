# Session Handoff — `feat/customers-directory-and-reports`

## Branch & Environment
- **Branch:** `feat/customers-directory-and-reports` (created from `upstream/main` — `e8f4eed`)
- **Firebase Plan Constraint:** **100% Firebase Spark (Free) Tier** compatible (no Cloud Functions; client-side + Firestore Security Rules only).

---

## Completed Work

1. **Plug-and-Play Customer Repository (`lib/customers.js`):**
   - Centralized customer CRUD, phone/email/GSTIN validation, `upsertCustomerOnSale`, `adjustCustomerBilledTotal`, `getCustomerBills`, and `resolveCustomerIdByPhone`.
   - New customers use Firestore auto-generated unique IDs (`shops/{shopId}/customers/{customerId}`) with mutable `phone`, `name`, `email`, `gstin`, `note`, `salesCount`, and `totalBilled`.
   - **Phone Index (`customer_phone_index/{phoneKey}`):** Single-doc lookup storing `{ customerId, name, updatedAt }` (`allow get` for `billing.create`/`customers.view`, `allow list: if false` in `firestore.rules`) so cashiers can auto-fill customer names and upsert returning customers at checkout without duplicates while keeping the customer directory private.
   - **Temporary Migration Helpers (marked `@deprecated` / `TODO(remove-future-release)`):**
     - `ensureAllCustomersBackfilled(customers)` — One-time shop-wide backfill guarded by `shops/{SHOP_ID}/summary/customers_backfill` (`done: true, version: 2`) so `sales` is scanned at most once across all users and `customer_phone_index` has `name` populated.
     - `syncCustomerStatsFromBills(cust, bills)` — Lazy per-customer fallback sync.

2. **Navigation, Routing & Keyboard UX (`app.js`, `lib/rbac.js`, `styles/main.css`):**
   - Added **Customers** to the desktop sidebar and `#/customers` + `#/customers/:id` routes gated by `customers.view`.
   - Mobile bottom nav shows all items when `<= 5` are authorized; when `> 5`, keeps `Dashboard`, `Sale`, `Inventory`, `Reports`, `Settings` in the bottom bar and places overflow items (`Customers`) in a clickable **"More"** menu (`#mobile-more-wrap`) in the mobile header.
   - Keyboard shortcuts: `Alt+C` (Customers), `/` or `F2` (focus search), `Alt+N` / `Alt+A` (Add Customer), `Ctrl+Enter` / `Cmd+Enter` (save form/modal), `Enter`/`Space` (open row), `Esc` (close slide-over/menu/modal).

3. **Dedicated Customers Screen (`modules/customers.js`):**
   - `#/customers`: Searchable, sortable directory (Name, Phone, Email/GSTIN, Sales Count, Total Billed, Last Sale) + **Add Customer** modal.
   - `#/customers/:id`: Editable customer profile (`name`, `phone`, `email`, `gstin`, `note`), owner-only delete, summary stats, and past bills list.

4. **Read-Only Customers in Reports & Slide-Over (`modules/reports.js`):**
   - `#/reports/customers` is strictly read-only with a summary KPI bar and per-customer **Sales**, **Total Billed**, **Avg Bill**, and **Last Sale** columns.
   - Clicking a customer row opens the `#rpt-detail-overlay` slide-over (matching Sale Report) with stats, metadata, recent bills, and an **Edit Customer Info →** button routing to `#/customers/<id>`.

5. **Billing, Amendment & Receipt Integration (`modules/billing.js`, `modules/reports.js`, `modules/receipt.js`, `scripts/backfill-customers.js`):**
   - Checkout writes `customer_id` on `sales` and atomically increments `salesCount` & `totalBilled` on the customer doc.
   - Billing phone input auto-fills, updates, or clears `#customer-name` when digits change (tracked via `dataset.autofilled` so manual name edits are preserved), and works for cashiers via `lookupCustomerByPhone`.
   - Fixed `submitSale()` in `modules/billing.js` to use `new FieldPath('sizes', item.size_key, 'stock')` when decrementing per-size stock so size keys containing `/` (e.g. `Black/9`) do not fail Firestore field-path validation.
   - Sale amendment (`_saveEdit`) adjusts `totalBilled` via `adjustCustomerBilledTotal`.
   - Sale Detail and Receipt customer links route to `#/customers/<id>`.

---

## Verification Status
- `node --check` passed on all modified/added JS files: `app.js`, `lib/rbac.js`, `lib/customers.js`, `modules/customers.js`, `modules/billing.js`, `modules/reports.js`, `modules/receipt.js`, `scripts/backfill-customers.js`.
- Verified live by user: `firestore.rules` deployed, cashier phone auto-fill and name clearing/updating on digit edits confirmed working.
- **Pending for Future Release:**
  1. When manually requested, remove `ensureAllCustomersBackfilled` (`TODO(remove-future-release)`).
  2. Optional follow-up: `modules/inventory.js` still uses string-interpolated `sizes.${sizeKey}.stock` in batch restock/delete (`lines 2210, 2807, 3187`); switch to `FieldPath` if restocking/deleting batches with `/` in size keys.
