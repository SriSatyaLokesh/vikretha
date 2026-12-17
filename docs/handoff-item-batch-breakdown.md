# Session Handoff — `feat/item-batch-breakdown`

## Branch & Environment
- **Branch:** `feat/item-batch-breakdown` (created from `upstream/main` — `https://github.com/SriSatyaLokesh/vikretha.git`)
- **Dev Server:** Running on `http://localhost:3000` (`npm run dev`)
- **Firebase Plan Constraint:** 100% Firebase Spark (Free) Tier compatible (read-only UI, zero extra Firestore reads or writes).

---

## Completed in This Session

1. **Keyboard Accessibility Rule & Spec Doc:**
   - Added `.gemini/rules/keyboard-accessibility.md` (`trigger: always_on`) requiring keyboard reachability, `Escape`/focus restoration, focus preservation on re-render, visible focus indicators, and accurate ARIA attributes across UI components.
   - Documented the full design in `docs/spec/item-batch-breakdown-plan.md`.
2. **Per-Item Batch Breakdown in Two Places (`modules/inventory.js`):**
   - Added `_getItemBatchBreakdown(item)` and `_buildBatchBreakdownEl(item)` reusing `_batches` already synced via `onSnapshot` (gated by `batches.manage`), sorting active entries oldest-first (FIFO) and reconciling `unbatchedQty = Math.max(0, totalStock - batchTotal)`.
   - **Place 1 (Quick-Peek):** Added clickable `📦 N batches` pill next to stock counts in both `#inv-table-body` and `#inv-mobile-list`, opening `_showItemBatchBreakdownModal(item)` (works even without `inventory.edit`).
   - **Place 2 (Item Edit Modal):** Added a read-only `📦 Stock by Batch` card inside `_showPieceModal` when editing an existing item.
3. **Inventory Multi-Select & Price Range Filters (`modules/inventory.js`, `styles/main.css`):**
   - Replaced single-select Type/Brand dropdowns with multi-select checkbox dropdowns for **Batch**, **Types**, and **Brands**.
   - Added separate inclusive **Min `₹`** / **Max `₹`** price boxes (`min <= price <= max`, spin buttons hidden, `inputmode="decimal"`, dynamic `0` and `Math.ceil(maxPrice)` placeholders).
   - Added per-filter `×` clear buttons and an always-present muted/disabled **Reset** button (preventing layout shift).
4. **Filter Keyboard Navigation & Focus Preservation (`modules/inventory.js`, `styles/main.css`):**
   - Preserved checkbox/clear focus inside `_syncMultiSelect` across `_renderList` re-renders.
   - Added `ArrowDown` / `ArrowUp` / `Home` / `End` / `Escape` / `Tab` navigation for filter dropdowns, `aria-expanded` / `aria-haspopup` state, focus restoration on `×` / `Clear`, and `:focus-within` / `:focus-visible` styling.
5. **Stock by Batches Screen & Read-Only Reports (`lib/rbac.js`, `modules/inventory.js`, `modules/reports.js`):**
   - Documented in `docs/spec/stock-by-batches-screen-plan.md`.
   - Added `#/inventory/batches` route guard (`inventory.view` + `batches.manage`) in `lib/rbac.js` and accessible **Items** | **Stock by Batches** tabs in `modules/inventory.js`.
   - Added **Edit Qty** per batch item (`_showEditBatchItemQtyModal`) updating batch totals/status/daily summary, `inventory.stock` (or `sizes.{size_key}.stock`), and WAC `purchase_price` atomically via `writeBatch`.
   - Moved **+ Tag Items** (`_showTagItemsToBatchModal`) and **Delete Batch** (`_showDeleteBatchModal`) from `modules/reports.js` into `modules/inventory.js`.
   - Made **Reports → Batches** (`#/reports/batches`) strictly read-only with **Manage in Inventory →** / **Edit in Inventory →** navigation.
6. **Item Modal Price Swap & GST Preview Fix (`modules/inventory.js`):**
   - Swapped **Purchase Cost** (left) and **Selling Price** (right) along with their GST checkboxes and previews in `_showPieceModal`.
   - Updated `updateGstPreviews()` so checking **Add GST** immediately shows the preview line even before entering a number.

### Verification Run
- `node --check` passed on `lib/rbac.js`, `modules/inventory.js`, and `modules/reports.js`.

---

## Remaining / Future Work
1. **Manual Browser Verification:** Test per-item batch breakdown, Stock by Batches (Edit Qty, + Tag Items, Delete), read-only Reports → Batches navigation, multi-select & Min/Max price filters, and keyboard navigation at `http://localhost:3000`.
2. **Keyboard Audit Across Other Modules:** Apply `.gemini/rules/keyboard-accessibility.md` to remaining custom dropdowns/modals in `billing.js` and `reports.js` as they are touched.
