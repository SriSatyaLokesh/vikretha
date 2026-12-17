# Session Handoff — `feat/reports-profit-and-filters`

## Branch & Environment
- **Branch:** `feat/reports-profit-and-filters` (created from `upstream/main` — `501eacd`)
- **Firebase Plan Constraint:** **100% Firebase Spark (Free) Tier** compatible (no Cloud Functions; client-side + existing Firestore collections only).

---

## Completed Work

1. **Purchase Cost, Sold Price & Profit in Reports (`modules/reports.js`):**
   - **Sales Tab (`_renderStats`, `_renderRows`, `_exportFiltered`):**
     - Added **Purchase Cost** (`cogs` with `Σ(item.purchase_price × qty)` fallback), **Sold Price** (`total`), and **Profit** (`gross_profit` + margin `%`) to the Sales stats bar and table columns, gated by `can(_rbac, 'cost_price.view')`.
     - Updated Excel export headers (`Purchase Cost (COGS)`, `Gross Profit`, `Margin %`) and fallback calculations.
   - **Batches Tab (`_renderBatches`, `_getBatchMetrics`):**
     - Added **Sold Items Cost** (`realized_cogs`), **Sold Price** (`realized_revenue`), and **Earned Profit** (`realized_profit` + margin `%`) to the Batch summary cards, batch card headers, and per-item batch tables (`Sold Cost`, `Sold Price`, `Profit`).

2. **Sales Screen Filters (`modules/reports.js`):**
   - Added **Batch** filter (`#rpt-batch-filter`, populated from `batches` and matched against `item.batch_allocations[].batch_doc_id` / `batch_id`).
   - Added **Profit Status** pills (`All`, `Profitable`, `Loss`), **Purchase Cost ₹** min–max (`#rpt-cost-min` / `#rpt-cost-max`), **Profit ₹** min–max (`#rpt-profit-min` / `#rpt-profit-max`), and **Sort by** options (`Purchase Cost ↓/↑`, `Profit ↓/↑`) when `cost_price.view` is allowed.
   - Updated `_renderActiveChips()` and `_updateFilterBadge()` to include all new filters.

3. **Batches Screen Filters (`modules/reports.js`):**
   - Replaced the single-date bar in `#rpt-batches-pane` with a full filter toolbar and collapsible `#rpt-batch-filter-panel` matching Sales:
     - Search (`#rpt-batch-search`) by batch name, ID, or item name.
     - **Status** pills (`All`, `Open`, `Sold Out`).
     - **Quick date** presets (`Today`, `Yesterday`, `This week`, `This month`, `Last 30 days`) + custom `From`–`To` date range.
     - **Profit Status** pills (`All`, `Profitable`, `Loss`), **Sold Price ₹**, **Sold Cost ₹**, and **Profit ₹** min–max ranges, and **Sort by** (`Newest`, `Oldest`, `Sold Price ↓/↑`, `Sold Cost ↓/↑`, `Earned Profit ↓/↑`).
     - Active filter chips (`#rpt-batch-active-chips`) and Clear button (`#rpt-batch-clear-btn`).

4. **Calculation Info `(i)` Buttons & Popover (`modules/reports.js`, `styles/main.css`):**
   - Added `_infoBtn(title, desc, formula)` and a single shared floating `#rpt-info-popover` positioned relative to the clicked button (never clipped by table scroll containers).
   - Placed `(i)` triggers above/beside calculated KPIs and table headers across **Sales**, **Customers** (`_renderCustomerSummary`, `_openCustomerSlideOver`), and **Batches**, showing what each calculation is and its formula. Dismisses on outside click, re-click, or `Escape`.

---

## Verification Status
- `node --check modules/reports.js` passed with exit code `0`.
- Live browser/Firebase UI testing has **not** been run in this session.

## Next Steps
1. Test `#/reports`, `#/reports/customers`, and `#/reports/batches` in the browser (desktop + mobile) with both `cost_price.view` enabled and disabled, and verify `(i)` popover positioning and all filter combinations.
2. Open a PR from `feat/reports-profit-and-filters` to `upstream/main` (`SriSatyaLokesh/vikretha`).
