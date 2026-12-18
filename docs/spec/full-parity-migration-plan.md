# Vikretha / Sumukha — Full `upstream/main` Parity Migration Plan & Live Tracker

> **Purpose:** Close every functional, field, workflow, RBAC, batch-accounting, reporting, export, receipt, customer, dashboard, settings, and keyboard-shortcut parity gap identified against `upstream/main` (`vikretha`) without regressing accessibility, responsiveness (`360px`–`2560px+`), cashier ergonomics, or Firebase schema compatibility.

**Workflow rule:** After completing each step, update the **Live Progress Ledger** below with what is **Done**, **Modified Files**, **Test Results**, and what remains **Pending**.

---

## Live Progress Ledger

| Step | Scope | Status | Commit | Verified By |
| :--- | :--- | :--- | :--- | :--- |
| **Step 0** | Full module-by-module parity audit (`upstream/main` vs `src/`) & plan authoring | **Done** | — | 3 parallel research audits + `tests/components/*` check |
| **Step 1** | Core libraries & schemas (`costing`, `customers`, `export-xlsx`, `receipt-canvas`, `rbac`) | **Done** | `0187ed3` | `tsc --noEmit` + unit/component tests PASS |
| **Step 2** | Auth branding, App shell live `config/main`, `staff_profiles`, `accessMode` / Request Access & global shortcuts | **Done** | `0187ed3` | `tsc --noEmit` + component tests PASS |
| **Step 3** | Billing POS full parity (`has_colors`/`variants`, `color_variant` barcode, Type/Brand filters, stepper, split Fill/Balance, cashier phone lookup, post-sale confirmation & ad-hoc inventory prompt) + Receipt Canvas Code 39 & Web Share PNG | **Done** | `0187ed3` | `tsc --noEmit` + component tests PASS |
| **Step 4** | Inventory Items full parity (`brand`, `type`, `color`, `unitType`, `has_colors`/`variants`, `hasSizes`/`sizes`, Purchase/Selling GST + live margin, `batch_id` picker, multi-select Batch/Type/Brand + price filters, Restock batch logging, `ItemBatchBreakdownModal`) | **Done** | `0187ed3` | `tsc --noEmit` + `npm run build` + 20 test files / 74 tests PASS |
| **Step 5** | Inventory `Stock by Batches` tab (`/inventory/batches`) & full Batch CRUD (`+ New Batch`, Quick Batch, `Edit Qty`, `+ Tag Items`, `Delete Batch` + chunked WAC recompute & `daily_summary` sync) | **Done** | `05f0eff` | `tsc --noEmit` + 20 test files / 83 tests PASS (`batches.test.ts` 8/8, `inventory.test.tsx` 10/10) |
| **Step 6** | Customers (`/customers/:id` profile/edit/delete/bills + directory sort/search/backfill) & Reports (`/reports/:tab` Sales + Customers + Batches tabs, 10 sorts, range/batch/date/profit filters, stats `(i)` popovers, pagination, `sales.amend` Bill Edit + Filtered Export) | **Done** | `05f0eff` | `tsc --noEmit` + `customers-reports-parity.test.tsx` 6/6, `dashboard-reports-customers.test.tsx` 4/4 PASS |
| **Step 7** | Dashboard (`onSnapshot` sync badge, This Week, Today Batch Cost, profit %, Monthly Report Top 5, Excel Export menu) + Settings (`/settings/:tab`, Shop/GST/Receipt/Login/AccessMode config, non-owner `settings.view` viewer) + AdminSettings (`staff_profiles`, `access_requests`, per-user overrides `Perms`, Role `Reset to Defaults`, Firestore `deleteField` fix) | **Done** | `05f0eff` | `tsc --noEmit` + 4 targeted test files / 14 tests PASS (`settings-admin.test.tsx` 5/5, `dashboard-reports-customers.test.tsx` 4/4) |
| **Step 8** | Full typecheck, production Vite build, Vitest + `vitest-axe` regression suite, sticky sidebar fix (`c534cec`), docs update (`53b24bc`), & Billing/Inventory UI polish | **Done** | `05f0eff`, `c534cec`, `53b24bc` | `tsc --noEmit` + `npm run build` + **21 test files / 93 tests PASS** |

---

## Step Details & Acceptance Criteria

### Step 1: Core Libraries & Schemas (`src/lib/*`)
- **`src/lib/costing.ts`:**
  - Extend `InventorySizeEntry` (`label?: string`, `color?: string | null`, `width?: string | null`, `psi?: string | null`, `stock?: number`, `price?: number`, `purchase_price?: number`, `barcode?: string`).
  - Extend `InventoryVariant` (`color: string`, `size?: string`, `qty?: number`, `stock?: number`, `price?: number`, `purchase_price?: number`, `barcode?: string`).
  - Extend `InventoryItemRecord` (`type`, `brand`, `color`, `unitType`, `batch_id`, `costing_method`, `selling_gst_applied`, `selling_gst_pct`, `selling_base_price`, `purchase_gst_applied`, `purchase_gst_pct`, `purchase_base_price`, `has_colors`, `has_sizes`, `variants`).
  - Add pure helpers `getInventoryStockTotal(item)`, `isInventoryLowStock(item)` (respecting variant sums & threshold), and `getItemBatchBreakdown(item, batches)` (FIFO-sorted remaining batch rows + unbatched opening stock).
- **`src/lib/customers.ts`:**
  - Export `syncCustomerStatsFromBills(customer, bills)` and `ensureAllCustomersBackfilled(customers)`.
  - Fix `upsertCustomerOnSale` `customer_phone_index` regression: include `name` only when non-empty.
- **`src/lib/export-xlsx.ts`:**
  - Export `getSalePaymentBreakdown(sale)` reconciling split payments cleanly.
  - Extend `buildSalesExportRows` keeping existing columns (`Bill ID`, `Date`, `Customer`, `Payment Mode`, `Items`, `Total`, optional `Customer Phone`, `COGS`, `Gross Profit`) and adding `Qty`, `Subtotal`, `Discount`, optional `Margin %`, `Cash`, `UPI`, `Card`.
  - Add `exportInventoryToExcel(items, options)` (expanding `has_colors && variants` and `hasSizes && sizes`, formula-safe cells, lazy `xlsx` import) and `exportSalesCollectionToExcel(sales, { filename, includePii, includeProfit })`.
- **`src/lib/receipt-canvas.ts`:**
  - Full upstream thermal Canvas 2D renderer: optional `logoUrl` (`crossOrigin='anonymous'`, 2s timeout) or branded wordmark in `themeColor`, dotted separator + `* * * * SALES RECEIPT * * * *`, zero-padded `BILL #` + `DATE`, 4-col `ITEM | QTY | RATE | AMT` table with word-wrapping & `size_label` & alternating shading, `SUBTOTAL` + `DISCOUNT` + double separators, `CUSTOMER` / `PHONE`, split breakdown, thermal paper grain lines, **Code 39 barcode** encoding `*${paddedSaleId}*`, and uppercased footer + shop name sub-footer.

### Step 2: Auth, App Shell, Live `config/main` & Global Shortcuts
- **`src/pages/AuthPage.tsx`:** Fetch `shops/{SHOP_ID}/config/main` for `receiptLogoUrl`, `loginTagline`, `loginDesc`, `loginFeatures`, `shopName`; add GitHub link; update reset button text to `"Resend Email"` after reset send; map `auth/network-request-failed` and `auth/user-disabled`.
- **`src/App.tsx` & `src/pages/UnauthorizedPage.tsx`:**
  - Retry `config/main` once after `700ms` if not yet created during first-owner setup.
  - Upsert `shops/{SHOP_ID}/staff_profiles/{normalizedEmail}` (`uid`, `email`, `status: 'active'`, `lastLoginAt: serverTimestamp()`) on authorized login.
  - Provide live `ShopConfigContext` (`shopDoc` including `shopName`, `receiptLogoUrl`, `purchaseGstPct`, `sellingGstPct`, `accessMode`) to `AppShell` and pages; update `document.title` (`"{Title} — {shopName}"`) per route.
  - Show toast warning on unauthorized route redirect; add routes `/customers/:customerId`, `/settings/:tab`.
  - `UnauthorizedPage`: read `accessMode` (`invite_only` vs `request_access`), read/submit `shops/{SHOP_ID}/access_requests/{email}` `"Request Access"`.
- **`src/components/layout/AppShell.tsx` & `src/lib/shortcuts.ts`:** Support `F2` alias for focusing active page search, `Esc` clearing & blurring focused search input when no modal is open, `Alt+C` jump to `/customers`, while keeping `CommandPalette` (`Ctrl+K`) and `ShortcutHelpDialog` (`?`).

### Step 3: Billing POS & Receipt Full Parity
- **`src/components/billing/BillingWorkspace.tsx` & `src/pages/BillingPage.tsx`:**
  - Add Type & Brand filter `<select>` dropdowns; barcode + flat color pill + `Alt+1..5` keybadges on first 5 cards; total stock across `has_colors`/`variants` and `hasSizes`/`sizes`; inline `- / qty / +` stepper on simple cards and `"In cart ✓"` badge on variant cards; sticky `#mobile-cart-bar` on small viewports.
  - Full `has_colors` + `variants[]` support in stock calculation, `color_variant` barcode scanning, and keyboard-navigable Variant/Size Picker (`Arrow` keys, `Enter`/`Space`, `Alt+1..5`, color-size grouping, `width` + `psi` metadata). Ensure stock decrement updates `variants` qty cleanly if `has_colors` is used as well as `sizes` / `stock`.
  - Live phone validation (`#phone-err`), `<datalist>` suggestions, `autofilled` name tracking, and `lookupCustomerByPhone` fallback for cashiers.
  - Split payment per-row **`Fill`** buttons + live balance status bar + **`Auto-fill`** button + `step="0.01"`.
  - `Alt+1..5` card quick-pick (when in Billing) & `Alt+N`/`Alt+A` ad-hoc modal shortcut & arrow-key navigation starting from `#product-search`.
  - Post-sale Confirmation view (animated checkmark, Bill #, payment breakdown, live Firestore `onSnapshot` `hasPendingWrites` sync badge, `+ New Sale`, `View Receipt`) + Post-sale `"Save Ad-hoc Items to Inventory?"` modal (`inventory.edit`).
- **`src/pages/ReceiptPage.tsx` & `src/components/receipt/ReceiptView.tsx`:**
  - Pass `receiptLogoUrl`, `THEME_COLOR`, `WHATSAPP_NUMBER`, `shopName`, `receiptFooter`, `defaultRoute` (`getDefaultRoute(rbac)`).
  - Display rendered Canvas 2D thermal image + print/download/share actions; Web Share API PNG file sharing when no `customer_phone` + `WHATSAPP_NUMBER` fallback; `← Back to {homeLabel}` button.

### Step 4: Inventory Items, Variants, GST/Margin, Multi-Filters & Batch Links
- Subscribe to `batches` alongside `inventory` and fetch `config/main` GST (`purchaseGstPct`, `sellingGstPct`, defaults `5%`).
- Upgrade `InventoryWorkspace` & `InventoryPage`:
  - `Items` | `Stock by Batches` tab strip (linked to `/inventory` & `/inventory/batches`, gated by `batches.manage`).
  - Add/Edit Item dialog (`DirtyGuardDialog`): read-only `name` on edit, `brand` (datalist), `type` (datalist), `barcode` (blur + save duplicate check), `unitType` (`Pieces` / `Other` + custom unit), `color` (when `!has_colors`), **Variant Builders** (`Has Colors` + nested `Has Sizes`, and standalone `Has sizes?` 5-col size rows), Purchase Cost & Selling Price with per-field `Add GST (+X%)` + live preview + `Margin % (Profit/pc)` badge, `batch_id` selector + `+ New` quick batch modal, read-only **Stock by Batch** breakdown on edit, and embedded/standalone **Restock Assistant** (`cost_price.view`) with `purchaseGstPct`, WAC preview, and **Log restock to purchase batch** picker.
  - Toolbar & Table: `Name`/`Low Stock` sort toggle, multi-select filter popovers (**Batches**, **Types**, **Brands** with clear `×`), Price **Min–Max** range + Reset, `Type`/`Brand`/`Unit`/cost-margin/`📦 N batches` peek button -> `ItemBatchBreakdownModal`.

### Step 5: Inventory `Stock by Batches` Tab & Batch CRUD
- Create clean modular batch components (`StockByBatchesTab.tsx`, `BatchModals.tsx`):
  - Filterable batch accordion list (`search`, `Open`/`Sold Out` status, `date`, Reset).
  - `+ New Batch` modal (multi-row item + conditional size selector + qty + unit cost + live Total Cost / Projected Revenue / Projected Profit summary) writing `batches`, updating inventory stock/sizes + cumulative WAC, and incrementing `daily_summary/{date}`.
  - `Edit Qty` per batch item (`>= qty_sold`, updates batch, `daily_summary`, inventory stock/sizes, and recomputes WAC).
  - `+ Tag Items` modal (searchable untagged items + Show All toggle -> appends to batch, sets `batch_id`, increments `daily_summary`).
  - `Delete Batch` confirmation with optional `Also delete items from inventory` checkbox + `recomputeWACOnBatchRemoval` + chunked batch commits (`450`).

### Step 6: Customers Detail & Reports Full Multi-Tab + Amend Parity
- **Customers (`CustomersPage.tsx`, `CustomersWorkspace.tsx`, `CustomerDetailView.tsx`):**
  - Search (`name`, `email`, `gstin`, normalized `phone`), Sort (`Most Recent`, `Highest Billed`, `Most Sales`, `Name A–Z`), Count badge, sub-meta + `Last Sale` column, `ensureAllCustomersBackfilled`, Add modal `note` + GSTIN `maxLength={15}` + `DirtyGuardDialog`.
  - `/customers/:customerId`: `← All Customers`, 4 stat cards, editable profile (`Ctrl+Enter` save), owner-only Delete with confirmation, Past Bills list -> `/receipt/:saleId`, lazy `syncCustomerStatsFromBills`.
- **Reports (`ReportsPage.tsx`, `ReportsWorkspace.tsx`, `SaleDetailSheet.tsx`, `ReportsBatchesTab.tsx`, `ReportsCustomersTab.tsx`):**
  - `/reports/:tab` (`sales`, `customers`, `batches`, RBAC-gated).
  - **Sales tab:** `limit(25)` / `limit(500)` + `Load more`, server-side date+time range filter, search across ID/customer/`items[].name`/`items[].barcode`, collapsible filter panel + active chips (payment pills, presets, custom date+time, Batch dropdown, Profit status, 10 sorts, Sold Price/Cost/Profit ranges), stats summary bar with `(i)` formula `Popover`s, `Date & Time`/`Purchase Cost`/`Profit`/`✏` columns, Filtered Excel Export, and **Sale Detail Slide-Over Sheet** with inline **`Edit Bill` (`sales.amend`)** (add from inventory/custom item, edit qty/price/discount, save audit metadata + `adjustCustomerBilledTotal`).
  - **Customers tab:** KPI summary + `(i)` popovers, search, sort, slide-over customer bills drawer + `Edit Customer Info →` + bill detail/amend.
  - **Batches tab:** 6 summary KPIs + `(i)` popovers, collapsible batch filters (status, presets, date range, profit status, 8 sorts, Sold Price/Cost/Profit ranges), expandable batch breakdown tables + `Edit in Inventory →`.

### Step 7: Dashboard, Settings & AdminSettings Parity
- **Dashboard (`DashboardPage.tsx`, `DashboardWorkspace.tsx`, `AreaChart.tsx`):**
  - `onSnapshot(daily_summary/{todayKey}, { includeMetadataChanges: true })` sync badge + manual refresh; gate `New Sale` by `billing.create`; add `This Week`, `Today's Batch Cost` (`batches` / `daily_summary.batch_cost` -> `/reports/batches`), today/month profit margins %; 30-day doc lookup resilient to missing `date` field; weekday / 5-day tick formatting + touch scrub; **Monthly Report Card** (12-month picker + `sales` query -> Revenue, Sales, Gross Profit %, **Top 5 Products**); **Export Excel** dropdown (`exports.run`: `Sales (This Month)`, `Sales (All Time)`, `Inventory`).
- **Settings (`SettingsPage.tsx`, `SettingsWorkspace.tsx`) & AdminSettings (`AdminSettingsPage.tsx`, `AdminSettingsWorkspace.tsx`):**
  - Support `/settings/:tab` (`shop`, `branding`, `staff`, `roles` for owner; `permissions`, `roster` for `settings.view`); enforce access gate & owner-only theme saving.
  - Owner config sections (`config/main`): **Shop Identity** (`shopName`), **GST Defaults** (`purchaseGstPct`, `sellingGstPct`), **Receipt Branding** (`receiptLogoUrl`, `receiptFooter`), **Login Branding** (`loginTagline`, `loginDesc`, `loginFeatures`), **Access Mode** (`invite_only` vs `request_access`).
  - Non-owner `settings.view` viewer: **My Role & Permissions** + read-only **Staff Roster**.
  - Shared Staff & RBAC management (in both `/settings` tabs and `/adminSettings`): `staff_profiles` status (`Active`/`Pending`), `access_requests` Approve/Dismiss queue, category-grouped RBAC matrix with `Reset to Defaults` (`deleteField()`), per-user `Perms` 3-state override dialog, Remove confirmation + self-protection + Firestore `arrayRemove`/`deleteField()` fix (`staff_roles`, `user_permissions`, `staff_profiles`), and `access_requests` cleanup on add.

### Step 8: Final Verification Gate
- Run `npx tsc --noEmit`, `npm run build`, `npx vitest run` (all unit + component + `vitest-axe` tests), verify `docs/spec/full-parity-migration-plan.md` is 100% Done, and confirm dev server health on port 3000.

---

## Reference Summary: Stack, Skills, Commits & Architecture

### 1. Tech Stack Used (`package.json`)
- **UI & Routing:** `react` (`^19.3.1`), `react-dom` (`^19.3.1`), `react-router-dom` (`^7.18.8`, `HashRouter` for static subpath portability)
- **Build & PWA:** `vite` (`^8.4.4`, `base: './'` + custom `rootShopConfigPlugin`), `@vitejs/plugin-react` (`^6.3.1`), `typescript` (`^7.1.2`), `vite-plugin-pwa` (`^2.0.0`, Workbox `NetworkFirst` for `shop.config.js`)
- **Styling & Design System:** `tailwindcss` (`^4.3.5`), `@tailwindcss/vite` (`^4.3.5`), `radix-ui` (`^1.9.1`), `class-variance-authority`, `clsx`, `tailwind-merge`, `lucide-react`, `sonner`, `cmdk`, `@tanstack/react-table`
- **Backend & Export:** `firebase` (`^13.5.1` modular Auth + Firestore + IndexedDB persistence), `xlsx` (`^0.18.5`, dynamically imported only on export)
- **Testing & A11y:** `vitest` (`^5.1.2`), `@testing-library/react`, `@testing-library/jest-dom`, `@testing-library/user-event`, `vitest-axe` (`^0.1.0`), `axe-core`, `jsdom`

### 2. AI Skills & Engineering Rules Applied
- **Project-local skills (`.agents/skills/`, gitignored):** `shadcn`, `impeccable`, `performance`, `seo`
- **Global skills & rules:** `react-best-practices`, `accessibility`, `security-review`, `tdd`, `verification-before-completion`, `.gemini/rules/keyboard-accessibility.md`

### 3. Commit History (`upstream/feat/react-ui-ux-overhaul`)
| Commit | Summary |
| :--- | :--- |
| `c2b3afe` | Scaffold React 19 + Vite + Tailwind v4 + runtime `shop.config.js` + typed domain core (`config`, `firebase`, `rbac`, `costing`, `customers`) |
| `5cb1685` | Cashier-grade 11-palette contrast-calibrated theme system + `shadcn/ui` primitives |
| `65a493f` | Keyboard shortcuts, `DirtyGuardDialog`, responsive `AppShell`, `AuthPage`, `DataTable`, and `AreaChart` |
| `3b0ec11` | Initial Billing POS, Canvas Receipt, and Inventory screens |
| `2708145` | Initial Dashboard, Customers, Reports, Settings, AdminSettings, and App router |
| `1fba031` | Whole-branch security, RBAC, POS validation, and docs fixes |
| `a355d2d` | Authenticated `App` integration test |
| `0187ed3` | Parity Steps 1–4 (`costing`/`customers`/`export`/`receipt-canvas` upgrades, live `shop-context`, `staff_profiles`, `request_access`, `Billing` variants/colors/split/cashier lookup/confirmation, `Receipt` Code 39/Web Share, `Inventory` fields/variants/GST/filters/restock batch logging) |
| `05f0eff` | Parity Steps 5–8 (`StockByBatchesTab` + `BatchModals`, `CustomerDetailView` + directory upgrades, `Reports` Sales/Customers/Batches tabs + filters + `(i)` popovers + `sales.amend`, `Dashboard` `onSnapshot`/Batch Cost/Monthly Report/Excel dropdown, `Settings` + `AdminSettings` GST/Branding/AccessMode/`staff_profiles`/`access_requests`/Per-user overrides/Role reset) |
| `c534cec` | Fix persistent sticky left sidebar (`sticky top-0 h-dvh`) + internal `<nav>` scroll in `AppShell.tsx` |
| `53b24bc` | Update parity ledger, stack summary, deployment figures, and README |
| *(latest)* | Fix `Current Bill` top padding, separate `Customer Phone` row, and `ItemFormDialog` horizontal overflow (`min-w-0` + responsive width) |

### 4. Key Source & Test Directories
- **Core Libraries (`src/lib/`):** `config.ts`, `firebase.ts`, `rbac.ts`, `costing.ts`, `batches.ts`, `customers.ts`, `themes.ts`, `shortcuts.ts`, `shop-context.tsx`, `receipt-canvas.ts`, `export-xlsx.ts`, `utils.ts`
- **Pages (`src/pages/`):** `AuthPage.tsx`, `UnauthorizedPage.tsx`, `DashboardPage.tsx`, `BillingPage.tsx`, `ReceiptPage.tsx`, `InventoryPage.tsx`, `CustomersPage.tsx`, `ReportsPage.tsx`, `SettingsPage.tsx`, `AdminSettingsPage.tsx`
- **Feature Components (`src/components/`):** `ui/` (17 primitives), `theme/`, `layout/` (`AppShell`, `CommandPalette`, `ShortcutHelpDialog`), `common/` (`DataTable`, `DirtyGuardDialog`, `EmptyState`, `SetupRequired`, `StatCard`), `charts/` (`AreaChart`), `billing/` (`BillingWorkspace`, `VariantPickerDialog`, `SaleConfirmationView`, `SaveAdhocPromptDialog`), `receipt/` (`ReceiptView`), `inventory/` (`InventoryWorkspace`, `ItemFormDialog`, `ItemBatchBreakdownDialog`, `QuickBatchDialog`, `StockByBatchesTab`, `BatchModals`), `customers/` (`CustomersWorkspace`, `CustomerDetailView`), `reports/` (`ReportsWorkspace`, `SaleDetailSheet`, `ReportsCustomersTab`, `ReportsBatchesTab`, `InfoPopoverButton`, `report-helpers`), `dashboard/` (`DashboardWorkspace`), `settings/` (`SettingsWorkspace`, `AdminSettingsWorkspace`, `StaffAndRbacSection`, `UserOverridesDialog`, `settings-firestore`)
- **Automated Tests (`tests/`):** `unit/` (`batches`, `build-output`, `config`, `costing`, `customers`, `export-receipt`, `rbac`, `theme-contrast`) + `components/` (`app-authenticated`, `app-integration`, `billing-pos`, `customers-reports-parity`, `dashboard-reports-customers`, `data-table-chart`, `inventory`, `keyboard-guards`, `receipt`, `security-and-regressions`, `settings-admin`, `shell-routing`, `ui-a11y`) — **21 files / 93 tests passing**.

### 5. Optional Follow-Ups (Not Blocking Feature Parity)
1. Live browser click-through QA against real Firestore data on `http://localhost:3000/`.
2. Optional Playwright E2E + Lighthouse CI setup (`tests/e2e/`, `@playwright/test`, `@lhci/cli`).
3. Optional cleanup of legacy root Vanilla JS files (`app.js`, `modules/`, `lib/`, `styles/`, `sw.js`, `manifest.json`, `icons/`) prior to merging to `main` (already excluded from Vite `dist/`).
4. Push `feat/react-ui-ux-overhaul` to `origin` (`puneethkanna/sumukha`) / open PR to `main`, and switch GitHub Pages source to **GitHub Actions** (or connect Cloudflare Pages).

