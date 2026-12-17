# Reports Profit, Filters & Calculation Info — Spec

**Branch:** `feat/reports-profit-and-filters` (branched from `upstream/main` `501eacd`)  
**Status:** Implemented

---

## 1. Objectives

1. **Purchase Cost, Sold Price & Profit Visibility**
   - Surface **Purchase Cost**, **Sold Price**, and **Profit** (with margin `%`) on both the **Sales** and **Batches** tabs in Reports (`modules/reports.js`), gated by `can(_rbac, 'cost_price.view')`.
   - On **Sales**, compute fallback cost/profit from `items[]` (`purchase_price × qty`) for legacy bills without `cogs` / `gross_profit`.
   - On **Batches**, surface realized batch figures (`realized_cogs` as **Sold Items Cost**, `realized_revenue` as **Sold Price**, and `realized_profit` as **Earned Profit**) in the summary cards, batch card headers, and per-item tables.

2. **Sales Screen Filters**
   - Add **Batch** filter (`#rpt-batch-filter`, matching `item.batch_allocations[].batch_doc_id` / `batch_id`).
   - Add **Profit Status** pills (`All`, `Profitable`, `Loss`), **Purchase Cost ₹** range, **Profit ₹** range, and **Sort by** options (`Purchase Cost ↓/↑`, `Profit ↓/↑`) when `cost_price.view` is allowed.

3. **Batches Screen Filters**
   - Replace the single-date bar in `#rpt-batches-pane` with a full filter toolbar and collapsible filter panel matching Sales:
     - Search (batch name, ID, or item name)
     - Status pills (`All`, `Open`, `Sold Out`)
     - Quick date presets (`Today`, `Yesterday`, `This week`, `This month`, `Last 30 days`) + custom `From`–`To` date range
     - Profit Status pills (`All`, `Profitable`, `Loss`)
     - **Sold Price ₹**, **Sold Cost ₹**, and **Profit ₹** min–max ranges
     - Sort (`Newest`, `Oldest`, `Sold Price ↓/↑`, `Sold Cost ↓/↑`, `Earned Profit ↓/↑`)
     - Active filter chips & Clear button

4. **Calculation Info `(i)` Buttons**
   - Add a reusable `_infoBtn(title, desc, formula)` trigger and shared floating `#rpt-info-popover` above/beside every calculated KPI and table column across **Sales**, **Customers**, and **Batches** to explain what the metric is and how it is calculated.

---

## 2. File Changes

| File | Purpose |
| :--- | :--- |
| `modules/reports.js` | Sales & Batches cost/sold/profit metrics, Sales batch & cost/profit filters, Batches filter panel & chips, `_infoBtn` & `#rpt-info-popover` across Sales, Customers, and Batches. |
| `styles/main.css` | Styles for `.rpt-info-btn`, `.rpt-info-popover`, `.rpt-calc-head`, `.rpt-stat-chip--calc`, `.rpt-batches-summary-grid`, and filter chip variants. |
| `README.md` | Document new Reports metrics, filters, and calculation info tooltips. |
| `docs/spec/reports-profit-filters-and-info-plan.md` | This specification document. |
| `docs/handoff-reports-profit-and-filters.md` | Session handoff summary. |
