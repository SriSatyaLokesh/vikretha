# Stock by Batches Screen & Read-Only Reports — Implementation Plan

**Branch:** `feat/item-batch-breakdown`  
**Status:** Implemented

---

## 1. Problem Statement
1. **No way to edit a wrong batch quantity:** Editing `Quantity` in the Edit Item modal only updates `inventory.stock` without updating the specific batch entry, causing `item.stock` and batch totals to drift.
2. **Split batch management:** `+ New Batch` and Restock live in `modules/inventory.js`, while `+ Tag Items` and `Delete` live in `modules/reports.js` (which should be strictly read-only analytics).

---

## 2. Architecture
- **Inventory (`#/inventory` & `#/inventory/batches`):** Owns all operational stock & batch mutations (`+ New Batch`, `+ Tag Items`, `Edit Qty`, `Delete Batch`, `Items` list & filters).
- **Reports (`#/reports/batches`):** Strictly read-only financial/profit view with **"Manage in Inventory →"** navigation to `#/inventory/batches`.

---

## 3. Detailed Design

### 3.1 Routing & RBAC (`lib/rbac.js`)
- Update `canAccessRoute(rbacCtx, 'inventory', routeParam)`:
  - When `routeParam === 'batches'`, require `can(rbacCtx, 'inventory.view') && can(rbacCtx, 'batches.manage')`.

### 3.2 Inventory Tabs (`modules/inventory.js`)
- Update `render(container, routeParam = null)`:
  - When `batches.manage` is enabled, render accessible tabs (`role="tablist"`): **Items** (`#/inventory`) and **Stock by Batches** (`#/inventory/batches`), with `ArrowLeft`/`ArrowRight` keyboard switching.
  - Toggle `#inv-items-pane` vs `#inv-batches-pane` based on `routeParam === 'batches'`.

### 3.3 Stock by Batches Pane (`modules/inventory.js`)
- Uses live `_batches` and `_items` `onSnapshot` data (no `limit(50)`).
- Filters: search (batch label or item name), status (`All` / `Open` / `Sold Out`), date, plus `Reset`.
- Each batch card shows summary stats, `+ Tag Items`, `Delete`, and an item table with an **Edit Qty** button per row.
- **Edit Batch Item Qty (`_showEditBatchItemQtyModal`):**
  - Edits `qty_bought` (validated `>= qty_sold`, so `qty_remaining >= 0`) and optional `unit_cost` (`cost_price.view`).
  - Atomically commits via `writeBatch`:
    1. Updates batch item `qty_bought`, `qty_remaining`, `unit_cost`, `line_cost`, recomputes `computeBatchTotals`, updates batch `status` (`open` / `sold_out`), and adjusts `daily_summary.batch_cost` by cost delta.
    2. Adjusts `inventory/{item_id}.stock` (or `sizes.{size_key}.stock`) by `delta = newBought - oldBought` and recomputes WAC `purchase_price` across all remaining batch entries.
- **Moved Modals:** `_showTagItemsToBatchModal` and `_showDeleteBatchModal` (with `_commitChunkedBatchOps` and `recomputeWACOnBatchRemoval`) live in `modules/inventory.js`.

### 3.4 Read-Only Reports → Batches (`modules/reports.js`)
- Remove `+ Tag Items`, `Delete`, and their mutation modals from `modules/reports.js`.
- Add a **"Manage in Inventory →"** button in `#rpt-batches-pane` and per-batch **"Open in Inventory →"** button navigating to `#/inventory/batches`.
