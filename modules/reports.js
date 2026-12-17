/**
 * modules/reports.js - Sales History & Bill Management
 * Paginated sales list with date-range filter, search, detail panel, and receipt navigation.
 * Exported: render(container, routeParam) - called by app.js on #/reports route.
 */

import { db, auth } from '../lib/firebase-init.js';
import {
  collection, doc, query, orderBy, where, limit, startAfter,
  getDocs, getDoc, updateDoc, serverTimestamp, Timestamp,
  writeBatch, increment
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID, CURRENCY, LOCALE } from '../shop.config.js';
import { toast } from '../lib/toast.js';
import { createModalShell } from '../lib/modal.js';
import { getCurrentRBAC, can } from '../lib/rbac.js';
import {
  listCustomers,
  getCustomerBills,
  syncCustomerStatsFromBills,
  ensureAllCustomersBackfilled,
  adjustCustomerBilledTotal,
  resolveCustomerIdByPhone,
  normalizePhoneDigits
} from '../lib/customers.js';

// ── Module state ──────────────────────────────────────────────────────────────
let _rbac     = null;
let _allDocs  = [];   // loaded QueryDocumentSnapshots
let _filtered = [];   // after client-side search filter
let _lastDoc  = null; // pagination cursor
let _loading  = false;
let _fromDate = null; // ISO date string 'YYYY-MM-DD' or null
let _toDate   = null;
let _fromTime = null; // 'HH:MM' or null
let _toTime   = null;
let _searchTimer = null;
let _escKeyHandler = null;
let _invCache = null; // inventory items cache (fetched once per session)

// ── SheetJS cache ─────────────────────────────────────────────────────────────
let _rptXLSX = null;

// ── Advanced filter state ─────────────────────────────────────────────────────
let _payFilter      = 'all';    // 'all' | 'cash' | 'upi' | 'card' | 'split'
let _sortOrder      = 'newest'; // 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'items_desc' | 'items_asc' | 'profit_desc' | 'profit_asc' | 'cost_desc' | 'cost_asc'
let _amtMin         = null;     // Sold Price min
let _amtMax         = null;     // Sold Price max
let _costMin        = null;     // Purchase Cost min
let _costMax        = null;     // Purchase Cost max
let _profitMin      = null;     // Profit min
let _profitMax      = null;     // Profit max
let _profitStatus   = 'all';    // 'all' | 'profit' | 'loss'
let _batchFilter    = 'all';    // 'all' | batch_doc_id
let _batchesCache   = null;     // cached [{ id, label, date }] for Sales batch filter
let _filterPanelOpen = false;

// ── Batches tab state ─────────────────────────────────────────────────────────
let _allBatches           = [];
let _filteredBatches      = [];
let _batchesLoaded        = false;
let _batchFilterPanelOpen = false;
let _batchStatusFilter    = 'all';    // 'all' | 'open' | 'sold_out'
let _batchFromDate        = null;
let _batchToDate          = null;
let _batchSortOrder       = 'newest'; // 'newest' | 'oldest' | 'sold_desc' | 'sold_asc' | 'cost_desc' | 'cost_asc' | 'profit_desc' | 'profit_asc'
let _batchCostMin         = null;
let _batchCostMax         = null;
let _batchSoldMin         = null;
let _batchSoldMax         = null;
let _batchProfitMin       = null;
let _batchProfitMax       = null;
let _batchProfitStatus    = 'all';    // 'all' | 'profit' | 'loss'
let _batchSearchTimer     = null;
let _activeInfoBtn        = null;

// ── Customers tab state ───────────────────────────────────────────────────────
let _activeTab       = 'sales';   // 'sales' | 'customers'
let _allCustomers    = [];        // { id, name, phone, lastSaleAt } — loaded once
let _custListLoaded  = false;
let _custPhone       = null;      // phone of customer whose bills are shown
let _custBills       = [];        // customer bill QueryDocumentSnapshots
let _custLastDoc     = null;
let _custLoading     = false;
let _custSort        = 'billed_desc';
let _custSearchTimer = null;

// ── Utilities ─────────────────────────────────────────────────────────────────

function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function _fmt(amount) {
  return CURRENCY + Number(amount || 0).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function _getSalePaymentBreakdown(s) {
  const total = +(Number(s.total || 0).toFixed(2));
  if (total <= 0) return { cash: 0, upi: 0, card: 0 };

  const mode = String(s.payment_mode || 'cash').trim().toLowerCase();

  if (mode === 'upi')  return { cash: 0, upi: total, card: 0 };
  if (mode === 'card') return { cash: 0, upi: 0, card: total };
  if (mode === 'cash') return { cash: total, upi: 0, card: 0 };

  if (mode === 'split' && s.payment_split) {
    const rawCash = Math.max(0, +(Number(s.payment_split.cash || 0).toFixed(2)));
    const rawUpi  = Math.max(0, +(Number(s.payment_split.upi  || 0).toFixed(2)));
    const rawCard = Math.max(0, +(Number(s.payment_split.card || 0).toFixed(2)));
    const rawSum  = +(rawCash + rawUpi + rawCard).toFixed(2);

    if (rawSum > 0) {
      if (Math.abs(rawSum - total) <= 0.01) {
        const diff = +(total - rawSum).toFixed(2);
        if (rawCash >= rawUpi && rawCash >= rawCard) {
          return { cash: +(rawCash + diff).toFixed(2), upi: rawUpi, card: rawCard };
        } else if (rawUpi >= rawCard) {
          return { cash: rawCash, upi: +(rawUpi + diff).toFixed(2), card: rawCard };
        } else {
          return { cash: rawCash, upi: rawUpi, card: +(rawCard + diff).toFixed(2) };
        }
      }
      const scale = total / rawSum;
      const c = +(rawCash * scale).toFixed(2);
      const u = +(rawUpi  * scale).toFixed(2);
      const k = +(total - c - u).toFixed(2);
      return { cash: c, upi: u, card: k };
    }
  }

  return { cash: total, upi: 0, card: 0 };
}

function _infoBtn(title, desc, formula) {
  return `<button type="button" class="rpt-info-btn"
    data-info-title="${escapeHtml(title)}"
    data-info-desc="${escapeHtml(desc)}"
    data-info-formula="${escapeHtml(formula)}"
    aria-label="Info: ${escapeHtml(title)}"
    aria-expanded="false">i</button>`;
}

function _closeInfoPopover() {
  const pop = document.getElementById('rpt-info-popover');
  if (pop) pop.classList.remove('rpt-info-popover--open');
  if (_activeInfoBtn) {
    _activeInfoBtn.setAttribute('aria-expanded', 'false');
    _activeInfoBtn = null;
  }
}

function _bindInfoPopover(container) {
  const pop = container.querySelector('#rpt-info-popover');
  if (!pop) return;

  container.addEventListener('click', e => {
    const btn = e.target.closest('.rpt-info-btn');
    if (!btn) {
      if (!e.target.closest('#rpt-info-popover')) _closeInfoPopover();
      return;
    }
    e.preventDefault();
    e.stopPropagation();

    if (_activeInfoBtn === btn && pop.classList.contains('rpt-info-popover--open')) {
      _closeInfoPopover();
      return;
    }
    if (_activeInfoBtn) _activeInfoBtn.setAttribute('aria-expanded', 'false');

    _activeInfoBtn = btn;
    btn.setAttribute('aria-expanded', 'true');
    pop.innerHTML = `
      <div class="rpt-info-popover-title">${escapeHtml(btn.dataset.infoTitle || '')}</div>
      <div class="rpt-info-popover-desc">${escapeHtml(btn.dataset.infoDesc || '')}</div>
      ${btn.dataset.infoFormula ? `<div class="rpt-info-popover-formula">${escapeHtml(btn.dataset.infoFormula)}</div>` : ''}
    `;
    pop.classList.add('rpt-info-popover--open');

    const rect = btn.getBoundingClientRect();
    const popRect = pop.getBoundingClientRect();
    let top = rect.bottom + 6;
    if (top + popRect.height > window.innerHeight - 12) {
      top = Math.max(12, rect.top - popRect.height - 6);
    }
    let left = rect.left - (popRect.width / 2) + (rect.width / 2);
    left = Math.max(12, Math.min(left, window.innerWidth - popRect.width - 12));
    pop.style.top = `${top}px`;
    pop.style.left = `${left}px`;
  });

  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && pop.classList.contains('rpt-info-popover--open')) {
      _closeInfoPopover();
    }
  });
}

function _getSaleCost(s) {
  if (s?.cogs != null) return +(Number(s.cogs) || 0).toFixed(2);
  return +((s?.items || []).reduce((sum, it) => {
    const qty = Number(it.qty || it.quantity || 0);
    const pp  = Number(it.purchase_price || 0);
    return sum + qty * pp;
  }, 0)).toFixed(2);
}

function _getSaleProfit(s) {
  if (s?.gross_profit != null) return +(Number(s.gross_profit) || 0).toFixed(2);
  return +(Number(s?.total || 0) - _getSaleCost(s)).toFixed(2);
}

function _getSaleBatchIds(s) {
  const ids = new Set();
  for (const it of (s?.items || [])) {
    for (const alloc of (it.batch_allocations || [])) {
      if (alloc.batch_doc_id) ids.add(String(alloc.batch_doc_id));
      if (alloc.batch_id) ids.add(String(alloc.batch_id));
    }
  }
  return ids;
}

function _getBatchMetrics(b) {
  const items = Array.isArray(b?.items) ? b.items : [];
  const soldCost = b?.realized_cogs != null
    ? +(Number(b.realized_cogs) || 0).toFixed(2)
    : +(items.reduce((s, it) => s + Number(it.qty_sold || 0) * Number(it.unit_cost || 0), 0)).toFixed(2);
  const soldPrice = b?.realized_revenue != null
    ? +(Number(b.realized_revenue) || 0).toFixed(2)
    : +(items.reduce((s, it) => s + Number(it.realized_revenue || 0), 0)).toFixed(2);
  const earnedProfit = b?.realized_profit != null
    ? +(Number(b.realized_profit) || 0).toFixed(2)
    : +(soldPrice - soldCost).toFixed(2);
  const totalCost = +(Number(b?.total_cost || 0)).toFixed(2);
  const projectedProfit = +(Number(b?.projected_profit || 0)).toFixed(2);
  const remainingCost = +(items.reduce((s, it) => {
    const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
    return s + Math.max(0, rem) * Number(it.unit_cost || 0);
  }, 0)).toFixed(2);
  return { soldCost, soldPrice, earnedProfit, totalCost, projectedProfit, remainingCost };
}

async function _populateSalesBatchDropdown(container) {
  const sel = container.querySelector('#rpt-batch-filter');
  if (!sel) return;
  try {
    if (!_batchesCache) {
      const snap = await getDocs(query(collection(db, 'shops', SHOP_ID, 'batches'), orderBy('date', 'desc'), limit(100)));
      _batchesCache = snap.docs.map(d => ({
        id: d.id,
        batch_id: d.data().batch_id || d.id,
        label: d.data().label || d.data().batch_id || d.id,
        date: d.data().date || ''
      }));
    }
    const current = _batchFilter;
    sel.innerHTML = `<option value="all">All Batches</option>` + _batchesCache.map(b =>
      `<option value="${escapeHtml(b.id)}">${escapeHtml(b.label)}${b.date ? ` (${escapeHtml(b.date)})` : ''}</option>`
    ).join('');
    sel.value = current;
  } catch (err) {
    console.warn('[Reports] Could not load batches for sales filter', err);
  }
}

// ── Tab switching ─────────────────────────────────────────────────────────────

function _switchTab(tab, container) {
  _activeTab = tab;
  container.querySelectorAll('.rpt-tab').forEach(btn => {
    const active = btn.dataset.tab === tab;
    btn.classList.toggle('rpt-tab--active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  const salesPane = container.querySelector('.reports-list-wrap');
  const salesPagn = container.querySelector('#rpt-pagination');
  const custPane  = container.querySelector('#rpt-customers-pane');
  const batchPane = container.querySelector('#rpt-batches-pane');
  const filterBar   = container.querySelector('.rpt-toolbar');
  const filterPanel = container.querySelector('#rpt-filter-panel');
  const activeChips = container.querySelector('#rpt-active-chips');
  const statsBar    = container.querySelector('#rpt-stats-bar');
  if (salesPane)   salesPane.style.display   = tab === 'sales' ? '' : 'none';
  if (salesPagn)   salesPagn.style.display   = tab === 'sales' ? '' : 'none';
  if (custPane)    custPane.style.display    = tab === 'customers' ? '' : 'none';
  if (batchPane)   batchPane.style.display   = tab === 'batches' ? '' : 'none';
  if (filterBar)   filterBar.style.display   = tab === 'sales' ? '' : 'none';
  if (filterPanel) filterPanel.style.display = tab === 'sales' ? '' : 'none';
  if (activeChips) activeChips.style.display = tab === 'sales' ? '' : 'none';
  if (statsBar)    statsBar.style.display    = tab === 'sales' ? '' : 'none';
  if (tab === 'customers') _loadAllCustomers(container);
  if (tab === 'batches') _loadBatches(container);
}

// ── Firestore query helpers ───────────────────────────────────────────────────

function _buildQuery(afterDoc = null) {
  const salesColl = collection(db, 'shops', SHOP_ID, 'sales');
  const constraints = [orderBy('timestamp', 'desc'), limit(_hasAdvancedFilters() ? 500 : 25)];

  if (_fromDate) {
    const timeStr = _fromTime || '00:00';
    constraints.push(where('timestamp', '>=', Timestamp.fromDate(new Date(`${_fromDate}T${timeStr}:00`))));
  }
  if (_toDate) {
    const timeStr = _toTime || '23:59';
    constraints.push(where('timestamp', '<=', Timestamp.fromDate(new Date(`${_toDate}T${timeStr}:59`))));
  }
  if (afterDoc) {
    constraints.push(startAfter(afterDoc));
  }

  return query(salesColl, ...constraints);
}

async function _loadSales(reset = true) {
  if (_loading) return;
  _loading = true;

  if (reset) {
    _allDocs = [];
    _lastDoc = null;
  }

  const loadingEl = document.getElementById('rpt-loading');
  const emptyEl   = document.getElementById('rpt-empty');
  const paginEl   = document.getElementById('rpt-pagination');

  if (loadingEl) loadingEl.style.display = 'block';
  if (emptyEl)   emptyEl.style.display   = 'none';
  if (paginEl)   paginEl.style.display   = 'none';

  try {
    const snap = await getDocs(_buildQuery(reset ? null : _lastDoc));
    _allDocs = reset ? snap.docs : [..._allDocs, ...snap.docs];
    _lastDoc = snap.docs.at(-1) ?? null;

    _applyAllFilters();
    _renderRows();

    if (paginEl) {
      paginEl.style.display = snap.docs.length === 25 ? 'flex' : 'none';
    }
  } catch (err) {
    console.error('reports: load failed', err);
    const tbody = document.getElementById('rpt-tbody');
    if (tbody) {
      tbody.innerHTML = `<tr><td colspan="4" style="text-align:center;color:var(--danger,#e55);padding:20px;">
        Failed to load sales. Please refresh.
      </td></tr>`;
    }
  } finally {
    _loading = false;
    if (loadingEl) loadingEl.style.display = 'none';
  }
}

// ── Filter helpers ────────────────────────────────────────────────────────────

function _hasAdvancedFilters() {
  return _payFilter !== 'all' || _batchFilter !== 'all' ||
         _amtMin != null || _amtMax != null ||
         _costMin != null || _costMax != null ||
         _profitMin != null || _profitMax != null || _profitStatus !== 'all' ||
         _sortOrder !== 'newest';
}

function _applyAllFilters() {
  const q = (document.getElementById('rpt-search')?.value ?? '').trim().toLowerCase();
  const canSeeCost = can(_rbac, 'cost_price.view');

  // 1. Payment filter
  let docs = _allDocs.filter(docSnap => {
    if (_payFilter === 'all') return true;
    return String(docSnap.data().payment_mode || 'cash').trim().toLowerCase() === _payFilter;
  });

  // 2. Batch filter (matches item.batch_allocations)
  if (_batchFilter !== 'all') {
    const selectedBatch = (_batchesCache || []).find(b => b.id === _batchFilter);
    docs = docs.filter(d => {
      const ids = _getSaleBatchIds(d.data());
      return ids.has(_batchFilter) || (selectedBatch?.batch_id && ids.has(selectedBatch.batch_id));
    });
  }

  // 3. Sold price (amount) range filter
  if (_amtMin != null && !isNaN(_amtMin)) {
    docs = docs.filter(d => (d.data().total || 0) >= _amtMin);
  }
  if (_amtMax != null && !isNaN(_amtMax)) {
    docs = docs.filter(d => (d.data().total || 0) <= _amtMax);
  }

  // 4. Purchase cost & Profit filters (cost_price.view only)
  if (canSeeCost) {
    if (_costMin != null && !isNaN(_costMin)) {
      docs = docs.filter(d => _getSaleCost(d.data()) >= _costMin);
    }
    if (_costMax != null && !isNaN(_costMax)) {
      docs = docs.filter(d => _getSaleCost(d.data()) <= _costMax);
    }
    if (_profitMin != null && !isNaN(_profitMin)) {
      docs = docs.filter(d => _getSaleProfit(d.data()) >= _profitMin);
    }
    if (_profitMax != null && !isNaN(_profitMax)) {
      docs = docs.filter(d => _getSaleProfit(d.data()) <= _profitMax);
    }
    if (_profitStatus === 'profit') {
      docs = docs.filter(d => _getSaleProfit(d.data()) >= 0);
    } else if (_profitStatus === 'loss') {
      docs = docs.filter(d => _getSaleProfit(d.data()) < 0);
    }
  }

  // 5. Text search
  if (q) {
    docs = docs.filter(docSnap => {
      const data = docSnap.data();
      const hasItemMatch = (data.items || []).some(item =>
        (item.barcode && String(item.barcode).toLowerCase().includes(q)) ||
        (item.name && String(item.name).toLowerCase().includes(q))
      );
      return (
        data.saleId?.toLowerCase().includes(q) ||
        (data.sale_id || '').toLowerCase().includes(q) ||
        data.customer_name?.toLowerCase().includes(q) ||
        data.customer_phone?.includes(q) ||
        hasItemMatch
      );
    });
  }

  // 6. Sort
  if (_sortOrder !== 'newest') {
    docs = [...docs];
    if (_sortOrder === 'oldest') {
      docs.sort((a, b) => (a.data().timestamp?.seconds || 0) - (b.data().timestamp?.seconds || 0));
    } else if (_sortOrder === 'amount_desc') {
      docs.sort((a, b) => (b.data().total || 0) - (a.data().total || 0));
    } else if (_sortOrder === 'amount_asc') {
      docs.sort((a, b) => (a.data().total || 0) - (b.data().total || 0));
    } else if (_sortOrder === 'cost_desc' && canSeeCost) {
      docs.sort((a, b) => _getSaleCost(b.data()) - _getSaleCost(a.data()));
    } else if (_sortOrder === 'cost_asc' && canSeeCost) {
      docs.sort((a, b) => _getSaleCost(a.data()) - _getSaleCost(b.data()));
    } else if (_sortOrder === 'profit_desc' && canSeeCost) {
      docs.sort((a, b) => _getSaleProfit(b.data()) - _getSaleProfit(a.data()));
    } else if (_sortOrder === 'profit_asc' && canSeeCost) {
      docs.sort((a, b) => _getSaleProfit(a.data()) - _getSaleProfit(b.data()));
    } else if (_sortOrder === 'items_desc') {
      const qty = d => (d.data().items || []).reduce((s, i) => s + (i.quantity || i.qty || 0), 0);
      docs.sort((a, b) => qty(b) - qty(a));
    } else if (_sortOrder === 'items_asc') {
      const qty = d => (d.data().items || []).reduce((s, i) => s + (i.quantity || i.qty || 0), 0);
      docs.sort((a, b) => qty(a) - qty(b));
    }
  }

  _filtered = docs;
}

function _renderStats() {
  const statsEl = document.getElementById('rpt-stats-bar');
  if (!statsEl) return;

  if (_filtered.length === 0) {
    statsEl.style.display = 'none';
    return;
  }

  const canSeeCost = can(_rbac, 'cost_price.view');
  let totalRev  = 0;
  let totalCost = 0;
  let totalProfit = 0;
  let cashTotal = 0, upiTotal = 0, cardTotal = 0;

  _filtered.forEach(docSnap => {
    const s = docSnap.data();
    const t = +(Number(s.total || 0).toFixed(2));
    totalRev += t;
    if (canSeeCost) {
      totalCost += _getSaleCost(s);
      totalProfit += _getSaleProfit(s);
    }
    const b = _getSalePaymentBreakdown(s);
    cashTotal += b.cash;
    upiTotal  += b.upi;
    cardTotal += b.card;
  });

  totalRev    = +(totalRev.toFixed(2));
  totalCost   = +(totalCost.toFixed(2));
  totalProfit = +(totalProfit.toFixed(2));
  cashTotal   = +(cashTotal.toFixed(2));
  upiTotal    = +(upiTotal.toFixed(2));
  cardTotal   = +(cardTotal.toFixed(2));

  // Guarantee payment breakdown strictly tallies with total revenue
  const diff = +(totalRev - (cashTotal + upiTotal + cardTotal)).toFixed(2);
  if (Math.abs(diff) > 0) {
    cashTotal = +(cashTotal + diff).toFixed(2);
  }

  const avg = _filtered.length ? totalRev / _filtered.length : 0;
  const marginPct = totalRev > 0 ? +((totalProfit / totalRev) * 100).toFixed(1) : 0;

  let html =
    `<span class="rpt-stat-chip rpt-stat-chip--calc">
      <span class="rpt-calc-head"><span class="rpt-calc-label">Sales</span>${_infoBtn('Total Sales', 'Total number of bills matching your current filters.', 'Count of filtered sales bills')}</span>
      <strong>${_filtered.length} sale${_filtered.length !== 1 ? 's' : ''}</strong>
    </span>` +
    (canSeeCost ? `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-cost">
      <span class="rpt-calc-head"><span class="rpt-calc-label">Purchase Cost</span>${_infoBtn('Purchase Cost (COGS)', 'Total purchase cost of the items sold in these bills.', 'Σ(Item Purchase Price × Qty Sold)')}</span>
      <strong>${_fmt(totalCost)}</strong>
    </span>` : '') +
    `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-total">
      <span class="rpt-calc-head"><span class="rpt-calc-label">Sold Price</span>${_infoBtn('Sold Price (Revenue)', 'Total final amount billed to customers after discounts.', 'Σ(Bill Total)')}</span>
      <strong>${_fmt(totalRev)}</strong>
    </span>` +
    (canSeeCost ? `<span class="rpt-stat-chip rpt-stat-chip--calc ${totalProfit >= 0 ? 'rpt-stat-profit' : 'rpt-stat-loss'}">
      <span class="rpt-calc-head"><span class="rpt-calc-label">Profit</span>${_infoBtn('Gross Profit & Margin', 'Profit earned on sold items before shop operating expenses.', 'Sold Price − Purchase Cost  |  Margin % = (Profit ÷ Sold Price) × 100')}</span>
      <strong>${_fmt(totalProfit)} (${marginPct}%)</strong>
    </span>` : '') +
    `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-avg">
      <span class="rpt-calc-head"><span class="rpt-calc-label">Avg Sale</span>${_infoBtn('Average Sale', 'Average billed value per sale.', 'Total Sold Price ÷ Number of Sales')}</span>
      <strong>${_fmt(avg)}</strong>
    </span>`;

  if (cashTotal > 0) html += `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-cash"><span class="rpt-calc-head"><span class="rpt-calc-label">Cash</span>${_infoBtn('Cash Collected', 'Total collected in cash across filtered bills, including split bills.', 'Σ(Cash Portion per Bill)')}</span><strong>${_fmt(cashTotal)}</strong></span>`;
  if (upiTotal  > 0) html += `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-upi"><span class="rpt-calc-head"><span class="rpt-calc-label">UPI</span>${_infoBtn('UPI Collected', 'Total collected via UPI across filtered bills, including split bills.', 'Σ(UPI Portion per Bill)')}</span><strong>${_fmt(upiTotal)}</strong></span>`;
  if (cardTotal > 0) html += `<span class="rpt-stat-chip rpt-stat-chip--calc rpt-stat-card"><span class="rpt-calc-head"><span class="rpt-calc-label">Card</span>${_infoBtn('Card Collected', 'Total collected via Card across filtered bills, including split bills.', 'Σ(Card Portion per Bill)')}</span><strong>${_fmt(cardTotal)}</strong></span>`;

  statsEl.style.display = 'flex';
  statsEl.innerHTML = html;
}

function _applyPreset(preset) {
  const now   = new Date();
  const toISO = d => d.toISOString().slice(0, 10);
  let from, to;
  if (preset === 'today') {
    from = to = toISO(now);
  } else if (preset === 'yesterday') {
    const y = new Date(now); y.setDate(now.getDate() - 1);
    from = to = toISO(y);
  } else if (preset === 'week') {
    const start = new Date(now); start.setDate(now.getDate() - now.getDay());
    from = toISO(start); to = toISO(now);
  } else if (preset === 'month') {
    from = toISO(new Date(now.getFullYear(), now.getMonth(), 1)); to = toISO(now);
  } else if (preset === 'last30') {
    const start = new Date(now); start.setDate(now.getDate() - 30);
    from = toISO(start); to = toISO(now);
  }
  _fromDate = from; _toDate = to; _fromTime = null; _toTime = null;
  const fromEl = document.getElementById('rpt-from');
  const toEl   = document.getElementById('rpt-to');
  if (fromEl) fromEl.value = from;
  if (toEl)   toEl.value   = to;
  // Collapse custom date section when a preset is used
  const customBody = document.getElementById('rpt-custom-date-body');
  const customToggle = document.getElementById('rpt-custom-date-toggle');
  if (customBody?.classList.contains('rpt-custom-date-body--open')) {
    customBody.classList.remove('rpt-custom-date-body--open');
    if (customToggle) customToggle.setAttribute('aria-expanded', 'false');
  }
  document.querySelectorAll('.rpt-preset-pill').forEach(b => {
    b.classList.toggle('rpt-preset-pill--active', b.dataset.preset === preset);
  });
  _loadSales(true);
  _updateFilterBadge();
}

function _renderActiveChips() {
  const chipsEl = document.getElementById('rpt-active-chips');
  if (!chipsEl) return;

  // Only show chips when panel is CLOSED
  if (_filterPanelOpen) { chipsEl.innerHTML = ''; return; }

  const chips = [];
  if (_fromDate || _toDate) {
    const activePreset = document.querySelector('.rpt-preset-pill--active');
    const presetMap = { today: 'Today', yesterday: 'Yesterday', week: 'This week', month: 'This month', last30: 'Last 30 days' };
    const label = activePreset ? (presetMap[activePreset.dataset.preset] || 'Date') : (_fromDate === _toDate ? _fromDate : (_fromDate + ' – ' + _toDate));
    chips.push({ label, key: 'date', cls: 'rpt-chip--date' });
  }
  if (_payFilter !== 'all') {
    chips.push({ label: { cash: 'Cash', upi: 'UPI', card: 'Card', split: 'Split' }[_payFilter] || _payFilter, key: 'pay', cls: 'rpt-chip--pay' });
  }
  if (_batchFilter !== 'all') {
    const bObj = (_batchesCache || []).find(b => b.id === _batchFilter);
    chips.push({ label: 'Batch: ' + (bObj?.label || _batchFilter), key: 'batch', cls: 'rpt-chip--batch' });
  }
  if (_amtMin != null || _amtMax != null) {
    const min = _amtMin != null ? '₹' + _amtMin : '';
    const max = _amtMax != null ? '₹' + _amtMax : '';
    chips.push({ label: 'Sold: ' + ((min && max) ? min + '–' + max : min ? '≥' + min : '≤' + max), key: 'amt', cls: 'rpt-chip--amt' });
  }
  if (can(_rbac, 'cost_price.view')) {
    if (_costMin != null || _costMax != null) {
      const min = _costMin != null ? '₹' + _costMin : '';
      const max = _costMax != null ? '₹' + _costMax : '';
      chips.push({ label: 'Cost: ' + ((min && max) ? min + '–' + max : min ? '≥' + min : '≤' + max), key: 'cost', cls: 'rpt-chip--amt' });
    }
    if (_profitMin != null || _profitMax != null) {
      const min = _profitMin != null ? '₹' + _profitMin : '';
      const max = _profitMax != null ? '₹' + _profitMax : '';
      chips.push({ label: 'Profit: ' + ((min && max) ? min + '–' + max : min ? '≥' + min : '≤' + max), key: 'profit', cls: 'rpt-chip--profit' });
    }
    if (_profitStatus !== 'all') {
      chips.push({ label: _profitStatus === 'profit' ? 'Profitable' : 'Loss', key: 'profitStatus', cls: 'rpt-chip--profit' });
    }
  }
  if (_sortOrder !== 'newest') {
    const sortMap = {
      oldest: 'Oldest first',
      amount_desc: 'Sold ↓', amount_asc: 'Sold ↑',
      cost_desc: 'Cost ↓', cost_asc: 'Cost ↑',
      profit_desc: 'Profit ↓', profit_asc: 'Profit ↑',
      items_desc: 'Items ↓', items_asc: 'Items ↑'
    };
    chips.push({ label: sortMap[_sortOrder] || _sortOrder, key: 'sort', cls: 'rpt-chip--sort' });
  }

  if (!chips.length) { chipsEl.innerHTML = ''; return; }

  chipsEl.innerHTML = chips.map(c =>
    `<button class="rpt-active-chip ${escapeHtml(c.cls)}" data-chip-key="${escapeHtml(c.key)}"
             aria-label="Active filter: ${escapeHtml(c.label)}. Tap to edit."
             title="Tap to open filters">${escapeHtml(c.label)}</button>`
  ).join('');

  // Tapping any chip opens the filter panel
  chipsEl.querySelectorAll('.rpt-active-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      const panel  = document.getElementById('rpt-filter-panel');
      const toggle = document.getElementById('rpt-filter-toggle');
      if (!_filterPanelOpen) {
        _filterPanelOpen = true;
        if (panel)  { panel.classList.add('rpt-filter-panel--open'); panel.setAttribute('aria-hidden', 'false'); }
        if (toggle) { toggle.setAttribute('aria-expanded', 'true'); toggle.classList.add('rpt-filter-toggle-btn--open'); }
        _renderActiveChips();
      }
    });
  });
}

function _updateFilterBadge() {
  let count = 0;
  if (_fromDate || _toDate)                 count++;
  if (_payFilter !== 'all')                 count++;
  if (_batchFilter !== 'all')               count++;
  if (_amtMin != null || _amtMax != null)   count++;
  if (can(_rbac, 'cost_price.view')) {
    if (_costMin != null || _costMax != null)     count++;
    if (_profitMin != null || _profitMax != null) count++;
    if (_profitStatus !== 'all')                  count++;
  }
  if (_sortOrder !== 'newest')              count++;
  const badge = document.getElementById('rpt-filter-badge');
  if (badge) {
    badge.textContent = count;
    badge.style.display = count > 0 ? 'inline-flex' : 'none';
  }
  const exportBtn = document.getElementById('rpt-export-filtered-btn');
  if (exportBtn) exportBtn.style.display = (count > 0 && can(_rbac, 'exports.run')) ? '' : 'none';
  _renderActiveChips();
}

// ── SheetJS helpers ───────────────────────────────────────────────────────────

function _loadSheetJSLocal() {
  if (_rptXLSX) return Promise.resolve(_rptXLSX);
  if (window.XLSX) { _rptXLSX = window.XLSX; return Promise.resolve(_rptXLSX); }
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js';
    s.onload = () => { _rptXLSX = window.XLSX; resolve(_rptXLSX); };
    s.onerror = () => reject(new Error('SheetJS load failed'));
    document.head.appendChild(s);
  });
}

async function _exportFiltered(btn) {
  if (!can(_rbac, 'exports.run')) {
    toast.error('Export permission required.');
    return;
  }
  if (!_filtered.length) {
    toast.warn('No data to export — adjust filters first.');
    return;
  }
  const canSeeCost = can(_rbac, 'cost_price.view');
  const canSeePii  = can(_rbac, 'exports.include_pii');
  if (btn) btn.disabled = true;
  try {
    const XLSX = await _loadSheetJSLocal();
    const header = ['Sale ID', 'Date', 'Customer'];
    if (canSeePii) header.push('Phone');
    header.push('Items', 'Qty', 'Subtotal', 'Discount', 'Total');
    if (canSeeCost) header.push('Purchase Cost (COGS)', 'Gross Profit', 'Margin %');
    header.push('Payment Mode', 'Cash', 'UPI', 'Card');

    const rows = [header];
    _filtered.forEach(docSnap => {
      const s        = docSnap.data();
      const items    = s.items || [];
      const dateStr  = s.timestamp ? s.timestamp.toDate().toLocaleDateString(LOCALE) : '';
      const itemsText = items.map(i => (i.name || i.item_id || '') + '×' + (i.quantity || i.qty || 1)).join('; ');
      const totalQty = items.reduce((sum, i) => sum + (i.quantity || i.qty || 0), 0);
      const b = _getSalePaymentBreakdown(s);
      const row = [
        s.saleId || s.sale_id || docSnap.id,
        dateStr,
        s.customer_name  || '',
      ];
      if (canSeePii) row.push(s.customer_phone || '');
      row.push(itemsText, totalQty, s.subtotal || 0, s.discount || 0, s.total || 0);
      if (canSeeCost) {
        const costVal = _getSaleCost(s);
        const profVal = _getSaleProfit(s);
        const marginVal = s.profit_margin_pct != null
          ? s.profit_margin_pct
          : (s.total > 0 ? +((profVal / s.total) * 100).toFixed(1) : 0);
        row.push(costVal, profVal, `${marginVal}%`);
      }
      row.push(s.payment_mode || 'cash', b.cash, b.upi, b.card);
      rows.push(row);
    });
    const ws = XLSX.utils.aoa_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Sales');
    const dateSuffix = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `vikretha_filtered_sales_${dateSuffix}.xlsx`);
    toast.success(`Exported ${_filtered.length} sale${_filtered.length !== 1 ? 's' : ''}`);
  } catch (err) {
    toast.error('Export failed: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

// ── Search & render ───────────────────────────────────────────────────────────

function _renderRows() {
  const tbody   = document.getElementById('rpt-tbody');
  const emptyEl = document.getElementById('rpt-empty');
  if (!tbody) return;

  if (_filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyEl) emptyEl.style.display = 'block';
    _renderStats();
    return;
  }

  if (emptyEl) emptyEl.style.display = 'none';

  _renderStats();
  const canSeeCost = can(_rbac, 'cost_price.view');

  tbody.innerHTML = _filtered.map(docSnap => {
    const data = docSnap.data();
    let datePart = '—', timePart = '';
    if (data.timestamp?.toDate) {
      const d = new Date(data.timestamp.toDate());
      datePart = d.toLocaleDateString(LOCALE, { dateStyle: 'short' });
      timePart = d.toLocaleTimeString(LOCALE, { timeStyle: 'short' });
    }
    const customer = data.customer_name ? escapeHtml(data.customer_name) : '<span class="rpt-dim">—</span>';
    const amount   = _fmt(data.total);
    const badge    = data.editedAt ? ' <span class="rpt-amended-badge" title="Amended">✏</span>' : '';

    let costProfitCells = '';
    if (canSeeCost) {
      const costVal = _getSaleCost(data);
      const profVal = _getSaleProfit(data);
      const profColor = profVal >= 0 ? 'var(--success)' : 'var(--danger)';
      costProfitCells = `
        <td class="rpt-cell-right rpt-dim">${escapeHtml(_fmt(costVal))}</td>
        <td class="rpt-amount-cell">${escapeHtml(amount)}${badge}</td>
        <td class="rpt-cell-right" style="font-weight:600;color:${profColor};">${escapeHtml(_fmt(profVal))}</td>`;
    } else {
      costProfitCells = `<td class="rpt-amount-cell">${escapeHtml(amount)}${badge}</td>`;
    }

    return `<tr data-doc-id="${escapeHtml(docSnap.id)}" tabindex="0" role="button" aria-label="View sale ${escapeHtml(data.saleId || docSnap.id)}">
      <td><span class="rpt-date-primary">${escapeHtml(datePart)}</span><span class="rpt-date-time">${escapeHtml(timePart)}</span></td>
      <td class="rpt-sale-id">${escapeHtml(data.saleId || docSnap.id)}</td>
      <td>${customer}</td>
      ${costProfitCells}
    </tr>`;
  }).join('');
}

// ── Detail panel ──────────────────────────────────────────────────────────────

async function _openDetail(docId) {
  const docSnap = _allDocs.find(d => d.id === docId);
  if (!docSnap) return;

  const overlay = document.getElementById('rpt-detail-overlay');
  if (overlay) {
    // Teleport to body so position:fixed isn't trapped by overflow-y:auto on iOS Safari
    if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
    overlay.classList.remove('rpt-panel-open');
    overlay.style.display = 'flex';
    // Trigger slide-in on next paint (double-rAF ensures transition fires)
    requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('rpt-panel-open')));
  }

  _renderDetailPanel(docSnap.data(), docSnap.id);

  // Esc key to close
  if (_escKeyHandler) document.removeEventListener('keydown', _escKeyHandler);
  _escKeyHandler = (e) => { if (e.key === 'Escape') _closeDetail(); };
  document.addEventListener('keydown', _escKeyHandler);

  // Inject edit zone (async, fire-and-forget — role check inside)
  _injectEditZone(docSnap.data(), docSnap.id);
}

function _closeDetail() {
  const overlay = document.getElementById('rpt-detail-overlay');
  if (overlay) {
    overlay.classList.remove('rpt-panel-open');
    // Hide after slide-out completes (250ms); fallback timeout in case transitionend misfires
    const hide = () => { overlay.style.display = 'none'; };
    overlay.addEventListener('transitionend', hide, { once: true });
    setTimeout(hide, 350); // safety fallback
  }
  if (_escKeyHandler) {
    document.removeEventListener('keydown', _escKeyHandler);
    _escKeyHandler = null;
  }
}

// ── Customer section ──────────────────────────────────────────────────────────

async function _loadAllCustomers(container) {
  const resultEl = container.querySelector('#rpt-cust-result');
  if (!resultEl) return;

  if (_custListLoaded) {
    const q = container.querySelector('#rpt-cust-phone')?.value.trim() || '';
    _renderCustomerList(_filterCustomers(q), resultEl, container);
    return;
  }

  resultEl.innerHTML = '<div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading customers...</div>';

  try {
    _allCustomers   = await listCustomers();
    _custListLoaded = true;
    _renderCustomerSummary(container);
    const q = container.querySelector('#rpt-cust-phone')?.value.trim() || '';
    _renderCustomerList(_filterCustomers(q), resultEl, container);
    // TODO(remove-future-release): Temporary legacy backfill — remove once migrated
    ensureAllCustomersBackfilled(_allCustomers).then(updated => {
      if (!updated) return;
      _renderCustomerSummary(container);
      const curQ = container.querySelector('#rpt-cust-phone')?.value.trim() || '';
      _renderCustomerList(_filterCustomers(curQ), resultEl, container);
    });
  } catch (err) {
    console.error('Failed to load customers', err);
    resultEl.innerHTML = '<p class="rpt-cust-empty rpt-cust-error">Failed to load customers. Please try again.</p>';
  }
}

function _renderCustomerSummary(container) {
  const sumEl = container.querySelector('#rpt-cust-summary');
  if (!sumEl) return;
  const totalCust = _allCustomers.length;
  const totalBilled = _allCustomers.reduce((s, c) => s + Number(c.totalBilled || 0), 0);
  const totalSales = _allCustomers.reduce((s, c) => s + Number(c.salesCount || 0), 0);
  const repeatCust = _allCustomers.filter(c => Number(c.salesCount || 0) >= 2).length;
  const avgSpend = totalCust > 0 ? totalBilled / totalCust : 0;

  sumEl.innerHTML = `
    <div class="rpt-stat-pill"><div class="rpt-calc-head"><span class="rpt-stat-label">Customers</span>${_infoBtn('Total Customers', 'Total number of customer profiles in the directory.', 'Count of customer records')}</div><strong>${totalCust}</strong></div>
    <div class="rpt-stat-pill"><div class="rpt-calc-head"><span class="rpt-stat-label">Total Sales</span>${_infoBtn('Total Customer Sales', 'Total number of bills linked to customers.', 'Σ(Customer Sales Count)')}</div><strong>${totalSales}</strong></div>
    <div class="rpt-stat-pill"><div class="rpt-calc-head"><span class="rpt-stat-label">Total Billed</span>${_infoBtn('Total Billed', 'Total amount billed across all customer profiles.', 'Σ(Customer Total Billed)')}</div><strong>${escapeHtml(_fmt(totalBilled))}</strong></div>
    <div class="rpt-stat-pill"><div class="rpt-calc-head"><span class="rpt-stat-label">Repeat</span>${_infoBtn('Repeat Customers', 'Customers who have made 2 or more purchases.', 'Count of customers with Sales ≥ 2')}</div><strong>${repeatCust}</strong></div>
    <div class="rpt-stat-pill"><div class="rpt-calc-head"><span class="rpt-stat-label">Avg / Customer</span>${_infoBtn('Average Spend per Customer', 'Average lifetime billed amount per customer.', 'Total Billed ÷ Total Customers')}</div><strong>${escapeHtml(_fmt(avgSpend))}</strong></div>
  `;
}

function _filterCustomers(q) {
  let list = _allCustomers;
  if (q) {
    const lower  = q.toLowerCase();
    const digits = q.replace(/\D/g, '');
    list = _allCustomers.filter(c => {
      const nameMatch  = (c.name  || '').toLowerCase().includes(lower);
      const emailMatch = (c.email || '').toLowerCase().includes(lower);
      const gstinMatch = (c.gstin || '').toLowerCase().includes(lower);
      const phoneMatch = digits && normalizePhoneDigits(c.phone || c.id).includes(digits);
      return nameMatch || emailMatch || gstinMatch || phoneMatch;
    });
  }

  return list.slice().sort((a, b) => {
    if (_custSort === 'sales_desc') return (b.salesCount || 0) - (a.salesCount || 0);
    if (_custSort === 'recent') {
      const ta = a.lastSaleAt?.seconds ?? 0;
      const tb = b.lastSaleAt?.seconds ?? 0;
      return tb - ta;
    }
    if (_custSort === 'name_asc') return (a.name || a.phone || '').localeCompare(b.name || b.phone || '');
    // default: billed_desc
    return (b.totalBilled || 0) - (a.totalBilled || 0);
  });
}

function _renderCustomerList(customers, resultEl, container) {
  if (customers.length === 0) {
    resultEl.innerHTML = '<p class="rpt-cust-empty">No customers found.</p>';
    return;
  }

  resultEl.innerHTML = `
    <div class="rpt-cust-table-wrap">
      <table class="reports-table rpt-cust-table">
        <thead>
          <tr>
            <th>Customer</th>
            <th>Phone</th>
            <th class="rpt-cell-center">Sales</th>
            <th class="rpt-col-amount">Total Billed</th>
            <th class="rpt-col-amount">Avg Bill</th>
            <th>Last Sale</th>
          </tr>
        </thead>
        <tbody>
          ${customers.map(c => {
            const lastStr = c.lastSaleAt?.toDate
              ? new Date(c.lastSaleAt.toDate()).toLocaleDateString(LOCALE, { dateStyle: 'short' })
              : '—';
            const count = Number(c.salesCount || 0);
            const billed = Number(c.totalBilled || 0);
            const avg = count > 0 ? billed / count : 0;
            return `<tr class="rpt-cust-row" data-cust-id="${escapeHtml(c.id)}"
                        role="button" tabindex="0" aria-label="View ${escapeHtml(c.name || c.phone || c.id)}">
              <td class="rpt-cust-cell-name">${escapeHtml(c.name || '—')}</td>
              <td class="rpt-dim">${escapeHtml(c.phone || '—')}</td>
              <td class="rpt-cell-center"><strong>${escapeHtml(String(count))}</strong></td>
              <td class="rpt-amount-cell">${escapeHtml(_fmt(billed))}</td>
              <td class="rpt-amount-cell rpt-dim">${escapeHtml(_fmt(avg))}</td>
              <td class="rpt-dim">${escapeHtml(lastStr)}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  if (!resultEl.dataset.bound) {
    resultEl.dataset.bound = '1';
    resultEl.addEventListener('click', e => {
      const row = e.target.closest('[data-cust-id]');
      if (!row) return;
      const cust = _allCustomers.find(x => x.id === row.dataset.custId);
      if (cust) _openCustomerSlideOver(cust);
    });
    resultEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        const row = e.target.closest('[data-cust-id]');
        if (!row) return;
        e.preventDefault();
        const cust = _allCustomers.find(x => x.id === row.dataset.custId);
        if (cust) _openCustomerSlideOver(cust);
      }
    });
  }
}

async function _openCustomerSlideOver(cust) {
  const overlay = document.getElementById('rpt-detail-overlay');
  const panel = document.getElementById('rpt-detail-panel');
  if (!overlay || !panel) return;

  if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
  overlay.classList.remove('rpt-panel-open');
  overlay.style.display = 'flex';
  requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('rpt-panel-open')));

  if (_escKeyHandler) document.removeEventListener('keydown', _escKeyHandler);
  _escKeyHandler = (e) => { if (e.key === 'Escape') _closeDetail(); };
  document.addEventListener('keydown', _escKeyHandler);

  const lastStr = cust.lastSaleAt?.toDate
    ? new Date(cust.lastSaleAt.toDate()).toLocaleDateString(LOCALE, { dateStyle: 'short' })
    : '—';
  const count = Number(cust.salesCount || 0);
  const billed = Number(cust.totalBilled || 0);
  const avg = count > 0 ? billed / count : 0;

  panel.innerHTML = `
    <div class="rpt-panel-header">
      <div class="rpt-panel-title-wrap">
        <div class="rpt-panel-sale-id">${escapeHtml(cust.name || 'Customer')}</div>
        <div class="rpt-panel-date">${escapeHtml(cust.phone || 'No phone')}</div>
      </div>
      <button class="rpt-close-x" id="rpt-close-x" aria-label="Close">&#x2715;</button>
    </div>

    <div class="rpt-cust-stats" style="margin-bottom:14px;">
      <div class="rpt-cust-stat"><div class="rpt-calc-head"><span class="rpt-cust-stat-label">Sales</span>${_infoBtn('Customer Sales', 'Total bills recorded for this customer.', 'Count of customer bills')}</div><strong id="rpt-so-sales">${escapeHtml(String(count))}</strong></div>
      <div class="rpt-cust-stat"><div class="rpt-calc-head"><span class="rpt-cust-stat-label">Total Billed</span>${_infoBtn('Customer Total Billed', 'Total amount billed to this customer.', 'Σ(Customer Bill Totals)')}</div><strong id="rpt-so-billed">${escapeHtml(_fmt(billed))}</strong></div>
      <div class="rpt-cust-stat"><div class="rpt-calc-head"><span class="rpt-cust-stat-label">Avg Bill</span>${_infoBtn('Average Bill', 'Average bill value for this customer.', 'Total Billed ÷ Sales Count')}</div><strong id="rpt-so-avg">${escapeHtml(_fmt(avg))}</strong></div>
      <div class="rpt-cust-stat"><span class="rpt-cust-stat-label">Last Sale</span><strong>${escapeHtml(lastStr)}</strong></div>
    </div>

    ${(cust.email || cust.gstin || cust.note) ? `
      <div class="rpt-cust-meta-box">
        ${cust.email ? `<div><span class="rpt-dim">Email:</span> ${escapeHtml(cust.email)}</div>` : ''}
        ${cust.gstin ? `<div><span class="rpt-dim">GSTIN:</span> ${escapeHtml(cust.gstin)}</div>` : ''}
        ${cust.note ? `<div><span class="rpt-dim">Note:</span> ${escapeHtml(cust.note)}</div>` : ''}
      </div>
    ` : ''}

    <div class="rpt-detail-actions" style="margin:12px 0 16px;">
      <button type="button" id="rpt-cust-edit-route-btn" class="btn btn-primary btn-sm" style="width:100%;">
        Edit Customer Info &#x2192;
      </button>
    </div>

    <div class="rpt-cust-bills-header">Recent Bills (Read-Only)</div>
    <div id="rpt-so-bills-list" class="rpt-cust-bills-list">
      <div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading bills...</div>
    </div>
  `;

  panel.querySelector('#rpt-close-x')?.addEventListener('click', _closeDetail);
  panel.querySelector('#rpt-cust-edit-route-btn')?.addEventListener('click', () => {
    _closeDetail();
    window.location.hash = `#/customers/${encodeURIComponent(cust.id)}`;
  });

  const billsEl = panel.querySelector('#rpt-so-bills-list');
  try {
    const bills = await getCustomerBills(cust);
    _custBills = bills;
    if (!billsEl) return;

    // Fallback stats & lazy persist if legacy customer doc didn't have counters yet
    if (!count && bills.length > 0) {
      const sum = bills.reduce((s, d) => s + Number(d.data().total || 0), 0);
      const sEl = panel.querySelector('#rpt-so-sales');
      const bEl = panel.querySelector('#rpt-so-billed');
      const aEl = panel.querySelector('#rpt-so-avg');
      if (sEl) sEl.textContent = String(bills.length);
      if (bEl) bEl.textContent = _fmt(sum);
      if (aEl) aEl.textContent = _fmt(sum / bills.length);
      syncCustomerStatsFromBills(cust, bills).then(synced => {
        if (!synced) return;
        const container = document.getElementById('app-content');
        if (container) {
          _renderCustomerSummary(container);
          const q = container.querySelector('#rpt-cust-phone')?.value.trim() || '';
          const resultEl = container.querySelector('#rpt-cust-result');
          if (resultEl) _renderCustomerList(_filterCustomers(q), resultEl, container);
        }
      }).catch(err => console.warn('[Reports] Lazy stats sync failed:', err));
    }

    if (bills.length === 0) {
      billsEl.innerHTML = '<p class="rpt-cust-empty">No bills found.</p>';
      return;
    }

    billsEl.innerHTML = bills.map(d => {
      const data = d.data();
      const dateStr = data.timestamp?.toDate
        ? new Date(data.timestamp.toDate()).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
        : '—';
      return `<div class="rpt-cust-bill-row" data-doc-id="${escapeHtml(d.id)}"
                   role="button" tabindex="0" aria-label="Bill ${escapeHtml(data.saleId || d.id)}">
        <span class="rpt-cust-bill-date">${escapeHtml(dateStr)}</span>
        <span class="rpt-cust-bill-id">${escapeHtml(data.saleId || d.id)}</span>
        <span class="rpt-cust-bill-total">${escapeHtml(_fmt(data.total))}</span>
      </div>`;
    }).join('');

    billsEl.addEventListener('click', e => {
      const row = e.target.closest('[data-doc-id]');
      if (row) _openCustBillDetail(row.dataset.docId);
    });
    billsEl.addEventListener('keydown', e => {
      if (e.key === 'Enter' || e.key === ' ') {
        const row = e.target.closest('[data-doc-id]');
        if (row) {
          e.preventDefault();
          _openCustBillDetail(row.dataset.docId);
        }
      }
    });
  } catch (err) {
    console.error('Customer bills load failed', err);
    if (billsEl) billsEl.innerHTML = '<p class="rpt-cust-empty rpt-cust-error">Error loading bills.</p>';
  }
}

function _openCustBillDetail(docId) {
  const docSnap = _custBills.find(d => d.id === docId);
  if (!docSnap) return;

  const overlay = document.getElementById('rpt-detail-overlay');
  if (overlay) {
    if (overlay.parentElement !== document.body) document.body.appendChild(overlay);
    overlay.classList.remove('rpt-panel-open');
    overlay.style.display = 'flex';
    requestAnimationFrame(() => requestAnimationFrame(() => overlay.classList.add('rpt-panel-open')));
  }

  _renderDetailPanel(docSnap.data(), docSnap.id);

  if (_escKeyHandler) document.removeEventListener('keydown', _escKeyHandler);
  _escKeyHandler = (e) => { if (e.key === 'Escape') _closeDetail(); };
  document.addEventListener('keydown', _escKeyHandler);

  _injectEditZone(docSnap.data(), docSnap.id);
}
// ── Detail panel renderer ─────────────────────────────────────────────────────

function _renderDetailPanel(data, docId) {
  const panel = document.getElementById('rpt-detail-panel');
  if (!panel) return;

  const dateStr = data.timestamp?.toDate
    ? new Date(data.timestamp.toDate()).toLocaleString(LOCALE, { dateStyle: 'medium', timeStyle: 'short' })
    : '—';

  const canSeeCost = can(_rbac, 'cost_price.view');
  const hasCostInfo = canSeeCost && ((data.items || []).some(item => item.purchase_price != null || item.line_profit != null) || data.cogs != null);

  const itemRows = (data.items || []).map(item => {
    const qty = Number(item.qty || item.quantity || 0);
    const price = Number(item.price || 0);
    const lineTotal = item.line_total != null ? Number(item.line_total) : (qty * price);
    const unitCost = item.purchase_price != null ? Number(item.purchase_price) : null;
    const lineCost = item.line_cost != null ? Number(item.line_cost) : (unitCost != null ? unitCost * qty : null);
    const lineProfit = item.line_profit != null ? Number(item.line_profit) : (lineCost != null ? lineTotal - lineCost : null);

    const costCell = hasCostInfo
      ? `<td class="rpt-cell-right rpt-dim">${unitCost != null ? escapeHtml(_fmt(unitCost)) : '—'}</td>`
      : '';
    const profitCell = hasCostInfo
      ? `<td class="rpt-cell-right" style="color:${(lineProfit || 0) >= 0 ? 'var(--success)' : 'var(--danger)'};">${lineProfit != null ? escapeHtml(_fmt(lineProfit)) : '—'}</td>`
      : '';

    return `<tr>
      <td>${escapeHtml(item.name || '')}</td>
      <td class="rpt-cell-center">${escapeHtml(item.size_label || '—')}</td>
      <td class="rpt-cell-center">${escapeHtml(String(qty))}</td>
      <td class="rpt-cell-right">${escapeHtml(_fmt(price))}</td>
      ${costCell}
      ${profitCell}
      <td class="rpt-cell-right rpt-cell-bold">${escapeHtml(_fmt(lineTotal))}</td>
    </tr>`;
  }).join('');

  const amendedNotice = data.editedAt ? (() => {
    const editedDate = data.editedAt?.toDate
      ? new Date(data.editedAt.toDate()).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
      : '—';
    return `<div class="rpt-amendment-notice">
      <span class="rpt-amend-icon">&#x270E;</span>
      Amended by <strong>${escapeHtml(data.editedBy || '—')}</strong> on ${escapeHtml(editedDate)}
      &nbsp;&#xB7;&nbsp; Original total: <strong>${escapeHtml(_fmt(data.originalTotal))}</strong>
    </div>`;
  })() : '';

  const canCustHistory = can(_rbac, 'customers.view');
  const customerSection = (data.customer_name || data.customer_phone) ? (() => {
    const canLink = Boolean((data.customer_id || data.customer_phone) && canCustHistory);
    const link = canLink
      ? ` href="${data.customer_id ? `#/customers/${encodeURIComponent(data.customer_id)}` : '#/customers'}" id="rpt-detail-cust-link"`
      : '';
    const tag  = canLink ? 'a' : 'div';
    return `<${tag} class="rpt-customer-row${canLink ? ' rpt-customer-row--link' : ''}"${link}>
      <span class="rpt-customer-icon">&#x1F464;</span>
      <span class="rpt-customer-name">${data.customer_name ? escapeHtml(data.customer_name) : ''}</span>
      ${data.customer_phone ? `<span class="rpt-customer-phone">${escapeHtml(data.customer_phone)}</span>` : ''}
      ${canLink ? `<span class="rpt-customer-hist-hint">&#x2192; profile</span>` : ''}
    </${tag}>`;
  })() : '';

  const discountRow = (data.discount && data.discount > 0)
    ? `<tr class="rpt-discount-row"><td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right rpt-dim">Discount</td><td class="rpt-cell-right">${escapeHtml(_fmt(data.discount))}</td></tr>`
    : '';

  const cogsSummaryRows = (hasCostInfo && data.cogs != null)
    ? `<tr style="border-top:1px dashed var(--border);">
        <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right rpt-dim" style="font-size:0.8rem;">Total COGS ${_infoBtn('Total Purchase Cost (COGS)', 'Total purchase cost of all items sold in this bill.', 'Σ(Item Purchase Price × Qty)')}</td>
        <td class="rpt-cell-right rpt-dim" style="font-size:0.8rem;">${escapeHtml(_fmt(data.cogs))}</td>
      </tr>
      <tr>
        <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right" style="font-size:0.85rem;font-weight:600;color:var(--success);">Gross Profit ${_infoBtn('Gross Profit', 'Profit earned on this bill after discounts.', 'Bill Total − Total COGS')}</td>
        <td class="rpt-cell-right" style="font-size:0.85rem;font-weight:700;color:var(--success);">${escapeHtml(_fmt(data.gross_profit))} ${data.profit_margin_pct != null ? `(${data.profit_margin_pct}%)` : ''}</td>
      </tr>`
    : '';

  panel.innerHTML = `
    <div class="rpt-panel-header">
      <div class="rpt-panel-title-wrap">
        <div class="rpt-panel-sale-id">${escapeHtml(data.saleId || docId)}</div>
        <div class="rpt-panel-date">${escapeHtml(dateStr)}</div>
      </div>
      <button class="rpt-close-x" id="rpt-close-x" aria-label="Close">&#x2715;</button>
    </div>

    ${amendedNotice}
    ${customerSection}

    <div class="rpt-items-table-wrap">
      <table class="rpt-items-table">
        <thead>
          <tr>
            <th>Item</th>
            <th class="rpt-cell-center">Size</th>
            <th class="rpt-cell-center">Qty</th>
            <th class="rpt-cell-right">Rate</th>
            ${hasCostInfo ? `<th class="rpt-cell-right">Cost ${_infoBtn('Unit Purchase Cost', 'Purchase price per unit at the time of sale.', 'Item Purchase Price')}</th><th class="rpt-cell-right">Profit ${_infoBtn('Line Profit', 'Profit earned on this line item.', '(Sold Price × Qty) − (Purchase Price × Qty)')}</th>` : ''}
            <th class="rpt-cell-right">Total</th>
          </tr>
        </thead>
        <tbody>${itemRows}</tbody>
        <tfoot>
          <tr class="rpt-subtotal-row">
            <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right rpt-dim">Subtotal</td>
            <td class="rpt-cell-right">${escapeHtml(_fmt(data.subtotal))}</td>
          </tr>
          ${discountRow}
          <tr class="rpt-total-row">
            <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right">Total</td>
            <td class="rpt-cell-right">${escapeHtml(_fmt(data.total))}</td>
          </tr>
          ${cogsSummaryRows}
        </tfoot>
      </table>
    </div>

    <div class="rpt-detail-actions">
      <button id="rpt-detail-close" class="btn btn-ghost">&#x2190; Back</button>
      <button id="rpt-view-receipt" class="btn btn-primary">&#x1F9FE; View / Resend Receipt</button>
    </div>

    <div id="rpt-edit-zone" class="rpt-edit-zone-wrap"></div>`;

  panel.querySelector('#rpt-close-x').addEventListener('click', _closeDetail);
  panel.querySelector('#rpt-detail-close').addEventListener('click', _closeDetail);
  panel.querySelector('#rpt-view-receipt').addEventListener('click', () => {
    _closeDetail();
    window.location.hash = '#/receipt/' + encodeURIComponent(docId);
  });
  const custLink = panel.querySelector('#rpt-detail-cust-link');
  if (custLink) {
    custLink.addEventListener('click', async e => {
      e.preventDefault();
      _closeDetail();
      const targetId = data.customer_id || await resolveCustomerIdByPhone(data.customer_phone);
      window.location.hash = targetId ? `#/customers/${encodeURIComponent(targetId)}` : '#/customers';
    });
  }
}

// ── Inventory fetch + picker ─────────────────────────────────────────────────

async function _fetchInventory() {
  if (_invCache) return _invCache;
  try {
    const snap = await getDocs(collection(db, 'shops', SHOP_ID, 'inventory'));
    _invCache = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name));
    return _invCache;
  } catch (e) {
    console.warn('reports: inventory fetch failed', e);
    return [];
  }
}

function _renderPickerList(listEl, items, zone, wrap) {
  if (items.length === 0) {
    listEl.innerHTML = `<div class="rpt-picker-empty">No items found.</div>`;
    return;
  }
  listEl.innerHTML = items.map(item => {
    const priceStr = (item.hasSizes && item.sizes) ? 'Multiple sizes' : _fmt(item.price);
    return `<button type="button" class="rpt-picker-item" data-item-id="${escapeHtml(item.id)}">`
      + `<span class="rpt-picker-name">${escapeHtml(item.name)}</span>`
      + `<span class="rpt-picker-price">${escapeHtml(priceStr)}</span>`
      + `</button>`;
  }).join('');
  listEl.querySelectorAll('.rpt-picker-item').forEach(btn => {
    btn.addEventListener('click', () => {
      const item = items.find(i => i.id === btn.dataset.itemId);
      if (!item) return;
      if (item.hasSizes && item.sizes && Object.keys(item.sizes).length > 0) {
        _renderSizePicker(listEl, item, zone, wrap, items);
      } else {
        _addEditRow({ name: item.name, price: item.price, qty: 1, unit: item.unit || '',
                     item_id: item.id, adhoc: false });
        _recalcEditTotals();
        wrap.innerHTML = '';
      }
    });
  });
}

function _renderSizePicker(listEl, item, zone, wrap, allItems) {
  listEl.innerHTML =
    `<div class="rpt-picker-size-header">`
    + `<button type="button" class="rpt-picker-back" aria-label="Back to items">&#x2190; Back</button>`
    + `<span class="rpt-picker-size-title">${escapeHtml(item.name)}</span>`
    + `</div>`
    + Object.entries(item.sizes).map(([sizeKey, sd]) =>
        `<button type="button" class="rpt-picker-item rpt-picker-size-row" data-size-key="${escapeHtml(sizeKey)}">`
        + `<span class="rpt-picker-name">${escapeHtml(sd.label || sizeKey)}</span>`
        + `<span class="rpt-picker-price">${escapeHtml(_fmt(sd.price ?? item.price))}</span>`
        + `</button>`
      ).join('');
  listEl.querySelector('.rpt-picker-back')?.addEventListener('click', () =>
    _renderPickerList(listEl, allItems, zone, wrap));
  listEl.querySelectorAll('.rpt-picker-size-row').forEach(btn => {
    btn.addEventListener('click', () => {
      const sd = item.sizes[btn.dataset.sizeKey];
      _addEditRow({ name: item.name, price: sd.price ?? item.price, qty: 1,
                   unit: item.unit || '', item_id: item.id,
                   size_key: btn.dataset.sizeKey, size_label: sd.label || btn.dataset.sizeKey,
                   adhoc: false });
      _recalcEditTotals();
      wrap.innerHTML = '';
    });
  });
}

function _openInvPicker(zone) {
  const wrap = zone.querySelector('#rpt-picker-wrap');
  if (!wrap) return;
  if (wrap.querySelector('.rpt-picker-inner')) { wrap.innerHTML = ''; return; }
  wrap.innerHTML =
    `<div class="rpt-picker-inner">`
    + `<input type="search" id="rpt-picker-q" class="" placeholder="Search inventory..." autocomplete="off" aria-label="Search inventory">`
    + `<div id="rpt-picker-list" class="rpt-picker-list"><div class="rpt-picker-loading">Loading...</div></div>`
    + `</div>`;
  const searchEl = wrap.querySelector('#rpt-picker-q');
  const listEl   = wrap.querySelector('#rpt-picker-list');
  searchEl.focus();
  _fetchInventory().then(items => {
    _renderPickerList(listEl, items, zone, wrap);
    searchEl.addEventListener('input', e => {
      const q = e.target.value.trim().toLowerCase();
      _renderPickerList(listEl, q ? items.filter(i => i.name.toLowerCase().includes(q)) : items, zone, wrap);
    });
  });
}

// ── Edit bill form ────────────────────────────────────────────────────────────

function _addEditRow(item) {
  const tbody = document.getElementById('rpt-edit-tbody');
  if (!tbody) return;
  const tr = document.createElement('tr');
  tr.dataset.unit      = item.unit      || '';
  tr.dataset.sizeLabel = item.size_label || '';
  tr.dataset.sizeKey   = item.size_key   || '';
  tr.dataset.itemId    = item.item_id    || '';
  tr.dataset.adhoc     = item.adhoc      ? 'true' : 'false';
  tr.innerHTML = `
    <td><input type="text"   class="rpt-edit-input rpt-edit-name-input  rpt-edit-name"
               value="${escapeHtml(item.name  || '')}"></td>
    <td><input type="number" class="rpt-edit-input rpt-edit-qty-input   rpt-edit-qty"
               value="${escapeHtml(String(item.qty   ?? 1))}"  min="1"   step="1"></td>
    <td><input type="number" class="rpt-edit-input rpt-edit-price-input rpt-edit-price"
               value="${escapeHtml(String(item.price ?? 0))}" min="0"   step="0.01"></td>
    <td><button class="rpt-rm-row btn-icon" title="Remove" aria-label="Remove row">&#xD7;</button></td>`;
  tbody.appendChild(tr);
}

function _populateEditRows(items) {
  const tbody = document.getElementById('rpt-edit-tbody');
  if (tbody) tbody.innerHTML = '';
  (items || []).forEach(item => _addEditRow(item));
}

function _recalcEditTotals() {
  const rows = document.querySelectorAll('#rpt-edit-tbody tr');
  let subtotal = 0;
  rows.forEach(tr => {
    const qty   = parseFloat(tr.querySelector('.rpt-edit-qty')?.value)  || 0;
    const price = parseFloat(tr.querySelector('.rpt-edit-price')?.value) || 0;
    subtotal += qty * price;
  });
  const discInput = document.getElementById('rpt-edit-disc');
  let discount = parseFloat(discInput?.value) || 0;
  if (discount > subtotal) discount = subtotal;
  const newTotal = subtotal - discount;

  const totalsEl = document.getElementById('rpt-edit-totals');
  if (totalsEl) {
    totalsEl.innerHTML = `<span>Subtotal <strong>${escapeHtml(_fmt(subtotal))}</strong></span>`
      + (discount > 0 ? `<span>Discount <strong class="rpt-discount-val">&#x2212;${escapeHtml(_fmt(discount))}</strong></span>` : '')
      + `<span class="rpt-total-val">Total <strong>${escapeHtml(_fmt(newTotal))}</strong></span>`;
  }
}

async function _saveEdit(originalData, docId, zone) {
  const saveBtn = zone.querySelector('#rpt-save-edit');
  const errorEl = zone.querySelector('#rpt-edit-error');
  if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; }
  if (errorEl) errorEl.style.display = 'none';

  try {
    const rows    = Array.from(document.querySelectorAll('#rpt-edit-tbody tr'));
    const newItems = [];
    for (const tr of rows) {
      const name  = (tr.querySelector('.rpt-edit-name')?.value  ?? '').trim();
      const qty   = parseInt(tr.querySelector('.rpt-edit-qty')?.value,   10);
      const price = parseFloat(tr.querySelector('.rpt-edit-price')?.value);
      if (!name) continue;
      if (qty < 1 || price < 0 || isNaN(qty) || isNaN(price)) {
        throw new Error('Invalid qty or price — must be >= 1 and >= 0 respectively.');
      }
      newItems.push({
        name, qty, price,
        unit:       tr.dataset.unit      || '',
        size_label: tr.dataset.sizeLabel || '',
        size_key:   tr.dataset.sizeKey   || '',
        item_id:    tr.dataset.itemId    || '',
        adhoc:      tr.dataset.adhoc === 'true',
      });
    }
    if (newItems.length === 0) throw new Error('At least one item is required.');

    const newSubtotal = newItems.reduce((s, i) => s + i.qty * i.price, 0);
    const discInput   = document.getElementById('rpt-edit-disc');
    let   newDiscount = parseFloat(discInput?.value) || 0;
    if (newDiscount > newSubtotal) newDiscount = newSubtotal;
    const newTotal    = newSubtotal - newDiscount;
    const originalTotal = originalData.originalTotal ?? originalData.total;
    let newSplit = originalData.payment_split || null;
    if (String(originalData.payment_mode).toLowerCase() === 'split' && newSplit) {
      const b = _getSalePaymentBreakdown({ ...originalData, total: newTotal });
      newSplit = { cash: b.cash, upi: b.upi, card: b.card };
    }

    const saleRef = doc(db, 'shops', SHOP_ID, 'sales', docId);
    await updateDoc(saleRef, {
      items:         newItems,
      subtotal:      newSubtotal,
      discount:      newDiscount,
      total:         newTotal,
      editedAt:      serverTimestamp(),
      editedBy:      auth.currentUser?.email ?? '',
      originalTotal: originalTotal,
      amendedTotal:  newTotal,
      ...(newSplit ? { payment_split: newSplit } : {}),
    });

    if (newTotal !== (originalData.total || 0) && (originalData.customer_id || originalData.customer_phone)) {
      adjustCustomerBilledTotal({
        customerId: originalData.customer_id || null,
        phone: originalData.customer_phone || null,
        delta: newTotal - (originalData.total || 0)
      }).catch(err => console.warn('[Reports] Customer billed total adjust failed', err));
    }

    const idx = _allDocs.findIndex(d => d.id === docId);
    if (idx !== -1) {
      const updatedData = {
        ...originalData,
        items:         newItems,
        subtotal:      newSubtotal,
        discount:      newDiscount,
        total:         newTotal,
        editedBy:      auth.currentUser?.email ?? '',
        originalTotal: originalTotal,
        amendedTotal:  newTotal,
        editedAt:      { toDate: () => new Date() },
        ...(newSplit ? { payment_split: newSplit } : {}),
      };
      _allDocs[idx] = { id: docId, data: () => updatedData };
      _applyAllFilters();
      _renderRows();
      _renderDetailPanel(updatedData, docId);
      _injectEditZone(updatedData, docId);
    }
  } catch (err) {
    console.error('reports: save edit failed', err);
    if (errorEl) {
      errorEl.textContent = err.message || 'Save failed. Please try again.';
      errorEl.style.display = 'block';
    }
    if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save changes'; }
  }
}

async function _injectEditZone(data, docId) {
  const zone = document.getElementById('rpt-edit-zone');
  if (!zone) return;

  try {
    const rbac = _rbac || await getCurrentRBAC();
    if (!can(rbac, 'sales.amend')) return;
  } catch (err) {
    console.warn('reports: role check failed', err);
    return;
  }

  zone.innerHTML = `
    <div class="rpt-edit-section">
      <button id="rpt-edit-btn" class="btn rpt-edit-toggle-btn" aria-expanded="false">
        &#x270E; Edit Bill
      </button>
      <div id="rpt-edit-form" class="rpt-edit-form" style="display:none;">
        <p class="rpt-edit-warning">
          &#x26A0;&#xFE0F; Changes are permanent and logged. Edit only to correct errors.
        </p>
        <table class="rpt-edit-items-table" id="rpt-edit-items">
          <thead><tr>
            <th>Item</th><th>Qty</th><th>Price (${escapeHtml(CURRENCY)})</th><th></th>
          </tr></thead>
          <tbody id="rpt-edit-tbody"></tbody>
        </table>
        <div class="rpt-add-row-actions">
          <button type="button" id="rpt-add-inv" class="btn btn-ghost btn-sm">+ From inventory</button>
          <button type="button" id="rpt-add-custom" class="btn btn-ghost btn-sm">+ Custom item</button>
        </div>
        <div id="rpt-picker-wrap" class="rpt-picker-wrap"></div>
        <div class="rpt-edit-discount-row">
          <label for="rpt-edit-disc" class="rpt-edit-label">Discount (${escapeHtml(CURRENCY)})</label>
          <input type="number" id="rpt-edit-disc" min="0" step="0.01"
                 class="rpt-edit-input rpt-disc-input"
                 value="${escapeHtml(String(data.discount ?? 0))}">
        </div>
        <div class="rpt-edit-totals-bar" id="rpt-edit-totals"></div>
        <div class="rpt-edit-footer">
          <button type="button" id="rpt-save-edit" class="btn btn-primary">Save changes</button>
          <button type="button" id="rpt-cancel-edit" class="btn btn-ghost">Cancel</button>
        </div>
        <div id="rpt-edit-error" class="rpt-edit-error" style="display:none;"></div>
      </div>
    </div>`;

  _populateEditRows(data.items || []);
  _recalcEditTotals();

  zone.querySelector('#rpt-edit-btn').addEventListener('click', () => {
    const form = zone.querySelector('#rpt-edit-form');
    const btn  = zone.querySelector('#rpt-edit-btn');
    const open = form.style.display === 'none';
    form.style.display = open ? 'block' : 'none';
    btn.setAttribute('aria-expanded', String(open));
    btn.classList.toggle('rpt-edit-toggle-btn--open', open);
    if (open) {
      setTimeout(() => form.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 50);
    }
  });

  zone.querySelector('#rpt-add-inv').addEventListener('click', () => _openInvPicker(zone));
  zone.querySelector('#rpt-add-custom').addEventListener('click', () => {
    _addEditRow({ name: '', price: 0, qty: 1, unit: '', adhoc: true });
    _recalcEditTotals();
    const wrap = zone.querySelector('#rpt-picker-wrap');
    if (wrap) wrap.innerHTML = '';
  });

  zone.addEventListener('input', e => {
    if (e.target.matches('#rpt-edit-tbody input, #rpt-edit-disc')) _recalcEditTotals();
  });

  zone.querySelector('#rpt-edit-tbody').addEventListener('click', e => {
    if (e.target.closest('.rpt-rm-row')) {
      e.target.closest('tr').remove();
      _recalcEditTotals();
    }
  });

  zone.querySelector('#rpt-cancel-edit').addEventListener('click', () => {
    zone.querySelector('#rpt-edit-form').style.display = 'none';
  });

  zone.querySelector('#rpt-save-edit').addEventListener('click', () =>
    _saveEdit(data, docId, zone));
}

// ── Public render entry point ─────────────────────────────────────────────────

export async function render(container, routeParam = null) {
  // Reset module state on each render
  // Remove any detached overlay from a previous session
  const _oldOverlay = document.getElementById('rpt-detail-overlay');
  if (_oldOverlay) _oldOverlay.remove();
  _rbac            = await getCurrentRBAC();
  const canSales   = can(_rbac, 'reports.view');
  const canCust    = can(_rbac, 'customers.view');
  const canBatches = can(_rbac, 'batches.manage');
  const canSeeCost = can(_rbac, 'cost_price.view');

  _allDocs         = [];
  _filtered        = [];
  _lastDoc         = null;
  _loading         = false;
  _fromDate        = null;
  _toDate          = null;
  _fromTime        = null;
  _toTime          = null;
  _payFilter       = 'all';
  _sortOrder       = 'newest';
  _amtMin          = null;
  _amtMax          = null;
  _costMin         = null;
  _costMax         = null;
  _profitMin       = null;
  _profitMax       = null;
  _profitStatus    = 'all';
  _batchFilter     = 'all';
  _batchesCache    = null;
  _filterPanelOpen = false;
  _allBatches           = [];
  _filteredBatches      = [];
  _batchesLoaded        = false;
  _batchFilterPanelOpen = false;
  _batchStatusFilter    = 'all';
  _batchFromDate        = null;
  _batchToDate          = null;
  _batchSortOrder       = 'newest';
  _batchCostMin         = null;
  _batchCostMax         = null;
  _batchSoldMin         = null;
  _batchSoldMax         = null;
  _batchProfitMin       = null;
  _batchProfitMax       = null;
  _batchProfitStatus    = 'all';
  _activeTab       = 'sales';
  _allCustomers    = [];
  _custListLoaded  = false;
  _custPhone       = null;
  _custBills       = [];
  _custLastDoc     = null;
  _custLoading     = false;
  if (_searchTimer)     { clearTimeout(_searchTimer);     _searchTimer     = null; }
  if (_custSearchTimer) { clearTimeout(_custSearchTimer); _custSearchTimer = null; }
  if (_batchSearchTimer){ clearTimeout(_batchSearchTimer);_batchSearchTimer = null; }
  if (_escKeyHandler)   { document.removeEventListener('keydown', _escKeyHandler); _escKeyHandler = null; }

  container.innerHTML = `
    <div class="reports-screen">
      <div id="rpt-info-popover" class="rpt-info-popover" role="tooltip"></div>
      <!-- Tab bar -->
      <div class="rpt-tabs" role="tablist" aria-label="Reports sections">
        ${canSales ? `<button class="rpt-tab rpt-tab--active" id="rpt-tab-sales"
                role="tab" aria-selected="true" data-tab="sales">Sales</button>` : ''}
        ${canCust ? `<button class="rpt-tab" id="rpt-tab-customers"
                role="tab" aria-selected="false" data-tab="customers">Customers</button>` : ''}
        ${canBatches ? `<button class="rpt-tab" id="rpt-tab-batches"
                role="tab" aria-selected="false" data-tab="batches">Batches</button>` : ''}
      </div>

      <!-- Filter toolbar: search + toggle -->
      <div class="reports-filter-bar rpt-toolbar">
        <input type="search" id="rpt-search" class="rpt-search-input"
               placeholder="Search by Sale ID, name or phone..." aria-label="Search sales">
        <button id="rpt-filter-toggle" class="btn btn-ghost btn-sm rpt-filter-toggle-btn"
                aria-expanded="false" aria-controls="rpt-filter-panel">
          <svg class="rpt-filter-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="11" y1="18" x2="13" y2="18"/></svg>
          <span class="rpt-filter-btn-label">Filters</span>
          <span id="rpt-filter-badge" class="rpt-filter-badge" style="display:none">0</span>
        </button>
        <button id="rpt-export-filtered-btn" class="btn btn-ghost btn-sm" style="display:none" title="Export filtered results to Excel">
          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
          Export
        </button>
      </div>

      <!-- Active filter chips (shown when panel is closed and filters are active) -->
      <div id="rpt-active-chips" class="rpt-active-chips" aria-live="polite"></div>

      <!-- Collapsible filter panel (CSS-animated — no display toggle) -->
      <div id="rpt-filter-panel" class="rpt-filter-panel" aria-hidden="true" role="region" aria-label="Sales filters">
        <div class="rpt-filter-panel-inner">

          <!-- Row 1: Payment method pills — instant, most used -->
          <div class="rpt-filter-row">
            <span class="rpt-filter-label">Payment</span>
            <div class="rpt-pay-pills">
              <button class="rpt-pay-pill rpt-pay-pill--active" data-pay="all">All</button>
              <button class="rpt-pay-pill" data-pay="cash">Cash</button>
              <button class="rpt-pay-pill" data-pay="upi">UPI</button>
              <button class="rpt-pay-pill" data-pay="card">Card</button>
              <button class="rpt-pay-pill" data-pay="split">Split</button>
            </div>
          </div>

          <!-- Row 2: Quick date presets -->
          <div class="rpt-filter-row">
            <span class="rpt-filter-label">Quick date</span>
            <div class="rpt-preset-pills">
              <button class="rpt-preset-pill" data-preset="today">Today</button>
              <button class="rpt-preset-pill" data-preset="yesterday">Yesterday</button>
              <button class="rpt-preset-pill" data-preset="week">This week</button>
              <button class="rpt-preset-pill" data-preset="month">This month</button>
              <button class="rpt-preset-pill" data-preset="last30">Last 30 days</button>
            </div>
          </div>

          <!-- Row 3: Batch + Profit status (when allowed) -->
          <div class="rpt-filter-row rpt-filter-row--controls">
            ${canBatches ? `
            <div class="rpt-filter-group rpt-sort-group">
              <span class="rpt-filter-label">Batch</span>
              <select id="rpt-batch-filter" class="rpt-sort-select" aria-label="Filter by batch">
                <option value="all">All Batches</option>
              </select>
            </div>` : ''}
            ${canSeeCost ? `
            <div class="rpt-filter-group">
              <span class="rpt-filter-label">Profit Status</span>
              <div class="rpt-pay-pills">
                <button class="rpt-pay-pill rpt-profit-pill rpt-pay-pill--active" data-profit-status="all">All</button>
                <button class="rpt-pay-pill rpt-profit-pill" data-profit-status="profit">Profitable</button>
                <button class="rpt-pay-pill rpt-profit-pill" data-profit-status="loss">Loss</button>
              </div>
            </div>` : ''}
          </div>

          <!-- Row 4: Sort + Price/Cost/Profit ranges + Clear -->
          <div class="rpt-filter-row rpt-filter-row--controls">
            <div class="rpt-filter-group rpt-sort-group">
              <span class="rpt-filter-label">Sort by</span>
              <select id="rpt-sort" class="rpt-sort-select" aria-label="Sort order">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="amount_desc">Sold Price &#x2193;</option>
                <option value="amount_asc">Sold Price &#x2191;</option>
                ${canSeeCost ? `
                <option value="cost_desc">Purchase Cost &#x2193;</option>
                <option value="cost_asc">Purchase Cost &#x2191;</option>
                <option value="profit_desc">Profit &#x2193;</option>
                <option value="profit_asc">Profit &#x2191;</option>` : ''}
                <option value="items_desc">Items &#x2193;</option>
                <option value="items_asc">Items &#x2191;</option>
              </select>
            </div>
            <div class="rpt-filter-group rpt-amt-group">
              <span class="rpt-filter-label">${canSeeCost ? 'Sold Price' : 'Amount'} &#x20b9;</span>
              <div class="rpt-amt-range">
                <input type="number" id="rpt-amt-min" class="rpt-amt-input" placeholder="Min" min="0" aria-label="Minimum sold price">
                <span class="rpt-date-sep">&#x2013;</span>
                <input type="number" id="rpt-amt-max" class="rpt-amt-input" placeholder="Max" min="0" aria-label="Maximum sold price">
              </div>
            </div>
            ${canSeeCost ? `
            <div class="rpt-filter-group rpt-amt-group">
              <span class="rpt-filter-label">Purchase Cost &#x20b9;</span>
              <div class="rpt-amt-range">
                <input type="number" id="rpt-cost-min" class="rpt-amt-input" placeholder="Min" min="0" aria-label="Minimum purchase cost">
                <span class="rpt-date-sep">&#x2013;</span>
                <input type="number" id="rpt-cost-max" class="rpt-amt-input" placeholder="Max" min="0" aria-label="Maximum purchase cost">
              </div>
            </div>
            <div class="rpt-filter-group rpt-amt-group">
              <span class="rpt-filter-label">Profit &#x20b9;</span>
              <div class="rpt-amt-range">
                <input type="number" id="rpt-profit-min" class="rpt-amt-input" placeholder="Min" aria-label="Minimum profit">
                <span class="rpt-date-sep">&#x2013;</span>
                <input type="number" id="rpt-profit-max" class="rpt-amt-input" placeholder="Max" aria-label="Maximum profit">
              </div>
            </div>` : ''}
            <button id="rpt-clear-btn" class="btn btn-sm btn-ghost rpt-clear-btn">&#x2715; Clear</button>
          </div>

          <!-- Row 4: Custom date range (collapsed by default) -->
          <div class="rpt-custom-date-wrap">
            <button id="rpt-custom-date-toggle" class="rpt-custom-date-trigger" aria-expanded="false" aria-controls="rpt-custom-date-body">
              <svg class="rpt-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
              Custom date range
            </button>
            <div id="rpt-custom-date-body" class="rpt-custom-date-body">
              <div class="rpt-filter-row rpt-filter-row--custom-date">
                <div class="rpt-filter-group">
                  <span class="rpt-filter-label">From</span>
                  <div class="rpt-datetime-pair">
                    <input type="date" id="rpt-from" class="rpt-date-input" aria-label="From date">
                    <input type="time" id="rpt-from-time" class="rpt-time-input" aria-label="From time">
                  </div>
                </div>
                <span class="rpt-date-sep">&#x2192;</span>
                <div class="rpt-filter-group">
                  <span class="rpt-filter-label">To</span>
                  <div class="rpt-datetime-pair">
                    <input type="date" id="rpt-to" class="rpt-date-input" aria-label="To date">
                    <input type="time" id="rpt-to-time" class="rpt-time-input" aria-label="To time">
                  </div>
                </div>
                <div class="rpt-filter-btns">
                  <button id="rpt-filter-btn" class="btn btn-primary btn-sm">Apply dates</button>
                </div>
              </div>
            </div>
          </div>

        </div>
      </div>

      <!-- Stats summary (Sales tab only) -->
      <div id="rpt-stats-bar" class="rpt-stats-bar" style="display:none;"></div>

      <!-- Sales list table -->
      <div class="reports-list-wrap">
        <table class="reports-table" id="rpt-table">
          <thead>
            <tr>
              <th>Date &amp; Time</th><th>Sale ID</th><th>Customer</th>
              ${canSeeCost
                ? `<th class="rpt-col-amount">Purchase Cost ${_infoBtn('Purchase Cost', 'Total purchase price of items sold in this bill.', 'Σ(Item Purchase Price × Qty)')}</th>
                   <th class="rpt-col-amount">Sold Price ${_infoBtn('Sold Price', 'Final bill total charged to the customer after discounts.', 'Subtotal − Discount')}</th>
                   <th class="rpt-col-amount">Profit ${_infoBtn('Gross Profit', 'Profit earned on this bill.', 'Sold Price − Purchase Cost')}</th>`
                : `<th class="rpt-col-amount">Amount</th>`}
            </tr>
          </thead>
          <tbody id="rpt-tbody"></tbody>
        </table>
        <div id="rpt-empty"   class="rpt-empty"   style="display:none">No sales found.</div>
        <div id="rpt-loading" class="rpt-loading" style="display:none">
          <div class="rpt-spinner"></div> Loading...
        </div>
      </div>
      <div id="rpt-pagination" class="rpt-pagination" style="display:none">
        <button id="rpt-load-more" class="btn btn-ghost">Load more</button>
      </div>

      <!-- Customers pane (read-only) -->
      <div id="rpt-customers-pane" class="rpt-customers-pane" style="display:none">
        <div id="rpt-cust-summary" class="rpt-stats-bar" style="margin-bottom:12px;"></div>
        <div class="rpt-cust-search-wrap" style="display:flex;gap:8px;flex-wrap:wrap;align-items:center;">
          <input type="search" id="rpt-cust-phone" class="rpt-cust-phone-input" style="flex:1;min-width:200px;"
                 placeholder="Search by name, phone, email, or GSTIN..." autocomplete="off"
                 aria-label="Search customers in reports">
          <select id="rpt-cust-sort" class="rpt-sort-select" aria-label="Sort customer report">
            <option value="billed_desc">Highest Billed</option>
            <option value="sales_desc">Most Sales</option>
            <option value="recent">Most Recent</option>
            <option value="name_asc">Name A–Z</option>
          </select>
        </div>
        <div id="rpt-cust-result"></div>
      </div>

      <!-- Batches pane -->
      <div id="rpt-batches-pane" style="display:none">
        <div class="reports-filter-bar rpt-toolbar" style="margin-bottom:10px;">
          <input type="search" id="rpt-batch-search" class="rpt-search-input"
                 placeholder="Search by batch name, ID or item..." aria-label="Search batches">
          <button id="rpt-batch-filter-toggle" class="btn btn-ghost btn-sm rpt-filter-toggle-btn"
                  aria-expanded="false" aria-controls="rpt-batch-filter-panel">
            <svg class="rpt-filter-icon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="4" y1="6" x2="20" y2="6"/><line x1="8" y1="12" x2="16" y2="12"/><line x1="11" y1="18" x2="13" y2="18"/></svg>
            <span class="rpt-filter-btn-label">Filters</span>
            <span id="rpt-batch-filter-badge" class="rpt-filter-badge" style="display:none">0</span>
          </button>
          ${can(_rbac, 'inventory.view') ? `<button type="button" id="rpt-manage-batches-btn" class="btn btn-primary btn-sm" onclick="window.location.hash='#/inventory/batches'">Manage in Inventory →</button>` : ''}
        </div>

        <div id="rpt-batch-active-chips" class="rpt-active-chips" aria-live="polite" style="margin-bottom:8px;"></div>

        <div id="rpt-batch-filter-panel" class="rpt-filter-panel" aria-hidden="true" role="region" aria-label="Batch filters" style="margin-bottom:12px;">
          <div class="rpt-filter-panel-inner">
            <div class="rpt-filter-row">
              <span class="rpt-filter-label">Status</span>
              <div class="rpt-pay-pills">
                <button type="button" class="rpt-pay-pill rpt-batch-status-pill rpt-pay-pill--active" data-batch-status="all">All</button>
                <button type="button" class="rpt-pay-pill rpt-batch-status-pill" data-batch-status="open">Open</button>
                <button type="button" class="rpt-pay-pill rpt-batch-status-pill" data-batch-status="sold_out">Sold Out</button>
              </div>
            </div>

            <div class="rpt-filter-row">
              <span class="rpt-filter-label">Quick date</span>
              <div class="rpt-preset-pills">
                <button type="button" class="rpt-preset-pill rpt-batch-preset-pill" data-batch-preset="today">Today</button>
                <button type="button" class="rpt-preset-pill rpt-batch-preset-pill" data-batch-preset="yesterday">Yesterday</button>
                <button type="button" class="rpt-preset-pill rpt-batch-preset-pill" data-batch-preset="week">This week</button>
                <button type="button" class="rpt-preset-pill rpt-batch-preset-pill" data-batch-preset="month">This month</button>
                <button type="button" class="rpt-preset-pill rpt-batch-preset-pill" data-batch-preset="last30">Last 30 days</button>
              </div>
            </div>

            ${canSeeCost ? `
            <div class="rpt-filter-row">
              <span class="rpt-filter-label">Profit Status</span>
              <div class="rpt-pay-pills">
                <button type="button" class="rpt-pay-pill rpt-batch-profit-pill rpt-pay-pill--active" data-batch-profit-status="all">All</button>
                <button type="button" class="rpt-pay-pill rpt-batch-profit-pill" data-batch-profit-status="profit">Profitable</button>
                <button type="button" class="rpt-pay-pill rpt-batch-profit-pill" data-batch-profit-status="loss">Loss</button>
              </div>
            </div>` : ''}

            <div class="rpt-filter-row rpt-filter-row--controls">
              <div class="rpt-filter-group rpt-sort-group">
                <span class="rpt-filter-label">Sort by</span>
                <select id="rpt-batch-sort" class="rpt-sort-select" aria-label="Sort batches">
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  ${canSeeCost ? `
                  <option value="sold_desc">Sold Price &#x2193;</option>
                  <option value="sold_asc">Sold Price &#x2191;</option>
                  <option value="cost_desc">Sold Cost &#x2193;</option>
                  <option value="cost_asc">Sold Cost &#x2191;</option>
                  <option value="profit_desc">Earned Profit &#x2193;</option>
                  <option value="profit_asc">Earned Profit &#x2191;</option>` : ''}
                </select>
              </div>
              ${canSeeCost ? `
              <div class="rpt-filter-group rpt-amt-group">
                <span class="rpt-filter-label">Sold Price &#x20b9;</span>
                <div class="rpt-amt-range">
                  <input type="number" id="rpt-batch-sold-min" class="rpt-amt-input" placeholder="Min" min="0" aria-label="Minimum batch sold price">
                  <span class="rpt-date-sep">&#x2013;</span>
                  <input type="number" id="rpt-batch-sold-max" class="rpt-amt-input" placeholder="Max" min="0" aria-label="Maximum batch sold price">
                </div>
              </div>
              <div class="rpt-filter-group rpt-amt-group">
                <span class="rpt-filter-label">Sold Cost &#x20b9;</span>
                <div class="rpt-amt-range">
                  <input type="number" id="rpt-batch-cost-min" class="rpt-amt-input" placeholder="Min" min="0" aria-label="Minimum batch sold cost">
                  <span class="rpt-date-sep">&#x2013;</span>
                  <input type="number" id="rpt-batch-cost-max" class="rpt-amt-input" placeholder="Max" min="0" aria-label="Maximum batch sold cost">
                </div>
              </div>
              <div class="rpt-filter-group rpt-amt-group">
                <span class="rpt-filter-label">Profit &#x20b9;</span>
                <div class="rpt-amt-range">
                  <input type="number" id="rpt-batch-profit-min" class="rpt-amt-input" placeholder="Min" aria-label="Minimum batch profit">
                  <span class="rpt-date-sep">&#x2013;</span>
                  <input type="number" id="rpt-batch-profit-max" class="rpt-amt-input" placeholder="Max" aria-label="Maximum batch profit">
                </div>
              </div>` : ''}
              <button type="button" id="rpt-batch-clear-btn" class="btn btn-sm btn-ghost rpt-clear-btn">&#x2715; Clear</button>
            </div>

            <div class="rpt-custom-date-wrap">
              <button type="button" id="rpt-batch-custom-date-toggle" class="rpt-custom-date-trigger" aria-expanded="false" aria-controls="rpt-batch-custom-date-body">
                <svg class="rpt-chevron" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 15 12 9 6"/></svg>
                Custom date range
              </button>
              <div id="rpt-batch-custom-date-body" class="rpt-custom-date-body">
                <div class="rpt-filter-row rpt-filter-row--custom-date">
                  <div class="rpt-filter-group">
                    <span class="rpt-filter-label">From</span>
                    <input type="date" id="rpt-batch-from" class="rpt-date-input" aria-label="Batch from date">
                  </div>
                  <span class="rpt-date-sep">&#x2192;</span>
                  <div class="rpt-filter-group">
                    <span class="rpt-filter-label">To</span>
                    <input type="date" id="rpt-batch-to" class="rpt-date-input" aria-label="Batch to date">
                  </div>
                  <div class="rpt-filter-btns">
                    <button type="button" id="rpt-batch-apply-date-btn" class="btn btn-primary btn-sm">Apply dates</button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div id="rpt-batch-summary" class="rpt-batches-summary-grid"></div>
        <div id="rpt-batch-list"></div>
      </div>

      <!-- Detail panel (hidden until row clicked) -->
      <div id="rpt-detail-overlay" class="rpt-detail-overlay" style="display:none"
           role="dialog" aria-modal="true">
        <div class="rpt-detail-panel" id="rpt-detail-panel"></div>
      </div>
    </div>`;

  // ── Event bindings ────────────────────────────────────────────────────────

  _bindInfoPopover(container);
  if (canBatches) _populateSalesBatchDropdown(container);

  // Filter toggle — CSS-animated via class
  container.querySelector('#rpt-filter-toggle').addEventListener('click', () => {
    _filterPanelOpen = !_filterPanelOpen;
    const panel = container.querySelector('#rpt-filter-panel');
    const btn   = container.querySelector('#rpt-filter-toggle');
    if (panel) {
      panel.classList.toggle('rpt-filter-panel--open', _filterPanelOpen);
      panel.setAttribute('aria-hidden', String(!_filterPanelOpen));
    }
    if (btn) {
      btn.setAttribute('aria-expanded', String(_filterPanelOpen));
      btn.classList.toggle('rpt-filter-toggle-btn--open', _filterPanelOpen);
    }
    _renderActiveChips();
  });

  // Custom date range toggle
  container.querySelector('#rpt-custom-date-toggle')?.addEventListener('click', () => {
    const body = container.querySelector('#rpt-custom-date-body');
    const btn  = container.querySelector('#rpt-custom-date-toggle');
    const open = body?.classList.toggle('rpt-custom-date-body--open');
    if (btn) btn.setAttribute('aria-expanded', String(!!open));
  });

  // Preset date pills
  container.querySelector('#rpt-filter-panel').addEventListener('click', e => {
    const preset = e.target.closest('.rpt-preset-pill');
    if (preset) _applyPreset(preset.dataset.preset);
  });

  // Payment pills
  container.querySelector('#rpt-filter-panel').addEventListener('click', e => {
    const pill = e.target.closest('.rpt-pay-pill');
    if (!pill) return;
    _payFilter = pill.dataset.pay;
    container.querySelectorAll('.rpt-pay-pill[data-pay]').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.pay === _payFilter));
    _applyAllFilters();
    _renderRows();
    _updateFilterBadge();
  });

  // Profit status pills (Sales)
  container.querySelector('#rpt-filter-panel').addEventListener('click', e => {
    const pill = e.target.closest('.rpt-profit-pill');
    if (!pill) return;
    _profitStatus = pill.dataset.profitStatus;
    container.querySelectorAll('.rpt-profit-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.profitStatus === _profitStatus));
    _applyAllFilters();
    _renderRows();
    _updateFilterBadge();
  });

  // Batch dropdown (Sales)
  container.querySelector('#rpt-batch-filter')?.addEventListener('change', e => {
    _batchFilter = e.target.value || 'all';
    if (_hasAdvancedFilters() && _allDocs.length <= 25) {
      _loadSales(true);
    } else {
      _applyAllFilters();
      _renderRows();
    }
    _updateFilterBadge();
  });

  // Apply date button
  container.querySelector('#rpt-filter-btn').addEventListener('click', () => {
    const rptFrom     = container.querySelector('#rpt-from');
    const rptTo       = container.querySelector('#rpt-to');
    const rptFromTime = container.querySelector('#rpt-from-time');
    const rptToTime   = container.querySelector('#rpt-to-time');
    _fromDate = rptFrom.value     || null;
    _toDate   = rptTo.value       || null;
    _fromTime = rptFromTime.value || null;
    _toTime   = rptToTime.value   || null;
    // Clear active preset highlights
    container.querySelectorAll('.rpt-preset-pill').forEach(b => b.classList.remove('rpt-preset-pill--active'));
    _loadSales(true);
    _updateFilterBadge();
  });

  // Clear all filters
  container.querySelector('#rpt-clear-btn').addEventListener('click', () => {
    const rptFrom     = container.querySelector('#rpt-from');
    const rptTo       = container.querySelector('#rpt-to');
    const rptFromTime = container.querySelector('#rpt-from-time');
    const rptToTime   = container.querySelector('#rpt-to-time');
    if (rptFrom)     rptFrom.value     = '';
    if (rptTo)       rptTo.value       = '';
    if (rptFromTime) rptFromTime.value = '';
    if (rptToTime)   rptToTime.value   = '';
    _fromDate = null; _toDate   = null;
    _fromTime = null; _toTime   = null;
    _payFilter    = 'all';
    _batchFilter  = 'all';
    _profitStatus = 'all';
    _sortOrder    = 'newest';
    _amtMin       = null;
    _amtMax       = null;
    _costMin      = null;
    _costMax      = null;
    _profitMin    = null;
    _profitMax    = null;
    const amtMin    = container.querySelector('#rpt-amt-min');
    const amtMax    = container.querySelector('#rpt-amt-max');
    const costMin   = container.querySelector('#rpt-cost-min');
    const costMax   = container.querySelector('#rpt-cost-max');
    const profitMin = container.querySelector('#rpt-profit-min');
    const profitMax = container.querySelector('#rpt-profit-max');
    const batchSel  = container.querySelector('#rpt-batch-filter');
    const sort      = container.querySelector('#rpt-sort');
    if (amtMin)    amtMin.value    = '';
    if (amtMax)    amtMax.value    = '';
    if (costMin)   costMin.value   = '';
    if (costMax)   costMax.value   = '';
    if (profitMin) profitMin.value = '';
    if (profitMax) profitMax.value = '';
    if (batchSel)  batchSel.value  = 'all';
    if (sort)      sort.value      = 'newest';
    container.querySelectorAll('.rpt-pay-pill[data-pay]').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.pay === 'all'));
    container.querySelectorAll('.rpt-profit-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.profitStatus === 'all'));
    container.querySelectorAll('.rpt-preset-pill').forEach(b =>
      b.classList.remove('rpt-preset-pill--active'));
    _loadSales(true);
    _updateFilterBadge();
  });

  // Sort dropdown
  container.querySelector('#rpt-sort')?.addEventListener('change', e => {
    _sortOrder = e.target.value;
    _applyAllFilters();
    _renderRows();
    _updateFilterBadge();
  });

  // Amount, Cost & Profit range inputs (debounced)
  let _amtTimer = null;
  const _bindRange = (id, setter) => {
    container.querySelector(id)?.addEventListener('input', e => {
      if (_amtTimer) clearTimeout(_amtTimer);
      _amtTimer = setTimeout(() => {
        const v = parseFloat(e.target.value);
        setter(isNaN(v) ? null : v);
        _applyAllFilters(); _renderRows(); _updateFilterBadge();
      }, 400);
    });
  };
  _bindRange('#rpt-amt-min', v => { _amtMin = v; });
  _bindRange('#rpt-amt-max', v => { _amtMax = v; });
  _bindRange('#rpt-cost-min', v => { _costMin = v; });
  _bindRange('#rpt-cost-max', v => { _costMax = v; });
  _bindRange('#rpt-profit-min', v => { _profitMin = v; });
  _bindRange('#rpt-profit-max', v => { _profitMax = v; });

  // Search input (debounced)
  container.querySelector('#rpt-search').addEventListener('input', () => {
    if (_searchTimer) clearTimeout(_searchTimer);
    _searchTimer = setTimeout(() => {
      _applyAllFilters();
      _renderRows();
    }, 300);
  });

  // Export filtered button
  container.querySelector('#rpt-export-filtered-btn')?.addEventListener('click', e => {
    _exportFiltered(e.currentTarget);
  });

  container.querySelector('#rpt-load-more')?.addEventListener('click', () => {
    _loadSales(false);
  });

  container.querySelector('#rpt-tbody').addEventListener('click', e => {
    const row = e.target.closest('tr[data-doc-id]');
    if (row) _openDetail(row.dataset.docId);
  });

  container.querySelector('#rpt-tbody').addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') {
      const row = e.target.closest('tr[data-doc-id]');
      if (row) { e.preventDefault(); _openDetail(row.dataset.docId); }
    }
  });

  container.querySelector('#rpt-detail-overlay').addEventListener('click', e => {
    if (e.target === e.currentTarget) _closeDetail();
  });

  // Tab bar clicks -> update hash; router re-renders with correct routeParam
  container.querySelectorAll('.rpt-tab').forEach(btn => {
    btn.addEventListener('click', () => {
      if (btn.dataset.tab === 'sales')          window.location.hash = '#/reports';
      else if (btn.dataset.tab === 'customers') window.location.hash = '#/reports/customers';
      else if (btn.dataset.tab === 'batches')   window.location.hash = '#/reports/batches';
    });
  });

  // Batch filter listeners
  container.querySelector('#rpt-batch-filter-toggle')?.addEventListener('click', () => {
    _batchFilterPanelOpen = !_batchFilterPanelOpen;
    const panel = container.querySelector('#rpt-batch-filter-panel');
    const btn   = container.querySelector('#rpt-batch-filter-toggle');
    if (panel) {
      panel.classList.toggle('rpt-filter-panel--open', _batchFilterPanelOpen);
      panel.setAttribute('aria-hidden', String(!_batchFilterPanelOpen));
    }
    if (btn) {
      btn.setAttribute('aria-expanded', String(_batchFilterPanelOpen));
      btn.classList.toggle('rpt-filter-toggle-btn--open', _batchFilterPanelOpen);
    }
    _renderBatchActiveChips(container);
  });

  container.querySelector('#rpt-batch-custom-date-toggle')?.addEventListener('click', () => {
    const body = container.querySelector('#rpt-batch-custom-date-body');
    const btn  = container.querySelector('#rpt-batch-custom-date-toggle');
    const open = body?.classList.toggle('rpt-custom-date-body--open');
    if (btn) btn.setAttribute('aria-expanded', String(!!open));
  });

  container.querySelector('#rpt-batch-filter-panel')?.addEventListener('click', e => {
    const statusPill = e.target.closest('.rpt-batch-status-pill');
    if (statusPill) {
      _batchStatusFilter = statusPill.dataset.batchStatus;
      container.querySelectorAll('.rpt-batch-status-pill').forEach(b =>
        b.classList.toggle('rpt-pay-pill--active', b.dataset.batchStatus === _batchStatusFilter));
      _applyBatchFilters(container);
      _renderBatches(container);
      _updateBatchFilterBadge(container);
      return;
    }
    const profitPill = e.target.closest('.rpt-batch-profit-pill');
    if (profitPill) {
      _batchProfitStatus = profitPill.dataset.batchProfitStatus;
      container.querySelectorAll('.rpt-batch-profit-pill').forEach(b =>
        b.classList.toggle('rpt-pay-pill--active', b.dataset.batchProfitStatus === _batchProfitStatus));
      _applyBatchFilters(container);
      _renderBatches(container);
      _updateBatchFilterBadge(container);
      return;
    }
    const presetPill = e.target.closest('.rpt-batch-preset-pill');
    if (presetPill) {
      const preset = presetPill.dataset.batchPreset;
      const now = new Date();
      const toISO = d => d.toISOString().slice(0, 10);
      if (preset === 'today') {
        _batchFromDate = _batchToDate = toISO(now);
      } else if (preset === 'yesterday') {
        const y = new Date(now); y.setDate(now.getDate() - 1);
        _batchFromDate = _batchToDate = toISO(y);
      } else if (preset === 'week') {
        const start = new Date(now); start.setDate(now.getDate() - now.getDay());
        _batchFromDate = toISO(start); _batchToDate = toISO(now);
      } else if (preset === 'month') {
        _batchFromDate = toISO(new Date(now.getFullYear(), now.getMonth(), 1));
        _batchToDate = toISO(now);
      } else if (preset === 'last30') {
        const start = new Date(now); start.setDate(now.getDate() - 30);
        _batchFromDate = toISO(start); _batchToDate = toISO(now);
      }
      const bFrom = container.querySelector('#rpt-batch-from');
      const bTo   = container.querySelector('#rpt-batch-to');
      if (bFrom) bFrom.value = _batchFromDate || '';
      if (bTo)   bTo.value   = _batchToDate   || '';
      const customBody   = container.querySelector('#rpt-batch-custom-date-body');
      const customToggle = container.querySelector('#rpt-batch-custom-date-toggle');
      if (customBody?.classList.contains('rpt-custom-date-body--open')) {
        customBody.classList.remove('rpt-custom-date-body--open');
        if (customToggle) customToggle.setAttribute('aria-expanded', 'false');
      }
      container.querySelectorAll('.rpt-batch-preset-pill').forEach(b =>
        b.classList.toggle('rpt-preset-pill--active', b.dataset.batchPreset === preset));
      _applyBatchFilters(container);
      _renderBatches(container);
      _updateBatchFilterBadge(container);
    }
  });

  container.querySelector('#rpt-batch-apply-date-btn')?.addEventListener('click', () => {
    _batchFromDate = container.querySelector('#rpt-batch-from')?.value || null;
    _batchToDate   = container.querySelector('#rpt-batch-to')?.value   || null;
    container.querySelectorAll('.rpt-batch-preset-pill').forEach(b => b.classList.remove('rpt-preset-pill--active'));
    _applyBatchFilters(container);
    _renderBatches(container);
    _updateBatchFilterBadge(container);
  });

  container.querySelector('#rpt-batch-sort')?.addEventListener('change', e => {
    _batchSortOrder = e.target.value;
    _applyBatchFilters(container);
    _renderBatches(container);
    _updateBatchFilterBadge(container);
  });

  const _bindBatchRange = (id, setter) => {
    container.querySelector(id)?.addEventListener('input', e => {
      if (_batchSearchTimer) clearTimeout(_batchSearchTimer);
      _batchSearchTimer = setTimeout(() => {
        const v = parseFloat(e.target.value);
        setter(isNaN(v) ? null : v);
        _applyBatchFilters(container);
        _renderBatches(container);
        _updateBatchFilterBadge(container);
      }, 350);
    });
  };
  _bindBatchRange('#rpt-batch-sold-min',   v => { _batchSoldMin = v; });
  _bindBatchRange('#rpt-batch-sold-max',   v => { _batchSoldMax = v; });
  _bindBatchRange('#rpt-batch-cost-min',   v => { _batchCostMin = v; });
  _bindBatchRange('#rpt-batch-cost-max',   v => { _batchCostMax = v; });
  _bindBatchRange('#rpt-batch-profit-min', v => { _batchProfitMin = v; });
  _bindBatchRange('#rpt-batch-profit-max', v => { _batchProfitMax = v; });

  container.querySelector('#rpt-batch-search')?.addEventListener('input', () => {
    if (_batchSearchTimer) clearTimeout(_batchSearchTimer);
    _batchSearchTimer = setTimeout(() => {
      _applyBatchFilters(container);
      _renderBatches(container);
    }, 300);
  });

  container.querySelector('#rpt-batch-clear-btn')?.addEventListener('click', () => {
    _batchStatusFilter = 'all';
    _batchFromDate = null; _batchToDate = null;
    _batchSortOrder = 'newest';
    _batchCostMin = null; _batchCostMax = null;
    _batchSoldMin = null; _batchSoldMax = null;
    _batchProfitMin = null; _batchProfitMax = null;
    _batchProfitStatus = 'all';
    ['#rpt-batch-from', '#rpt-batch-to', '#rpt-batch-sold-min', '#rpt-batch-sold-max',
     '#rpt-batch-cost-min', '#rpt-batch-cost-max', '#rpt-batch-profit-min', '#rpt-batch-profit-max'
    ].forEach(sel => {
      const el = container.querySelector(sel);
      if (el) el.value = '';
    });
    const sortEl = container.querySelector('#rpt-batch-sort');
    if (sortEl) sortEl.value = 'newest';
    container.querySelectorAll('.rpt-batch-status-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.batchStatus === 'all'));
    container.querySelectorAll('.rpt-batch-profit-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.batchProfitStatus === 'all'));
    container.querySelectorAll('.rpt-batch-preset-pill').forEach(b =>
      b.classList.remove('rpt-preset-pill--active'));
    _applyBatchFilters(container);
    _renderBatches(container);
    _updateBatchFilterBadge(container);
  });

  // Customer phone/name input — filter loaded customers client-side
  container.querySelector('#rpt-cust-phone')?.addEventListener('input', e => {
    if (!_custListLoaded) return; // still loading
    const q = e.target.value.trim();
    const resultEl = container.querySelector('#rpt-cust-result');
    if (resultEl) _renderCustomerList(_filterCustomers(q), resultEl, container);
  });

  container.querySelector('#rpt-cust-sort')?.addEventListener('change', e => {
    _custSort = e.target.value;
    if (!_custListLoaded) return;
    const q = container.querySelector('#rpt-cust-phone')?.value.trim() || '';
    const resultEl = container.querySelector('#rpt-cust-result');
    if (resultEl) _renderCustomerList(_filterCustomers(q), resultEl, container);
  });

  // ── Initial load ──────────────────────────────────────────────────────────

  if (routeParam === 'batches' && canBatches) {
    _switchTab('batches', container);
  } else if (routeParam === 'customers' && canCust) {
    _switchTab('customers', container);
    // load list — _switchTab calls _loadAllCustomers
  } else if (routeParam && routeParam.startsWith('customers/') && canCust) {
    const key = decodeURIComponent(routeParam.slice('customers/'.length));
    _switchTab('customers', container);
    const resultEl = container.querySelector('#rpt-cust-result');
    if (resultEl) resultEl.innerHTML = '<div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading...</div>';
    try {
      _allCustomers   = await listCustomers();
      _custListLoaded = true;
      _renderCustomerSummary(container);
      _renderCustomerList(_filterCustomers(''), resultEl, container);
      const match = _allCustomers.find(c =>
        c.id === key || c.phone === key || (normalizePhoneDigits(key) && normalizePhoneDigits(c.phone) === normalizePhoneDigits(key))
      );
      if (match) _openCustomerSlideOver(match);
    } catch (err) {
      console.error('Deep-link customer load failed', err);
      if (resultEl) resultEl.innerHTML = '<p class="rpt-cust-empty rpt-cust-error">Failed to load customer.</p>';
    }
  } else if (canSales) {
    await _loadSales(true);
  } else if (canCust) {
    _switchTab('customers', container);
  } else if (canBatches) {
    _switchTab('batches', container);
  }
}

// ── Purchase Batches Tab ──────────────────────────────────────────────────────

function _renderBatchActiveChips(container) {
  const chipsEl = container.querySelector('#rpt-batch-active-chips');
  if (!chipsEl) return;
  if (_batchFilterPanelOpen) { chipsEl.innerHTML = ''; return; }

  const chips = [];
  if (_batchStatusFilter !== 'all') {
    chips.push({ label: _batchStatusFilter === 'sold_out' ? 'Sold Out' : 'Open', cls: 'rpt-chip--status' });
  }
  if (_batchFromDate || _batchToDate) {
    const activePreset = container.querySelector('.rpt-batch-preset-pill.rpt-preset-pill--active');
    const presetMap = { today: 'Today', yesterday: 'Yesterday', week: 'This week', month: 'This month', last30: 'Last 30 days' };
    const label = activePreset
      ? (presetMap[activePreset.dataset.batchPreset] || 'Date')
      : (_batchFromDate === _batchToDate ? _batchFromDate : `${_batchFromDate || '…'} – ${_batchToDate || '…'}`);
    chips.push({ label, cls: 'rpt-chip--date' });
  }
  if (can(_rbac, 'cost_price.view')) {
    if (_batchSoldMin != null || _batchSoldMax != null) {
      const min = _batchSoldMin != null ? '₹' + _batchSoldMin : '';
      const max = _batchSoldMax != null ? '₹' + _batchSoldMax : '';
      chips.push({ label: 'Sold: ' + ((min && max) ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`), cls: 'rpt-chip--amt' });
    }
    if (_batchCostMin != null || _batchCostMax != null) {
      const min = _batchCostMin != null ? '₹' + _batchCostMin : '';
      const max = _batchCostMax != null ? '₹' + _batchCostMax : '';
      chips.push({ label: 'Cost: ' + ((min && max) ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`), cls: 'rpt-chip--amt' });
    }
    if (_batchProfitMin != null || _batchProfitMax != null) {
      const min = _batchProfitMin != null ? '₹' + _batchProfitMin : '';
      const max = _batchProfitMax != null ? '₹' + _batchProfitMax : '';
      chips.push({ label: 'Profit: ' + ((min && max) ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`), cls: 'rpt-chip--profit' });
    }
    if (_batchProfitStatus !== 'all') {
      chips.push({ label: _batchProfitStatus === 'profit' ? 'Profitable' : 'Loss', cls: 'rpt-chip--profit' });
    }
  }
  if (_batchSortOrder !== 'newest') {
    const sortMap = {
      oldest: 'Oldest first',
      sold_desc: 'Sold ↓', sold_asc: 'Sold ↑',
      cost_desc: 'Cost ↓', cost_asc: 'Cost ↑',
      profit_desc: 'Profit ↓', profit_asc: 'Profit ↑'
    };
    chips.push({ label: sortMap[_batchSortOrder] || _batchSortOrder, cls: 'rpt-chip--sort' });
  }

  if (!chips.length) { chipsEl.innerHTML = ''; return; }
  chipsEl.innerHTML = chips.map(c =>
    `<button type="button" class="rpt-active-chip ${escapeHtml(c.cls)}" title="Tap to open filters">${escapeHtml(c.label)}</button>`
  ).join('');
  chipsEl.querySelectorAll('.rpt-active-chip').forEach(btn => {
    btn.addEventListener('click', () => {
      if (!_batchFilterPanelOpen) container.querySelector('#rpt-batch-filter-toggle')?.click();
    });
  });
}

function _updateBatchFilterBadge(container) {
  let count = 0;
  if (_batchStatusFilter !== 'all') count++;
  if (_batchFromDate || _batchToDate) count++;
  if (can(_rbac, 'cost_price.view')) {
    if (_batchSoldMin != null || _batchSoldMax != null)     count++;
    if (_batchCostMin != null || _batchCostMax != null)     count++;
    if (_batchProfitMin != null || _batchProfitMax != null) count++;
    if (_batchProfitStatus !== 'all')                       count++;
  }
  if (_batchSortOrder !== 'newest') count++;
  const badge = container.querySelector('#rpt-batch-filter-badge');
  if (badge) {
    badge.textContent = count;
    badge.style.display = count > 0 ? 'inline-flex' : 'none';
  }
  _renderBatchActiveChips(container);
}

function _applyBatchFilters(container) {
  const q = (container.querySelector('#rpt-batch-search')?.value ?? '').trim().toLowerCase();
  const canSeeCost = can(_rbac, 'cost_price.view');

  let list = _allBatches.filter(b => {
    if (_batchStatusFilter !== 'all') {
      const st = b.status === 'sold_out' ? 'sold_out' : 'open';
      if (st !== _batchStatusFilter) return false;
    }
    if (_batchFromDate && (b.date || '') < _batchFromDate) return false;
    if (_batchToDate && (b.date || '') > _batchToDate) return false;

    if (canSeeCost) {
      const m = _getBatchMetrics(b);
      if (_batchSoldMin != null && !isNaN(_batchSoldMin) && m.soldPrice < _batchSoldMin) return false;
      if (_batchSoldMax != null && !isNaN(_batchSoldMax) && m.soldPrice > _batchSoldMax) return false;
      if (_batchCostMin != null && !isNaN(_batchCostMin) && m.soldCost < _batchCostMin) return false;
      if (_batchCostMax != null && !isNaN(_batchCostMax) && m.soldCost > _batchCostMax) return false;
      if (_batchProfitMin != null && !isNaN(_batchProfitMin) && m.earnedProfit < _batchProfitMin) return false;
      if (_batchProfitMax != null && !isNaN(_batchProfitMax) && m.earnedProfit > _batchProfitMax) return false;
      if (_batchProfitStatus === 'profit' && m.earnedProfit < 0) return false;
      if (_batchProfitStatus === 'loss' && m.earnedProfit >= 0) return false;
    }

    if (q) {
      const label = String(b.label || '').toLowerCase();
      const bid   = String(b.batch_id || b.id || '').toLowerCase();
      const itemMatch = (b.items || []).some(it => String(it.name || '').toLowerCase().includes(q));
      if (!label.includes(q) && !bid.includes(q) && !itemMatch) return false;
    }
    return true;
  });

  if (_batchSortOrder !== 'newest') {
    list = [...list];
    if (_batchSortOrder === 'oldest') {
      list.sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
    } else if (_batchSortOrder === 'sold_desc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(b).soldPrice - _getBatchMetrics(a).soldPrice);
    } else if (_batchSortOrder === 'sold_asc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(a).soldPrice - _getBatchMetrics(b).soldPrice);
    } else if (_batchSortOrder === 'cost_desc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(b).soldCost - _getBatchMetrics(a).soldCost);
    } else if (_batchSortOrder === 'cost_asc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(a).soldCost - _getBatchMetrics(b).soldCost);
    } else if (_batchSortOrder === 'profit_desc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(b).earnedProfit - _getBatchMetrics(a).earnedProfit);
    } else if (_batchSortOrder === 'profit_asc' && canSeeCost) {
      list.sort((a, b) => _getBatchMetrics(a).earnedProfit - _getBatchMetrics(b).earnedProfit);
    }
  }

  _filteredBatches = list;
}

function _renderBatches(container) {
  const listEl    = container.querySelector('#rpt-batch-list');
  const summaryEl = container.querySelector('#rpt-batch-summary');
  if (!listEl || !summaryEl) return;

  const batches = _filteredBatches;
  const canSeeCost = can(_rbac, 'cost_price.view');

  let totalCost = 0;
  let totalSoldCost = 0;
  let totalSoldPrice = 0;
  let totalRealizedProfit = 0;
  let totalProjectedProfit = 0;
  let remainingStockVal = 0;
  let totalQtyAll = 0;
  let soldQtyAll  = 0;

  for (const b of batches) {
    totalQtyAll += Number(b.total_qty || 0);
    soldQtyAll  += Number(b.sold_qty || 0);
    if (canSeeCost) {
      const m = _getBatchMetrics(b);
      totalCost += m.totalCost;
      totalSoldCost += m.soldCost;
      totalSoldPrice += m.soldPrice;
      totalRealizedProfit += m.earnedProfit;
      totalProjectedProfit += m.projectedProfit;
      remainingStockVal += m.remainingCost;
    }
  }

  const earnedMarginPct = totalSoldPrice > 0 ? +((totalRealizedProfit / totalSoldPrice) * 100).toFixed(1) : 0;

  summaryEl.innerHTML = canSeeCost ? `
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Total Batch Cost</div>${_infoBtn('Total Batch Cost', 'Total purchase cost of all units bought in the filtered batches.', 'Σ(Qty Bought × Unit Cost)')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;">${escapeHtml(_fmt(totalCost))}</div>
      <div class="stat-card-sub">${batches.length} batch${batches.length !== 1 ? 'es' : ''}</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Sold Items Cost</div>${_infoBtn('Purchase Cost of Sold Items', 'Purchase cost of only the units sold so far from these batches.', 'Σ(Qty Sold × Unit Cost)')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;">${escapeHtml(_fmt(totalSoldCost))}</div>
      <div class="stat-card-sub">${soldQtyAll} unit${soldQtyAll !== 1 ? 's' : ''} sold</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Sold Price</div>${_infoBtn('Sold Price (Realized Revenue)', 'Total revenue received from items sold out of these batches.', 'Σ(Effective Unit Sell Price × Qty Sold)')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;color:var(--primary);">${escapeHtml(_fmt(totalSoldPrice))}</div>
      <div class="stat-card-sub">From sold units</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Earned Profit</div>${_infoBtn('Earned Profit', 'Realized profit from units already sold in these batches.', 'Sold Price − Sold Items Cost')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;color:${totalRealizedProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${escapeHtml(_fmt(totalRealizedProfit))}</div>
      <div class="stat-card-sub">${earnedMarginPct}% margin</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Projected Profit</div>${_infoBtn('Projected Profit', 'Expected profit if 100% of units in these batches sell at purchase-time price.', 'Projected Revenue − Total Batch Cost')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;color:var(--theme-color);">${escapeHtml(_fmt(totalProjectedProfit))}</div>
      <div class="stat-card-sub">If 100% sold</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Remaining Cost</div>${_infoBtn('Remaining Stock Cost', 'Purchase cost value of unsold units still in stock.', 'Σ(Qty Left × Unit Cost)')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;">${escapeHtml(_fmt(remainingStockVal))}</div>
      <div class="stat-card-sub">Unsold stock</div>
    </div>
  ` : `
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Purchase Batches</div>${_infoBtn('Purchase Batches', 'Total batches matching your current filters.', 'Count of filtered batches')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;">${batches.length}</div>
      <div class="stat-card-sub">${totalQtyAll} units bought</div>
    </div>
    <div class="stat-card" style="padding:12px;">
      <div class="rpt-calc-head"><div class="stat-card-label">Units Sold</div>${_infoBtn('Units Sold', 'Total units sold out of total units bought in filtered batches.', 'Σ(Qty Sold) / Σ(Qty Bought)')}</div>
      <div class="stat-card-value" style="font-size:1.15rem;">${soldQtyAll} / ${totalQtyAll}</div>
      <div class="stat-card-sub">${Math.max(0, totalQtyAll - soldQtyAll)} remaining</div>
    </div>
  `;

  if (batches.length === 0) {
    listEl.innerHTML = `<p class="rpt-cust-empty">No purchase batches match the selected filters. Use <strong>+ New Batch</strong> in Inventory to record stock purchases.</p>`;
    return;
  }

  listEl.innerHTML = batches.map(b => {
    const m = _getBatchMetrics(b);
    const isSoldOut = b.status === 'sold_out';
    const statusBadge = isSoldOut
      ? `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--success-bg,rgba(34,197,94,0.12));color:var(--success);">Sold Out</span>`
      : `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--theme-tint,rgba(249,115,22,0.12));color:var(--theme-color);">Open</span>`;

    const rowsHtml = (b.items || []).map(it => {
      const soldQty = Number(it.qty_sold || 0);
      const unitCost = Number(it.unit_cost || 0);
      const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - soldQty));
      const itemSoldCost = +(soldQty * unitCost).toFixed(2);
      const itemSoldPrice = +(Number(it.realized_revenue || 0)).toFixed(2);
      const itemProfit = it.realized_profit != null ? Number(it.realized_profit) : +(itemSoldPrice - itemSoldCost).toFixed(2);
      return `
        <tr>
          <td>${escapeHtml(it.name || '—')}</td>
          <td class="rpt-cell-right">${Number(it.qty_bought || 0)}</td>
          <td class="rpt-cell-right">${soldQty}</td>
          <td class="rpt-cell-right">${rem}</td>
          ${canSeeCost ? `
            <td class="rpt-cell-right">${escapeHtml(_fmt(unitCost))}</td>
            <td class="rpt-cell-right rpt-dim">${escapeHtml(_fmt(itemSoldCost))}</td>
            <td class="rpt-cell-right">${escapeHtml(_fmt(itemSoldPrice))}</td>
            <td class="rpt-cell-right" style="color:${itemProfit >= 0 ? 'var(--success)' : 'var(--danger)'};font-weight:600;">${escapeHtml(_fmt(itemProfit))}</td>` : ''}
        </tr>
      `;
    }).join('');

    return `
      <details class="card" style="margin-bottom:10px;padding:12px 14px;" open>
        <summary style="cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <div>
            <strong style="font-size:0.95rem;">${escapeHtml(b.label || b.batch_id || b.id)}</strong>
            <span style="font-size:0.78rem;color:var(--text-muted);margin-left:6px;">${escapeHtml(b.date || '')}</span>
            <span style="margin-left:6px;">${statusBadge}</span>
          </div>
          <div style="display:flex;gap:14px;font-size:0.84rem;flex-wrap:wrap;align-items:center;">
            ${canSeeCost ? `
              <span>Sold Cost: <strong>${escapeHtml(_fmt(m.soldCost))}</strong></span>
              <span>Sold Price: <strong style="color:var(--primary);">${escapeHtml(_fmt(m.soldPrice))}</strong></span>
              <span>Profit: <strong style="color:${m.earnedProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${escapeHtml(_fmt(m.earnedProfit))}</strong></span>
              <span>Total Cost: <strong>${escapeHtml(_fmt(m.totalCost))}</strong></span>
              <span>Proj: <strong>${escapeHtml(_fmt(m.projectedProfit))}</strong></span>` : ''}
            <span style="color:var(--text-muted);">Sold ${Number(b.sold_qty || 0)}/${Number(b.total_qty || 0)}</span>
            ${can(_rbac, 'inventory.view') ? `<button type="button" class="btn btn-secondary btn-sm rpt-open-inv-batch-btn" style="padding:3px 10px;font-size:0.75rem;">Edit in Inventory →</button>` : ''}
          </div>
        </summary>
        <div style="overflow-x:auto;margin-top:10px;">
          ${(b.items || []).length === 0
            ? `<p style="font-size:0.82rem;color:var(--text-muted);margin:4px 0 0;">No items in this batch yet — manage batches in Inventory.</p>`
            : `<table class="inv-table" style="font-size:0.82rem;width:100%;">
                <thead>
                  <tr>
                    <th style="text-align:left;">Item</th>
                    <th class="rpt-cell-right" style="text-align:right;">Bought</th>
                    <th class="rpt-cell-right" style="text-align:right;">Sold</th>
                    <th class="rpt-cell-right" style="text-align:right;">Left</th>
                    ${canSeeCost ? `
                      <th class="rpt-cell-right" style="text-align:right;">Unit Cost ${_infoBtn('Unit Cost', 'Purchase price per unit for this batch item.', 'Batch Item Unit Cost')}</th>
                      <th class="rpt-cell-right" style="text-align:right;">Sold Cost ${_infoBtn('Sold Cost', 'Purchase cost of units sold from this item.', 'Qty Sold × Unit Cost')}</th>
                      <th class="rpt-cell-right" style="text-align:right;">Sold Price ${_infoBtn('Sold Price', 'Revenue realized from units sold of this item.', 'Σ(Effective Sell Price × Qty Sold)')}</th>
                      <th class="rpt-cell-right" style="text-align:right;">Profit ${_infoBtn('Earned Profit', 'Profit earned on units sold from this item.', 'Sold Price − Sold Cost')}</th>` : ''}
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>`}
        </div>
      </details>
    `;
  }).join('');

  listEl.querySelectorAll('.rpt-open-inv-batch-btn').forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      window.location.hash = '#/inventory/batches';
    });
  });
}

async function _loadBatches(container) {
  const listEl = container.querySelector('#rpt-batch-list');
  const summaryEl = container.querySelector('#rpt-batch-summary');
  if (!listEl || !summaryEl) return;

  if (_batchesLoaded) {
    _applyBatchFilters(container);
    _renderBatches(container);
    _updateBatchFilterBadge(container);
    return;
  }

  listEl.innerHTML = '<div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading batches...</div>';

  try {
    const batchesColl = collection(db, 'shops', SHOP_ID, 'batches');
    const q = query(batchesColl, orderBy('date', 'desc'), limit(200));
    const snap = await getDocs(q);
    _allBatches = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    _batchesLoaded = true;
    _applyBatchFilters(container);
    _renderBatches(container);
    _updateBatchFilterBadge(container);
  } catch (err) {
    console.error('[Reports] Failed to load batches', err);
    listEl.innerHTML = '<p class="rpt-cust-empty rpt-cust-error">Failed to load batches. Please try again.</p>';
  }
}

