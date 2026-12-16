# Batch Restock Selection & Batch Deletion — Implementation Plan

**Branch:** `feat/batch-restock-and-delete` (from `upstream/main`)  
**Status:** Implemented

---

## 1. Problem Statement
1. **Restock Batch Selection:** In the Inventory Edit modal's **Restock Assistant**, users cannot choose which purchase batch they are restocking into. Restocks either implicitly append to the item's single `batch_id` or create a new batch without giving the user a choice.
2. **Batch Deletion:** In **Reports → Purchase Batches**, there is no capability to delete a batch. Users need to be able to delete a batch with a checkbox option to either:
   - **Detag items (default, checkbox unchecked):** Remove the batch record and clear `batch_id` on tagged inventory items while keeping inventory items and stock intact.
   - **Delete items (checkbox checked):** Remove the batch record and delete exclusive items, while safely handling items shared across multiple batches.

---

## 2. Detailed Design

### 2.1 Costing Helper (`lib/costing.js`)
Add `recomputeWACOnBatchRemoval({ currentStock, currentCost, removedQty, removedUnitCost, remainingBatchEntries })`:
- `newStock = Math.max(0, currentStock - removedQty)`
- If `newStock <= 0`, return `currentCost` (rounded to 2 decimals).
- Sum `qty_remaining` and `qty_remaining * unit_cost` across `remainingBatchEntries` (other batches containing the item with `qty_remaining > 0`).
- **Fully batch-tracked case** (`sumRemainingQty >= newStock` and `sumRemainingQty > 0`):
  - Return `round2(sumRemainingValue / sumRemainingQty)` (avoids rounding drift).
- **Mixed tracked + untracked stock** (or no remaining batch entries):
  - Compute Reverse-WAC: `((currentStock * currentCost) - (removedQty * removedUnitCost)) / newStock`, clamped at `>= 0`.

### 2.4 Earned Profit Bug Fix (`modules/billing.js`, `modules/reports.js`)
- **Root cause:** In `modules/billing.js` (`_submitSale`), `cartArr` items store selling price on `item.price`, but batch FIFO allocation read `Number(item.unit_price || 0)`, causing `effectiveUnitPrice` to always evaluate to `0` and `realized_profit` to be recorded as `-cogs`.
- **Fix:** Use `Number(item.price ?? item.unit_price ?? 0) * discountRatio` when calling `allocateSaleToBatches`, and color per-item `realized_profit` in `modules/reports.js` red when negative.

### 2.5 Modal Guidelines & Default Filter Alignment (`modules/inventory.js`, `modules/reports.js`)
- Aligned batch modals (`_showQuickBatchModal`, `_showNewBatchModal`, `_showTagItemsToBatchModal`, `_showDeleteBatchModal`) with `lib/modal.js` (`size: 'sm' | 'md' | 'lg'`, `.modal-body` padding/scroll, `.modal-footer` actions, and `confirmOnDiscard: false` on delete confirmation).
- Changed Reports → Purchase Batches date filter (`#rpt-batch-date`) default from today's date to `""` (**All Dates** by default).

### 2.2 Restock Batch Selection (`modules/inventory.js`)
In `_showPieceModal` (edit mode, Restock Assistant):
1. Add `<select id="restock-batch-select">` and a `+ New Batch` button (reusing `_showQuickBatchModal`) inside `restockBox`, visible when `#restock-log-batch` is checked.
2. Populate options with:
   - `"__new__"` — `Create new batch for today (Restock: <Item Name>)`
   - Open batches (`status !== 'sold_out'`), pre-selecting `item.batch_id` if it is open (otherwise `"__new__"` or latest open batch).
3. Update `pendingRestock` to `{ qty, unit_cost, targetBatchId }` when `Apply Restock` is clicked, and show a brief queued status note near the Restock Assistant button.
4. In `_showEditModal`'s `onSave`:
   - If `pendingRestock.targetBatchId && pendingRestock.targetBatchId !== '__new__'`, call `_appendItemsToBatch(pendingRestock.targetBatchId, [entry])`.
   - Otherwise, call `_createPurchaseBatch({ date: today, label: \`Restock: ${item.name}\`, entries: [entry], skipInventoryUpdate: true })`.

### 2.3 Batch Deletion (`modules/reports.js`)
In `_loadBatches`:
1. Add a **Delete** button (`rpt-delete-batch-btn`) on each batch card header.
2. Clicking **Delete** opens `_showDeleteBatchModal(batchDoc, container)`:
   - Shows batch label/ID, date, and item count.
   - Checkbox (unchecked by default): `Also delete items from inventory`.
   - Explains **Detag (default)** vs **Delete items** (including multi-batch shared item behavior).
3. On confirm (via `writeBatch`, chunked if >450 ops):
   - Fetch all batches (to detect items shared with other batches) and query `inventory` where `batch_id == batchDoc.id`.
   - **Detag (unchecked):** For each inventory doc with `batch_id == batchDoc.id`, set `batch_id` to another open batch containing that item (if any) or `null`. Leave `stock` and `purchase_price` untouched.
   - **Delete items (checked):**
     - **Exclusive items** (not present in any other batch): delete the inventory doc.
     - **Shared items** (also present in other batches): do **not** delete the product. Subtract `qty_remaining` from `stock` (clamped at `>= 0`) and `sizes[size_key].stock` if `size_key` is set, reassign `batch_id` if it pointed to `batchDoc.id`, and recompute `purchase_price` via `recomputeWACOnBatchRemoval`.
   - Update `daily_summary/{batchDoc.date}` with `batch_cost: increment(-Number(batchDoc.total_cost || 0))` and `batch_count: increment(-1)` (using `{ merge: true }`).
   - Delete `batches/{batchDoc.id}`.
   - Refresh `_loadBatches(container)` and show a confirmation toast.

---

## 3. Future Phase (Out of Scope)
- **Structured Audit Logging:** Record who edited/deleted what (`actor`, `action`, `collection`, `docId`, `before`/`after`, `timestamp`) in a dedicated `audit_logs` subcollection.

---

## 4. Verification
- Node syntax check (`node --check`) on modified JS modules.
- Unit verification of `recomputeWACOnBatchRemoval` across fully-tracked, FIFO-partially-sold, mixed tracked+untracked, and clamped edge cases.
- Manual UI verification of Restock batch selection and Batch deletion (both detag and delete-items modes).
