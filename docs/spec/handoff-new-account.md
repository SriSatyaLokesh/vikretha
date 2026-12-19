# Cross-System / New-Account Handoff Guide (`feat/react-ui-ux-overhaul`)

> **Use this document when resuming this UI/UX overhaul on another machine or AI account.**
> Everything required to continue cleanly from Step 5 through Step 8—without losing context or re-auditing `upstream/main`—is documented below.

---

## 1. Repository, Branch & Local Setup

- **Target Repo & Remotes:**
  - `upstream`: `https://github.com/SriSatyaLokesh/vikretha.git` (`vikretha` — feature branch pushes here)
  - `origin`: `https://github.com/puneethkanna/sumukha.git`
- **Active Branch:** `feat/react-ui-ux-overhaul` (branched from `upstream/main`, tracks `upstream`)
- **Commands on a New Machine:**
  ```bash
  git fetch --all
  git checkout -b feat/react-ui-ux-overhaul upstream/feat/react-ui-ux-overhaul  # or git checkout feat/react-ui-ux-overhaul && git pull
  npm install
  ```
- **Uncommitted / Ignored Local Files to Recreate on New System:**
  1. **`shop.config.js`** (at repo root, gitignored or fork-specific): copy from `shop.config.js.template` and add your Firebase config (`FIREBASE_CONFIG`, `SHOP_ID`, `SHOP_NAME`, etc.). Root `./shop.config.js` is served dynamically in dev and copied unbundled into `dist/shop.config.js` on build.
  2. **Project AI Skills (optional, `.agents/skills/` is gitignored):** `shadcn`, `impeccable`, `performance`, `seo`, `better-colors`, `better-accessibility`, `oklch-skill`, `color-system`, `dark-mode-design`, `theming-system`, and `color-expert` are tracked in `skills-lock.json` (`npx skills install` restores them). Continue following global rules in `.gemini/rules/keyboard-accessibility.md`, `docs/spec/react-ui-ux-overhaul-plan.md`, and `docs/handoff-theme-redesign.md`.
- **Verification Gate (must pass after every step):**
  ```bash
  npx tsc --noEmit && npm run build && npx vitest run
  ```

---

## 2. Architecture & Reference Baseline

- **Ground Truth Reference:** Always inspect `upstream/main` directly when implementing Steps 5–7:
  - `git show upstream/main:modules/<module>.js`
  - `git show upstream/main:lib/<helper>.js`
  - `git show upstream/main:app.js`
  - Original feature specs in `docs/spec/` (`batch-restock-and-delete-plan.md`, `customers-directory-and-reports-plan.md`, `inventory-pricing-barcode-spec.md`, `item-batch-breakdown-plan.md`, `reports-profit-filters-and-info-plan.md`, `stock-by-batches-screen-plan.md`, `react-ui-ux-overhaul-plan.md`).
- **Golden Constraints:**
  1. Zero backend/Firestore schema changes (`/shops/{SHOP_ID}/...`, `firestore.rules`, RBAC precedence `owner > user_permissions > role_permissions > ROLE_DEFAULTS`).
  2. Root `./shop.config.js` stays runtime-loaded; Vite stays `base: './'` with `HashRouter` (`/#/route`) for zero-config GitHub Pages & Cloudflare Pages deployment.
  3. WCAG 2.1/2.2 AA contrast + `vitest-axe` zero violations (`never` nest `<button>` inside `<button>`; keep accessible labels; wrap forms with `DirtyGuardDialog`).
  4. **Critical Existing-Test Guardrails:**
     - `tests/components/inventory.test.tsx`: When `canViewCostPrice === false`, NEVER render the text `"Purchase"` anywhere in the visible Inventory table/toolbar (use `"Stock Batch"` / `"All Batches"` / `"Cost Price"` only when gated or `"Batch"` labels). Keep modal labels `Item Name`, `Selling Price`, `Barcode`, button `Save Item`, alert containing `already used`, and Escape `Discard unsaved changes?`.
     - `tests/components/billing-pos.test.tsx`: Keep `"Increase quantity of ..."` unique on the cart item button (use distinct aria-label `"Add one more ..."` on inline product card steppers).
     - `tests/components/dashboard-reports-customers.test.tsx`: Keep `'Bill ID'`, `'Date'`, `'Customer'`, `'Payment Mode'`, `'Items'`, `'Total'`, `'Customer Phone'` (optional), `'COGS'`, `'Gross Profit'` exact keys in `buildSalesExportRows`.
     - `tests/components/app-authenticated.test.tsx`: Update its `vi.mock('firebase/firestore', ...)` whenever `App.tsx`, `DashboardPage.tsx`, or other auto-loaded pages start calling new Firestore SDK exports (e.g., `onSnapshot`, `setDoc`, `serverTimestamp`).

---

## 3. Completed Work (Steps 0–8 — ALL COMPLETE)

> All parity migration steps (Steps 0–8) and post-migration UI polish fixes (cart top spacing, full-width customer phone row, and `ItemFormDialog` overflow fix) are complete and verified (`npx tsc --noEmit && npm run build && npx vitest run`: **21 test files / 93 tests PASS** on `upstream/feat/react-ui-ux-overhaul`). See `docs/spec/full-parity-migration-plan.md` for the full step-by-step ledger, tech stack, commit history, and optional follow-ups.

- **Base React UI/UX Overhaul (already committed before parity push):**
  - Vite + React 19 + TypeScript + Tailwind CSS v4 + 17 `shadcn/ui` primitives + `vite-plugin-pwa`, 11 contrast-audited palettes (`src/lib/themes.ts`, `ThemeProvider.tsx`), `AppShell`, `CommandPalette`, `ShortcutHelpDialog`, `DirtyGuardDialog`, `DataTable`, `AreaChart`, plus initial pages.
- **Step 1 — Core Libraries & Schemas (`src/lib/*`) [DONE]:**
  - `src/lib/costing.ts`: Extended `InventoryItemRecord`, `InventorySizeEntry`, `InventoryVariant`, `BatchItemEntry`, `PurchaseBatchRecord`; added `getInventoryStockTotal`, `getInventoryThreshold`, `isInventoryLowStock` (strict `< threshold`), `getItemBatchBreakdown` (FIFO batch breakdown + unbatched opening stock), `slugifySizeKey`.
  - `src/lib/customers.ts`: Fixed `upsertCustomerOnSale` `customer_phone_index` empty-name overwrite regression; ported `syncCustomerStatsFromBills`, `ensureAllCustomersBackfilled`.
  - `src/lib/export-xlsx.ts`: Ported `getSalePaymentBreakdown`; extended `buildSalesExportRows` with `Qty`, `Subtotal`, `Discount`, `Cash`, `UPI`, `Card`, `Margin %`; added `buildInventoryExportRows` & `exportInventoryToExcel` (expanding `has_colors && variants` and `hasSizes && sizes`).
  - `src/lib/receipt-canvas.ts`: Full thermal Canvas 2D renderer with logo/`themeColor` wordmark, zero-padded `BILL #`, localized `DATE`, 4-col `ITEM | QTY | RATE | AMT` wrapped table + `size_label`, `SUBTOTAL`/`DISCOUNT`/double separators, `CUSTOMER`/`PHONE`, 3px thermal grain, **Code 39 barcode**, async `loadReceiptLogo` + `renderReceiptToCanvas`.
- **Step 2 — Auth, Shell Live Config & Shortcuts [DONE]:**
  - `src/lib/shop-context.tsx`: `ShopConfigProvider` & `useShopConfig()` holding live `shops/{SHOP_ID}/config/main` (`shopName`, `receiptLogoUrl`, `purchaseGstPct`, `sellingGstPct`, `loginTagline`, `loginDesc`, `loginFeatures`, `receiptFooter`, `accessMode`).
  - `src/pages/AuthPage.tsx`: Reads `config/main` for login branding, safe JSX tagline renderer, `"Resend Email"` after reset, `auth/network-request-failed` & `auth/user-disabled` mappings.
  - `src/pages/UnauthorizedPage.tsx`: Handles `accessMode` (`invite_only` vs `request_access`) + `shops/{SHOP_ID}/access_requests/{email}` submission.
  - `src/App.tsx`, `AppShell.tsx`, `src/lib/shortcuts.ts`: 700ms bootstrap retry, `staff_profiles/{email}` active sign-in upsert, live `shopName`/`logoUrl`/`document.title`, unauthorized redirect toast, `F2`/`/` search focus, `Esc` search clear/blur, `Alt+C`, `Alt+N`/`A` (`[data-shortcut-add="true"]`), dialog `Ctrl+Enter` (`[data-dialog-primary="true"]`).
- **Step 3 — Billing POS & Receipt Full Parity [DONE]:**
  - `src/components/billing/BillingWorkspace.tsx`, `VariantPickerDialog.tsx`, `SaleConfirmationView.tsx`, `SaveAdhocPromptDialog.tsx`, `src/pages/BillingPage.tsx`: Type/Brand filters, barcode/color badges, `Alt+1..5` keybadges & quick-pick, sibling inline card steppers, full `has_colors`/`variants` + `hasSizes` metadata (`W:`, `PSI:`) + `color_variant` barcode scan + keyboard picker + stock decrement on checkout, live phone validation + `<datalist>` + cashier `lookupCustomerByPhone` fallback, split `Fill` + `#split-balance` + `Auto-fill`, sticky mobile cart bar, post-sale ad-hoc Save-to-Inventory prompt & live `hasPendingWrites` confirmation screen.
  - `src/components/receipt/ReceiptView.tsx`, `src/pages/ReceiptPage.tsx`: Visible Canvas 2D thermal preview, itemized details, Web Share API PNG file fallback + `WHATSAPP_NUMBER` fallback, `← Back to {homeLabel}`.
- **Step 4 — Inventory Items, Variants, GST/Margin, Multi-Filters & Batch Links [DONE]:**
  - `src/lib/batches.ts`: Exported `createPurchaseBatch` & `appendItemsToBatch` (updates `batches`, optional `inventory` stock/sizes/WAC, `daily_summary/{date}` `batch_cost`/`batch_count`).
  - `src/pages/InventoryPage.tsx`: Reads `/inventory/:tab` (`useParams`), subscribes to `batches` when `batches.manage` is enabled, reads `purchaseGstPct`/`sellingGstPct` from `useShopConfig()`, persists all fields (`unitType`, `type`, `brand`, `color`, `has_colors`, `has_sizes`, `variants`, `sizes`, `selling_gst_*`, `purchase_gst_*`, `costing_method: 'wac'`, `batch_id`), and executes `pendingRestock`/Restock batch logging + `handleQuickCreateBatch`. (Currently renders placeholder `Stock by Batches` pane ready for Step 5.)
  - `src/components/inventory/{InventoryWorkspace,ItemFormDialog,ItemBatchBreakdownDialog,QuickBatchDialog,types}.ts`: Full Add/Edit item form with variants (`Has Colors` + nested `Has Sizes` and standalone `Has sizes?`), Selling/Purchase GST + live margin, Restock Assistant w/ batch logging, Batch breakdown modal, multi-select Batch/Type/Brand + price filters, `Name`/`Low Stock` toggle, and unit tests (`tests/unit/batches.test.ts` 3/3, `tests/components/inventory.test.tsx` 6/6).

---

## 4. Reference Specs for Steps 5–8 (Implemented & Verified)

### Step 5: Inventory `"Stock by Batches"` Tab & Full Batch CRUD
**Upstream reference:** `git show upstream/main:modules/inventory.js` (lines `337–436`, `608–666`, `2357–3225`), plus `docs/spec/stock-by-batches-screen-plan.md` and `docs/spec/batch-restock-and-delete-plan.md`.
- **Files to create/modify:** `src/lib/batches.ts`, `src/components/inventory/StockByBatchesTab.tsx`, `src/components/inventory/BatchModals.tsx` (New Batch, Edit Qty, Tag Items, Delete Batch), `src/components/inventory/InventoryWorkspace.tsx`, `src/pages/InventoryPage.tsx`, `tests/components/inventory.test.tsx`.
- **Requirements:**
  1. Render `StockByBatchesTab` inside the `batches` tab of `InventoryWorkspace` (synced with `#/inventory/batches`):
     - Search (`batch or item`), Status filter (`all` | `open` | `sold_out`), Date filter (`YYYY-MM-DD`), `Reset` button, `+ New Batch` button.
     - Expandable batch cards showing batch `label || batch_id`, `date`, `Open`/`Sold Out` badge, `Total Cost` (if `cost_price.view`), `Sold {sold_qty}/{total_qty}`, `+ Tag Items` (if open), `Delete` button, and per-item table (`Item` + `size_key`, `Bought`, `Sold`, `Remaining`, optional `Unit Cost`, `Edit Qty` button).
  2. **`+ New Batch` Dialog:** Date, optional Label, dynamic item rows (`Select item...`, conditional `hasSizes` size `<select>`, `Qty`, `Unit Cost` pre-filled with `purchase_price` if `cost_price.view`), live summary (`Total Batch Cost`, `Projected Revenue`, `Projected Profit`), saving via `createPurchaseBatch` (`skipInventoryUpdate: false` -> updates inventory `stock`/`sizes`, cumulative WAC, and `daily_summary/{date}` `batch_cost` & `batch_count`).
  3. **`Edit Batch Item Qty` Dialog:** Edit `qty_bought` (`>= qty_sold`) and `unit_cost` (if `cost_price.view`), preview inventory delta (`curInvStock + delta`), update batch item (`qty_bought`, `qty_remaining`, `line_cost`, `unit_cost`), batch totals & `status` (`sold_out` if `sold_qty >= total_qty`), `daily_summary/{date}.batch_cost` delta, inventory `stock`/`sizes.{size_key}.stock`, and recompute item WAC across remaining batch entries.
  4. **`+ Tag Items` Dialog:** Searchable checklist of untagged items (with `"Show all items (including tagged)"` checkbox), showing Stock, Allocated, Sell price, editable `Qty` (default unallocated qty or `1`), editable `Unit Cost`, appending to batch (`status: 'open'`), setting `inventory/{id}.batch_id`, and incrementing `daily_summary/{date}.batch_cost`.
  5. **`Delete Batch` Dialog:** Confirmation with `"Also delete items from inventory"` checkbox:
     - Unchecked: detag `inventory` docs whose `batch_id === batch.id` to next open batch ID or `null`.
     - Checked: delete exclusive items (not in any other batch); for shared items, subtract remaining batch qty from `stock` & `sizes.{size_key}.stock`, recompute `purchase_price` via `recomputeWACOnBatchRemoval`, update `batch_id`.
     - Decrement `daily_summary/{batch.date}` (`batch_cost`, `batch_count`) and delete batch doc using chunked `writeBatch` (`<= 450` ops per batch commit).

---

### Step 6: Customers (`/customers/:id`) & Reports Full Multi-Tab + Amend Parity
**Upstream reference:** `git show upstream/main:modules/customers.js` (full), `git show upstream/main:modules/reports.js` (full), `docs/spec/customers-directory-and-reports-plan.md`, `docs/spec/reports-profit-filters-and-info-plan.md`.
- **Customers (`src/pages/CustomersPage.tsx`, `src/components/customers/CustomersWorkspace.tsx`, `src/components/customers/CustomerDetailView.tsx`):**
  1. Directory upgrades: search across `name`, `email`, `gstin`, and normalized `phone` digits (`normalizePhoneDigits`); Sort `<select>` (`recent`, `billed_desc`, `sales_desc`, `name_asc`); count badge (`X of Y`); `email`/`gstin` sub-line & `Last Sale` column; call `ensureAllCustomersBackfilled(customers)` on load; Add Customer Dialog with `note` textarea, GSTIN `maxLength={15}` uppercase, `DirtyGuardDialog`, and `data-dialog-primary="true"`.
  2. Detail route `/customers/:customerId`: load customer by ID (or resolved phone), render `← All Customers`, 4 stat cards (`Total Sales`, `Total Billed`, `Avg Bill`, `Last Sale`), editable profile form (`name`, `phone` required, `email`, `gstin`, `note`, `Ctrl+Enter` save via `updateCustomer`), **owner-only** `Delete Customer` with confirmation (`deleteCustomer(id, phone)` -> `/customers`), clickable & keyboard-accessible Past Bills list (`getCustomerBills` -> `/receipt/:saleId`), and lazy `syncCustomerStatsFromBills` when `!cust.salesCount && bills.length > 0`.
- **Reports (`src/pages/ReportsPage.tsx`, `src/components/reports/ReportsWorkspace.tsx`, `SaleDetailSheet.tsx`, `ReportsCustomersTab.tsx`, `ReportsBatchesTab.tsx`):**
  1. Tabs synced with `/reports/:tab` (`Sales` gated by `reports.view`, `Customers` gated by `customers.view` incl. `#/reports/customers/:id`, `Batches` gated by `batches.manage`).
  2. **Sales tab:**
     - Firestore pagination: `limit(25)` (or `limit(500)` when advanced filters active), `startAfter(lastDoc)`, `Load more` button; server-side `timestamp >= from` & `<= to` (with optional `fromTime` / `toTime`).
     - Search across `saleId`, `sale_id`, `customer_name`, `customer_phone`, `items[].name`, `items[].barcode`.
     - Collapsible Filter panel + badge count + active filter chips: Payment pills (`All`/`Cash`/`UPI`/`Card`/`Split`), Quick date presets (`Today`, `Yesterday`, `This week`, `This month`, `Last 30 days`), Custom From/To date+time inputs, **Batch** dropdown (`batches`), **Profit Status** (`All`/`Profitable`/`Loss`, gated `cost_price.view`), 10-option **Sort** (`newest`, `oldest`, `amount_desc`, `amount_asc`, `cost_desc`, `cost_asc`, `profit_desc`, `profit_asc`, `items_desc`, `items_asc`), Sold Price / Purchase Cost / Profit min–max ranges, `Clear` button.
     - **Summary stats bar** (`Sales`, `Purchase Cost`, `Sold Price`, `Profit (%)`, `Avg Sale`, `Cash`, `UPI`, `Card`) using `getSalePaymentBreakdown` + `(i)` info `Popover`s with descriptions & formulas.
     - Table columns: `Date & Time`, `Sale ID`, `Customer`, `Purchase Cost` + `Sold Price` + `Profit` (`cost_price.view`) or `Amount`, with `✏` amended indicator.
     - **Filtered Export (`exports.run`):** exports `_filtered` rows using updated `exportSalesToExcel` (`Qty`, `Subtotal`, `Discount`, `Margin %`, `Cash`, `UPI`, `Card`, optional `Customer Phone`).
     - **Sale Detail Slide-Over Sheet & Edit Bill (`sales.amend`):** Clicking a sale opens `Sheet` (`SaleDetailSheet.tsx`) instead of direct navigation; shows bill header, amended audit banner (`editedAt`, `editedBy`, `originalTotal`), clickable Customer profile link (`customers.view`), itemized table (`Item`, `Size`, `Qty`, `Rate`, optional `Cost` & `Profit`, `Total`), `View / Resend Receipt`, AND inline **`Edit Bill`** form (`sales.amend`): edit item name/qty/price, `+ From inventory` (incl. `hasSizes` size selector), `+ Custom item`, edit `Discount`, save `editedAt`/`editedBy`/`originalTotal`/`amendedTotal`/re-scaled `payment_split` + `adjustCustomerBilledTotal`.
  3. **Customers tab in Reports:** KPI summary + `(i)` popovers, search, sort (`billed_desc`, `sales_desc`, `recent`, `name_asc`), customer table, Customer Bills slide-over with `Edit Customer Info →` link and bill detail/`sales.amend`.
  4. **Batches tab in Reports:** Loads up to 200 batches, search, collapsible filter panel (Status pills, Quick date presets, Custom date range, Profit status pills, 8 sorts, Sold Price/Sold Cost/Profit min–max), 6 summary KPIs with `(i)` popovers (`Total Batch Cost`, `Sold Items Cost`, `Sold Price`, `Earned Profit` + margin %, `Projected Profit`, `Remaining Cost`), expandable batch cards (`Sold Cost`, `Sold Price`, `Earned Profit`, `Total Cost`, `Projected Profit`, `Edit in Inventory →` navigating to `/inventory/batches`), and per-item table (`Item`, `Bought`, `Sold`, `Left`, `Unit Cost`, `Sold Cost`, `Sold Price`, `Profit`).

---

### Step 7: Dashboard, Settings & AdminSettings Full Parity
**Upstream reference:** `git show upstream/main:modules/dashboard.js`, `modules/export.js`, `modules/settings.js`, `modules/adminSettings.js`.
- **Dashboard (`src/pages/DashboardPage.tsx`, `src/components/dashboard/DashboardWorkspace.tsx`, `src/components/charts/AreaChart.tsx`):**
  1. Subscribe to `onSnapshot(doc(db, 'shops', cfg.SHOP_ID, 'daily_summary', todayKey), { includeMetadataChanges: true })` for live `hasPendingWrites` sync badge (`saving HH:MM` / `synced HH:MM` + manual click-to-refresh). *(Remember to add `onSnapshot` mock to `tests/components/app-authenticated.test.tsx`!)*
  2. Gate `New Sale` CTA by `can(rbac, 'billing.create')`.
  3. Read `daily_summary/{dateKey}` directly for 30 days (not `where('date', '>=', ...)` which skips legacy docs missing `date`), compute **This Week** revenue & count, **Today's Batch Cost** (`batches` `where('date', '==', todayKey)` with fallback to `daily_summary.batch_cost` & `batch_count`, clickable to `/reports/batches`), **Today Profit Margin %**, and **This Month** count & profit margin % (`monthly_summary/{monthKey}`). Keep Low Stock Watchlist card intact alongside.
  4. Update chart labels cleanly (`Sun..Sat` for 7-day, periodic day-of-month ticks for 30-day) and touch scrub support in `AreaChart.tsx`.
  5. **Monthly Report Card (`#monthly-report-card`):** Last 12 months `<select>`, query month's `sales` (`timestamp` range), display Revenue, Sales count, Gross Profit + margin % (`cost_price.view`), and **Top 5 Products** by revenue (`item.item_id` / `item.name` / `line_total`).
  6. **Export Excel Dropdown (`can(rbac, 'exports.run')`):** `Sales (This Month)` (selected picker month), `Sales (All Time)`, `Inventory` (`exportInventoryToExcel`), with busy/progress indicator.
- **Settings (`/settings/:tab` -> `SettingsPage.tsx`, `SettingsWorkspace.tsx`) & AdminSettings (`AdminSettingsPage.tsx`, `AdminSettingsWorkspace.tsx`):**
  1. Support `/settings/:tab` (`shop`, `branding`, `staff`, `roles` for `owner`; `permissions`, `roster` for `settings.view`); redirect other roles cleanly to default route; only render/enable theme palette writes for `owner` (keep dark mode toggle available).
  2. Owner forms writing `shops/{SHOP_ID}/config/main` (`{ merge: true }` + `updateShopDocLocal(...)`):
     - **Shop Identity:** `shopName` (`maxLength={60}`)
     - **GST Defaults:** `purchaseGstPct` & `sellingGstPct` (`0..100`, `step="0.01"`, default `5`)
     - **Receipt Branding:** `receiptLogoUrl` (`type="url"`), `receiptFooter` (`maxLength={120}`)
     - **Login Screen Branding:** `loginTagline` (`maxLength={80}`), `loginDesc` (`maxLength={200}`), `loginFeatures` (`maxLength={400}`, newline-separated)
     - **Shop Access Mode:** `accessMode` radio (`'invite_only'` vs `'request_access'`)
  3. Non-owner `settings.view`: **My Role & Permissions** (`ROLE_META.desc`, `Enabled (N)` & `Restricted (M)`) and read-only **Staff Roster**.
  4. Shared Staff & RBAC management (rendered in BOTH `/settings` Staff/Roles tabs and `/adminSettings` so both routes are complete):
     - Load `staff_profiles` (`Active` vs `Pending Sign-in` badges) & `access_requests` queue (count badge, role `<select>` + `Approve` / `Dismiss`).
     - Render role badges on all staff rows (normalized via `normalizeRole`), `{N} custom` override count badge, `Perms` button -> **Per-User Permission Overrides Dialog** grouped by 5 categories (`Sensitive Data`, `Dashboard & Reports`, `Billing & Sales`, `Inventory & Batches`, `Administration`) with 3-state selector (`Default`, `Allow`, `Deny`), `Save Overrides` & `Clear All Overrides` (`FieldPath('user_permissions', email)` + `deleteField()`).
     - Role Permissions Matrix grouped into the same 5 categories with explicit **Save Role Permissions** & **Reset to Defaults** (`deleteField()` on `role_permissions.{role}` + refresh active `setCurrentRBACConfig`).
     - **Fix Staff Removal bug:** Disable `Remove` on `isSelf`, prompt confirmation dialog, and use `updateDoc` with `arrayRemove(email)`, `deleteField()` on `staff_roles.{email}` & `user_permissions.{email}`, and `deleteDoc(staff_profiles/{email})` instead of broken `setDoc(..., { merge: true })`. On Add Staff, also delete any pending `access_requests/{email}` doc.

---

### Step 8: Final Verification Gate
1. Run `npx tsc --noEmit && npm run build && npx vitest run` (must exit 0 with zero errors or skipped assertions).
2. Review UI at mobile (`360px`), tablet (`768px`), and desktop (`1280px+`).
3. Update `docs/spec/full-parity-migration-plan.md` marking all 8 steps Done, commit, and push to `upstream feat/react-ui-ux-overhaul`.

---

## 5. Copy-Paste Prompt for Next System / Account

```text
Continue the Vikretha React UI/UX overhaul on branch `feat/react-ui-ux-overhaul` in `/home/...` (track `upstream` = `SriSatyaLokesh/vikretha`).
First read:
1. `docs/spec/handoff-new-account.md`
2. `docs/spec/full-parity-migration-plan.md`
3. Check `git status` and recent commits (`git log -n 5 --oneline`).

Reference `git show upstream/main:...` for every detail and complete all remaining Pending steps (Steps 5, 6, 7, and 8) cleanly using focused subagents or direct edits, preserving all existing tests and accessibility rules. After each step, update the Live Progress Ledger in `docs/spec/full-parity-migration-plan.md` with what is Done vs Pending, verify `npx tsc --noEmit && npm run build && npx vitest run` passes, and push to `upstream feat/react-ui-ux-overhaul`.
```
