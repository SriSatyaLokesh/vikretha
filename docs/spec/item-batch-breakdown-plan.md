# Per-Item Batch Breakdown — Implementation Plan

**Branch:** `feat/item-batch-breakdown` (from `upstream/main`)  
**Status:** Implemented

---

## 1. Problem Statement
In **Reports → Purchase Batches**, users can see which items belong to each batch, but there is no way to look at a single inventory item and see how its total stock is split across purchase batches (e.g., item X with 100 units across batches A, B, and C).

---

## 2. Design Goals
- **Read-only UI:** Zero Firestore writes and zero schema changes.
- **Zero extra Firestore reads:** Reuse `_batches` already subscribed via `onSnapshot` in `modules/inventory.js` (gated by `batches.manage`).
- **Two places in Inventory:**
  1. **Quick-Peek Badge + Modal** directly on Inventory table rows and mobile cards.
  2. **Stock by Batch Section** inside the Item Edit modal (`_showPieceModal`).
- **Reconcile total stock:** Show an **Unbatched / Opening stock** row when `item.stock` exceeds the sum of `qty_remaining` across batches.

---

## 3. Detailed Design (`modules/inventory.js`)

### 3.1 Shared Breakdown Helper
- `_getItemBatchBreakdown(item)`:
  - Scans `_batches` for entries where `entry.item_id === item.id` and remaining quantity (`qty_remaining ?? (qty_bought - qty_sold)`) `> 0`.
  - Computes `totalStock` (from `item.sizes` if `item.hasSizes`, otherwise `item.stock ?? 0`), `batchTotal`, and `unbatchedQty = Math.max(0, totalStock - batchTotal)`.
  - Sorts batch rows oldest-first (FIFO order, matching `billing.js` deduction order).
- `_buildBatchBreakdownEl(item)`:
  - Renders a clean, shared read-only table of `Batch (Date)`, `Size` (when any row has `sizeKey`), `Remaining`, `Bought / Sold`, and `Unit Cost` (only when `can(_rbac, 'cost_price.view')`), plus an `Unbatched / Opening stock` row when `unbatchedQty > 0`.

### 3.2 Place 1 — Inventory Table & Mobile Cards Quick-Peek
- In `_renderList(container)`:
  - When `canBatches` is true and an item has `rows.length > 0`, render a clickable `<button type="button" class="inv-batch-peek-btn" data-batch-peek-id="...">` pill (e.g. `3 batches`) next to the stock count in both `#inv-table-body` and `#inv-mobile-list`.
  - Re-render `_renderList(container)` when the `_batches` `onSnapshot` callback fires so badge counts stay in sync with sales and restocks.
- In `render(container)`:
  - Handle clicks on `.inv-batch-peek-btn` (calling `e.stopPropagation()` so it does not open `_showEditModal`, and allowing `batches.manage` users to peek even without `inventory.edit`).
  - `_showItemBatchBreakdownModal(item)` opens a `createModalShell({ title: ..., size: 'md' })` modal displaying item name, total stock, and `_buildBatchBreakdownEl(item)`.

### 3.3 Place 2 — Item Edit Modal (`_showPieceModal`)
- When editing an existing `item` and `canBatches` is true:
  - Render a compact **"Stock by Batch"** section right below the Quantity / Restock Assistant block using `_buildBatchBreakdownEl(item)`.
  - If the item has no batch entries with remaining stock, display a subtle empty note (`No active batch stock recorded for this item.`).

---

## 4. Inventory Filters & Keyboard UX (`modules/inventory.js`, `styles/main.css`)

### 4.1 Multi-Select & Price Range Filters
- **Batch (Multi-select):** Shown when `batches.manage` is enabled; checkbox dropdown of all batches + `Unbatched / Opening stock`.
- **Types (Multi-select):** Checkbox dropdown of unique item types.
- **Brands (Multi-select):** Checkbox dropdown of unique item brands.
- **Price Range (Inclusive):** Separate `Min ₹` and `Max ₹` numeric boxes (`min <= price <= max`) without browser spin buttons, with dynamic `0` and `Math.ceil(maxPrice)` placeholders.
- **Per-filter `×` clear + always-present `Reset`:** Each filter has an inline `×` clear button when active; the `Reset` button is always rendered and muted (`disabled`) until at least one filter is active so the filter row never shifts horizontally.

### 4.2 Keyboard Navigation & Focus Preservation
- **Preserve focus on re-render:** `_syncMultiSelect` records the focused option value (or clear button) before updating `menu.innerHTML` and restores focus after re-render.
- **Dropdown keyboard navigation:**
  - Trigger button: `ArrowDown` / `Enter` / `Space` opens the menu and focuses the first item; `aria-expanded` stays synced.
  - Inside open menu: `ArrowDown` / `ArrowUp` move between items, `Home` / `End` jump to first / last item, `Escape` closes the menu and returns focus to the trigger, and `Tab` closes the menu as focus moves to the next control.
  - Activating `×` or `Clear (N)` returns focus to the filter's trigger button.
- **Focus styling:** `.inv-multi-opt:focus-within` and `.inv-filter-x:focus-visible` provide clear keyboard focus indicators.

### 4.3 Item Modal Price Field Order (`_showPieceModal`)
- Swap `costCol` (Purchase Cost + Purchase GST checkbox) and `priceCol` (Selling Price + Selling GST checkbox) inside `priceGridWrap` so Purchase Cost appears first (left) when `cost_price.view` is enabled, followed by Selling Price (right).
