# Session Handoff — `feat/batch-restock-and-delete`

## Branch & Environment
- **Branch:** `feat/batch-restock-and-delete` (created from `upstream/main` — `https://github.com/SriSatyaLokesh/vikretha.git`)
- **Dev Server:** Running on `http://localhost:3000` (`npm start`)
- **Firebase Plan Constraint:** 100% Firebase Spark (Free) Tier compatible (client-side + Firestore Security Rules only).

---

## Completed in This Session

1. **Plan-First Rule & Spec Doc:**
   - Added `.gemini/rules/plan-before-implement.md` requiring every implementation to check/update a plan in `docs/` before modifying code.
   - Documented the full design and fixes in `docs/spec/batch-restock-and-delete-plan.md`.
2. **Restock Batch Selection (`modules/inventory.js`):**
   - Added `#restock-batch-select` and a `+ New` quick-create batch button inside the Restock Assistant (`_showPieceModal` edit mode), visible when `Log restock to purchase batch` is checked.
   - Supports selecting any open batch, creating a new batch on the fly (`_showQuickBatchModal`), or creating a new batch for today (`__new__`).
   - Displays a queued restock note on `Apply Restock` and routes `pendingRestock.targetBatchId` in `_showEditModal` (`onSave`).
3. **Batch Deletion & WAC Recomputation (`lib/costing.js`, `modules/reports.js`):**
   - Added `recomputeWACOnBatchRemoval` in `lib/costing.js` using Remaining-Batches WAC for fully tracked stock and Reverse-WAC fallback for mixed tracked/untracked stock.
   - Added a `Delete` button on each batch card in `_loadBatches`, opening `_showDeleteBatchModal`:
     - **Unchecked (default — Detag):** Clears `batch_id` (or reassigns to another open batch containing the item) without altering `stock` or `purchase_price`.
     - **Checked (Delete items):** Deletes exclusive items; for shared multi-batch items, subtracts `qty_remaining` from `stock` (and `sizes[size_key].stock` if applicable), reassigns `batch_id` if needed, and updates `purchase_price` via `recomputeWACOnBatchRemoval`.
     - Decrements `daily_summary` `batch_cost` and `batch_count` and deletes the batch doc via chunked `writeBatch` commits (`_commitChunkedBatchOps`).
4. **Earned Profit Bug Fix (`modules/billing.js`, `modules/reports.js`):**
   - Fixed `_submitSale` in `modules/billing.js` reading `item.unit_price` (always `undefined`) instead of `item.price` when calling `allocateSaleToBatches`.
   - Updated per-item Earned Profit color in `modules/reports.js` to render negative values in `var(--danger)`.
5. **Modal & Filter UI Alignment (`modules/inventory.js`, `modules/reports.js`):**
   - Aligned `_showQuickBatchModal`, `_showNewBatchModal`, `_showTagItemsToBatchModal`, and `_showDeleteBatchModal` with `lib/modal.js` (`size: 'sm' | 'md' | 'lg'`, `.modal-body`, `.modal-footer`, and `confirmOnDiscard: false` on delete confirmation).
   - Changed `#rpt-batch-date` in `modules/reports.js` to default to `""` (**All Dates**) instead of today's date.

### Verification Run
- `node --check` passed on `lib/costing.js`, `modules/billing.js`, `modules/inventory.js`, and `modules/reports.js`.
- Verified `recomputeWACOnBatchRemoval` with 5 `node --input-type=module` assertions (fully tracked, partially sold FIFO, mixed tracked+untracked, zero stock, and clamped negative reverse-WAC).

### Current Working Tree (Uncommitted)
- Modified: `lib/costing.js`, `modules/billing.js`, `modules/inventory.js`, `modules/reports.js`
- Added: `.gemini/rules/plan-before-implement.md`, `docs/spec/batch-restock-and-delete-plan.md`, `docs/handoff-batch-restock-delete.md`

---

## Remaining / Future Work
1. **Manual Browser Verification:** Test restocking into a chosen batch, deleting a batch (both detag and delete-items on exclusive + shared items), and creating a new sale to confirm Earned Profit updates.
2. **Future Phase — Structured Audit Logging:** Track who edited/deleted what (`actor`, `action`, `collection`, `docId`, `before`/`after` diff, `timestamp`) in a dedicated `audit_logs` subcollection.

---

## Recommended Next Steps
1. Perform manual end-to-end verification in the browser at `http://localhost:3000`.
2. Review `git diff` and commit the changes on `feat/batch-restock-and-delete`.
