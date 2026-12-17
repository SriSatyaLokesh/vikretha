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
import { computeBatchTotals, recomputeWACOnBatchRemoval } from '../lib/costing.js';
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
let _sortOrder      = 'newest'; // 'newest' | 'oldest' | 'amount_desc' | 'amount_asc' | 'items_desc' | 'items_asc'
let _amtMin         = null;     // number or null
let _amtMax         = null;     // number or null
let _filterPanelOpen = false;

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
  return _payFilter !== 'all' || _amtMin != null || _amtMax != null || _sortOrder !== 'newest';
}

function _applyAllFilters() {
  const q = (document.getElementById('rpt-search')?.value ?? '').trim().toLowerCase();

  // 1. Payment filter
  let docs = _allDocs.filter(docSnap => {
    if (_payFilter === 'all') return true;
    return String(docSnap.data().payment_mode || 'cash').trim().toLowerCase() === _payFilter;
  });

  // 2. Amount range filter
  if (_amtMin != null && !isNaN(_amtMin)) {
    docs = docs.filter(d => (d.data().total || 0) >= _amtMin);
  }
  if (_amtMax != null && !isNaN(_amtMax)) {
    docs = docs.filter(d => (d.data().total || 0) <= _amtMax);
  }

  // 3. Text search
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

  // 4. Sort
  if (_sortOrder !== 'newest') {
    docs = [...docs];
    if (_sortOrder === 'oldest') {
      docs.sort((a, b) => (a.data().timestamp?.seconds || 0) - (b.data().timestamp?.seconds || 0));
    } else if (_sortOrder === 'amount_desc') {
      docs.sort((a, b) => (b.data().total || 0) - (a.data().total || 0));
    } else if (_sortOrder === 'amount_asc') {
      docs.sort((a, b) => (a.data().total || 0) - (b.data().total || 0));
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

  let totalRev  = 0;
  let cashTotal = 0, upiTotal = 0, cardTotal = 0;

  _filtered.forEach(docSnap => {
    const s = docSnap.data();
    const t = +(Number(s.total || 0).toFixed(2));
    totalRev += t;
    const b = _getSalePaymentBreakdown(s);
    cashTotal += b.cash;
    upiTotal  += b.upi;
    cardTotal += b.card;
  });

  totalRev  = +(totalRev.toFixed(2));
  cashTotal = +(cashTotal.toFixed(2));
  upiTotal  = +(upiTotal.toFixed(2));
  cardTotal = +(cardTotal.toFixed(2));

  // Guarantee payment breakdown strictly tallies with total revenue
  const diff = +(totalRev - (cashTotal + upiTotal + cardTotal)).toFixed(2);
  if (Math.abs(diff) > 0) {
    cashTotal = +(cashTotal + diff).toFixed(2);
  }

  const avg = _filtered.length ? totalRev / _filtered.length : 0;

  let html =
    `<span class="rpt-stat-chip"><strong>${_filtered.length}</strong>&nbsp;sale${_filtered.length !== 1 ? 's' : ''}</span>` +
    `<span class="rpt-stat-chip rpt-stat-total">Total&nbsp;<strong>${_fmt(totalRev)}</strong></span>` +
    `<span class="rpt-stat-chip rpt-stat-avg">Avg&nbsp;<strong>${_fmt(avg)}</strong></span>`;

  if (cashTotal > 0) html += `<span class="rpt-stat-chip rpt-stat-cash">Cash&nbsp;<strong>${_fmt(cashTotal)}</strong></span>`;
  if (upiTotal  > 0) html += `<span class="rpt-stat-chip rpt-stat-upi">UPI&nbsp;<strong>${_fmt(upiTotal)}</strong></span>`;
  if (cardTotal > 0) html += `<span class="rpt-stat-chip rpt-stat-card">Card&nbsp;<strong>${_fmt(cardTotal)}</strong></span>`;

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
  if (_amtMin != null || _amtMax != null) {
    const min = _amtMin != null ? '₹' + _amtMin : '';
    const max = _amtMax != null ? '₹' + _amtMax : '';
    chips.push({ label: (min && max) ? min + '–' + max : min ? '≥' + min : '≤' + max, key: 'amt', cls: 'rpt-chip--amt' });
  }
  if (_sortOrder !== 'newest') {
    const sortMap = { oldest: 'Oldest first', amount_desc: 'Amt ↓', amount_asc: 'Amt ↑', items_desc: 'Items ↓', items_asc: 'Items ↑' };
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
  if (_fromDate || _toDate)               count++;
  if (_payFilter !== 'all')               count++;
  if (_amtMin != null || _amtMax != null) count++;
  if (_sortOrder !== 'newest')            count++;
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
    if (canSeeCost) header.push('COGS', 'Gross Profit', 'Margin %');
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
        row.push(
          s.cogs != null ? s.cogs : '',
          s.gross_profit != null ? s.gross_profit : '',
          s.profit_margin_pct != null ? `${s.profit_margin_pct}%` : ''
        );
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
  const tbody  = document.getElementById('rpt-tbody');
  const emptyEl = document.getElementById('rpt-empty');
  if (!tbody) return;

  if (_filtered.length === 0) {
    tbody.innerHTML = '';
    if (emptyEl) emptyEl.style.display = 'block';
    return;
  }

  if (emptyEl) emptyEl.style.display = 'none';

  _renderStats();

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

    return `<tr data-doc-id="${escapeHtml(docSnap.id)}" tabindex="0" role="button" aria-label="View sale ${escapeHtml(data.saleId || docSnap.id)}">
      <td><span class="rpt-date-primary">${escapeHtml(datePart)}</span><span class="rpt-date-time">${escapeHtml(timePart)}</span></td>
      <td class="rpt-sale-id">${escapeHtml(data.saleId || docSnap.id)}</td>
      <td>${customer}</td>
      <td class="rpt-amount-cell">${escapeHtml(amount)}${badge}</td>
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
    <div class="rpt-stat-pill"><span class="rpt-stat-label">Customers</span><strong>${totalCust}</strong></div>
    <div class="rpt-stat-pill"><span class="rpt-stat-label">Total Sales</span><strong>${totalSales}</strong></div>
    <div class="rpt-stat-pill"><span class="rpt-stat-label">Total Billed</span><strong>${escapeHtml(_fmt(totalBilled))}</strong></div>
    <div class="rpt-stat-pill"><span class="rpt-stat-label">Repeat</span><strong>${repeatCust}</strong></div>
    <div class="rpt-stat-pill"><span class="rpt-stat-label">Avg / Customer</span><strong>${escapeHtml(_fmt(avgSpend))}</strong></div>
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
      <div class="rpt-cust-stat"><span class="rpt-cust-stat-label">Sales</span><strong id="rpt-so-sales">${escapeHtml(String(count))}</strong></div>
      <div class="rpt-cust-stat"><span class="rpt-cust-stat-label">Total Billed</span><strong id="rpt-so-billed">${escapeHtml(_fmt(billed))}</strong></div>
      <div class="rpt-cust-stat"><span class="rpt-cust-stat-label">Avg Bill</span><strong id="rpt-so-avg">${escapeHtml(_fmt(avg))}</strong></div>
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
        <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right rpt-dim" style="font-size:0.8rem;">Total COGS</td>
        <td class="rpt-cell-right rpt-dim" style="font-size:0.8rem;">${escapeHtml(_fmt(data.cogs))}</td>
      </tr>
      <tr>
        <td colspan="${hasCostInfo ? 6 : 4}" class="rpt-cell-right" style="font-size:0.85rem;font-weight:600;color:var(--success);">Gross Profit</td>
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
            ${hasCostInfo ? '<th class="rpt-cell-right">Cost</th><th class="rpt-cell-right">Profit</th>' : ''}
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
  _filterPanelOpen = false;
  _activeTab       = 'sales';
  _allCustomers    = [];
  _custListLoaded  = false;
  _custPhone       = null;
  _custBills       = [];
  _custLastDoc     = null;
  _custLoading     = false;
  if (_searchTimer)    { clearTimeout(_searchTimer);    _searchTimer    = null; }
  if (_custSearchTimer){ clearTimeout(_custSearchTimer); _custSearchTimer = null; }
  if (_escKeyHandler)  { document.removeEventListener('keydown', _escKeyHandler); _escKeyHandler = null; }

  container.innerHTML = `
    <div class="reports-screen">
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

          <!-- Row 3: Sort + Amount range + Clear (same row) -->
          <div class="rpt-filter-row rpt-filter-row--controls">
            <div class="rpt-filter-group rpt-sort-group">
              <span class="rpt-filter-label">Sort by</span>
              <select id="rpt-sort" class="rpt-sort-select" aria-label="Sort order">
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="amount_desc">Amount &#x2193;</option>
                <option value="amount_asc">Amount &#x2191;</option>
                <option value="items_desc">Items &#x2193;</option>
                <option value="items_asc">Items &#x2191;</option>
              </select>
            </div>
            <div class="rpt-filter-group rpt-amt-group">
              <span class="rpt-filter-label">Amount &#x20b9;</span>
              <div class="rpt-amt-range">
                <input type="number" id="rpt-amt-min" class="rpt-amt-input" placeholder="Min" min="0" aria-label="Minimum amount">
                <span class="rpt-date-sep">&#x2013;</span>
                <input type="number" id="rpt-amt-max" class="rpt-amt-input" placeholder="Max" min="0" aria-label="Maximum amount">
              </div>
            </div>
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
              <th class="rpt-col-amount">Amount</th>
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
        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;margin-bottom:12px;">
          <input type="date" id="rpt-batch-date" value=""
                 style="height:36px;padding:0 10px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.85rem;background:var(--bg-surface);color:var(--text-primary);"
                 aria-label="Filter batches by date">
          <button type="button" id="rpt-batch-today-btn" class="btn btn-secondary btn-sm">Today</button>
          <button type="button" id="rpt-batch-all-btn" class="btn btn-ghost btn-sm">All Dates</button>
        </div>
        <div id="rpt-batch-summary" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-bottom:14px;"></div>
        <div id="rpt-batch-list"></div>
      </div>

      <!-- Detail panel (hidden until row clicked) -->
      <div id="rpt-detail-overlay" class="rpt-detail-overlay" style="display:none"
           role="dialog" aria-modal="true">
        <div class="rpt-detail-panel" id="rpt-detail-panel"></div>
      </div>
    </div>`;

  // ── Event bindings ────────────────────────────────────────────────────────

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
    container.querySelectorAll('.rpt-pay-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.pay === _payFilter));
    _applyAllFilters();
    _renderRows();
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
    _payFilter  = 'all';
    _sortOrder  = 'newest';
    _amtMin     = null;
    _amtMax     = null;
    const amtMin = container.querySelector('#rpt-amt-min');
    const amtMax = container.querySelector('#rpt-amt-max');
    const sort   = container.querySelector('#rpt-sort');
    if (amtMin) amtMin.value = '';
    if (amtMax) amtMax.value = '';
    if (sort)   sort.value   = 'newest';
    container.querySelectorAll('.rpt-pay-pill').forEach(b =>
      b.classList.toggle('rpt-pay-pill--active', b.dataset.pay === 'all'));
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

  // Amount range inputs (debounced)
  let _amtTimer = null;
  container.querySelector('#rpt-amt-min')?.addEventListener('input', e => {
    if (_amtTimer) clearTimeout(_amtTimer);
    _amtTimer = setTimeout(() => {
      const v = parseFloat(e.target.value);
      _amtMin = isNaN(v) ? null : v;
      _applyAllFilters(); _renderRows(); _updateFilterBadge();
    }, 400);
  });
  container.querySelector('#rpt-amt-max')?.addEventListener('input', e => {
    if (_amtTimer) clearTimeout(_amtTimer);
    _amtTimer = setTimeout(() => {
      const v = parseFloat(e.target.value);
      _amtMax = isNaN(v) ? null : v;
      _applyAllFilters(); _renderRows(); _updateFilterBadge();
    }, 400);
  });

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

  // Batch date filter listeners
  const batchDateEl = container.querySelector('#rpt-batch-date');
  const batchTodayBtn = container.querySelector('#rpt-batch-today-btn');
  const batchAllBtn = container.querySelector('#rpt-batch-all-btn');
  if (batchDateEl) batchDateEl.addEventListener('change', () => _loadBatches(container));
  if (batchTodayBtn) batchTodayBtn.addEventListener('click', () => {
    if (batchDateEl) batchDateEl.value = new Date().toISOString().slice(0, 10);
    _loadBatches(container);
  });
  if (batchAllBtn) batchAllBtn.addEventListener('click', () => {
    if (batchDateEl) batchDateEl.value = '';
    _loadBatches(container);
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

async function _loadBatches(container) {
  const listEl = container.querySelector('#rpt-batch-list');
  const summaryEl = container.querySelector('#rpt-batch-summary');
  const dateVal = container.querySelector('#rpt-batch-date')?.value || '';
  if (!listEl || !summaryEl) return;

  listEl.innerHTML = '<div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading batches...</div>';

  try {
    const batchesColl = collection(db, 'shops', SHOP_ID, 'batches');
    const q = dateVal
      ? query(batchesColl, where('date', '==', dateVal))
      : query(batchesColl, orderBy('date', 'desc'), limit(50));

    const snap = await getDocs(q);
    const batches = snap.docs.map(d => ({ id: d.id, ...d.data() }));

    const canSeeCost = can(_rbac, 'cost_price.view');
    let totalCost = 0;
    let totalRealizedProfit = 0;
    let totalProjectedProfit = 0;
    let remainingStockVal = 0;
    let totalQtyAll = 0;
    let soldQtyAll  = 0;

    for (const b of batches) {
      totalQtyAll += Number(b.total_qty || 0);
      soldQtyAll  += Number(b.sold_qty || 0);
      if (canSeeCost) {
        totalCost += Number(b.total_cost || 0);
        totalRealizedProfit += Number(b.realized_profit || 0);
        totalProjectedProfit += Number(b.projected_profit || 0);
        for (const it of (b.items || [])) {
          const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
          remainingStockVal += rem * Number(it.unit_cost || 0);
        }
      }
    }

    summaryEl.innerHTML = canSeeCost ? `
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Total Batch Cost</div>
        <div class="stat-card-value" style="font-size:1.15rem;">${escapeHtml(_fmt(totalCost))}</div>
        <div class="stat-card-sub">${batches.length} batch${batches.length !== 1 ? 'es' : ''}</div>
      </div>
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Earned Profit</div>
        <div class="stat-card-value" style="font-size:1.15rem;color:${totalRealizedProfit >= 0 ? 'var(--success)' : 'var(--danger)'};">${escapeHtml(_fmt(totalRealizedProfit))}</div>
        <div class="stat-card-sub">From sold units</div>
      </div>
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Projected Profit</div>
        <div class="stat-card-value" style="font-size:1.15rem;color:var(--theme-color);">${escapeHtml(_fmt(totalProjectedProfit))}</div>
        <div class="stat-card-sub">If 100% sold</div>
      </div>
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Remaining Cost</div>
        <div class="stat-card-value" style="font-size:1.15rem;">${escapeHtml(_fmt(remainingStockVal))}</div>
        <div class="stat-card-sub">Unsold stock</div>
      </div>
    ` : `
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Purchase Batches</div>
        <div class="stat-card-value" style="font-size:1.15rem;">${batches.length}</div>
        <div class="stat-card-sub">${totalQtyAll} units bought</div>
      </div>
      <div class="stat-card" style="padding:12px;">
        <div class="stat-card-label">Units Sold</div>
        <div class="stat-card-value" style="font-size:1.15rem;">${soldQtyAll} / ${totalQtyAll}</div>
        <div class="stat-card-sub">${Math.max(0, totalQtyAll - soldQtyAll)} remaining</div>
      </div>
    `;

    if (batches.length === 0) {
      listEl.innerHTML = `<p class="rpt-cust-empty">No purchase batches found${dateVal ? ` for ${escapeHtml(dateVal)}` : ''}. Use <strong>+ New Batch</strong> in Inventory to record stock purchases.</p>`;
      return;
    }

    listEl.innerHTML = batches.map(b => {
      const isSoldOut = b.status === 'sold_out';
      const statusBadge = isSoldOut
        ? `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--success-bg,rgba(34,197,94,0.12));color:var(--success);">Sold Out</span>`
        : `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--theme-tint,rgba(249,115,22,0.12));color:var(--theme-color);">Open</span>`;

      const rowsHtml = (b.items || []).map(it => {
        const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
        return `
          <tr>
            <td>${escapeHtml(it.name || '—')}</td>
            <td class="rpt-cell-right">${Number(it.qty_bought || 0)}</td>
            <td class="rpt-cell-right">${Number(it.qty_sold || 0)}</td>
            <td class="rpt-cell-right">${rem}</td>
            ${canSeeCost ? `
              <td class="rpt-cell-right">${escapeHtml(_fmt(it.unit_cost || 0))}</td>
              <td class="rpt-cell-right" style="color:${Number(it.realized_profit || 0) >= 0 ? 'var(--success)' : 'var(--danger)'};font-weight:600;">${escapeHtml(_fmt(it.realized_profit || 0))}</td>` : ''}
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
                <span>Cost: <strong>${escapeHtml(_fmt(b.total_cost || 0))}</strong></span>
                <span>Earned: <strong style="color:var(--success);">${escapeHtml(_fmt(b.realized_profit || 0))}</strong></span>
                <span>Proj: <strong>${escapeHtml(_fmt(b.projected_profit || 0))}</strong></span>` : ''}
              <span style="color:var(--text-muted);">Sold ${Number(b.sold_qty || 0)}/${Number(b.total_qty || 0)}</span>
              ${!isSoldOut ? `<button type="button" class="btn btn-secondary btn-sm rpt-tag-batch-btn" data-tag-batch="${escapeHtml(b.id)}" style="padding:3px 10px;font-size:0.75rem;">+ Tag Items</button>` : ''}
              <button type="button" class="btn btn-danger btn-sm rpt-delete-batch-btn" data-delete-batch="${escapeHtml(b.id)}" style="padding:3px 10px;font-size:0.75rem;">Delete</button>
            </div>
          </summary>
          <div style="overflow-x:auto;margin-top:10px;">
            ${(b.items || []).length === 0
              ? `<p style="font-size:0.82rem;color:var(--text-muted);margin:4px 0 0;">No items in this batch yet — click <strong>+ Tag Items</strong> or add items in Inventory.</p>`
              : `<table class="inv-table" style="font-size:0.82rem;table-layout:fixed;width:100%;">
                  <colgroup>
                    ${canSeeCost ? `
                      <col style="width:35%;">
                      <col style="width:11%;">
                      <col style="width:11%;">
                      <col style="width:11%;">
                      <col style="width:16%;">
                      <col style="width:16%;">` : `
                      <col style="width:52%;">
                      <col style="width:16%;">
                      <col style="width:16%;">
                      <col style="width:16%;">`}
                  </colgroup>
                  <thead>
                    <tr>
                      <th style="text-align:left;">Item</th>
                      <th class="rpt-cell-right" style="text-align:right;">Bought</th>
                      <th class="rpt-cell-right" style="text-align:right;">Sold</th>
                      <th class="rpt-cell-right" style="text-align:right;">Left</th>
                      ${canSeeCost ? `
                        <th class="rpt-cell-right" style="text-align:right;">Unit Cost</th>
                        <th class="rpt-cell-right" style="text-align:right;">Earned Profit</th>` : ''}
                    </tr>
                  </thead>
                  <tbody>${rowsHtml}</tbody>
                </table>`}
          </div>
        </details>
      `;
    }).join('');

    listEl.querySelectorAll('.rpt-tag-batch-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const batchDoc = batches.find(x => x.id === btn.dataset.tagBatch);
        if (batchDoc) _showTagItemsToBatchModal(batchDoc, container);
      });
    });

    listEl.querySelectorAll('.rpt-delete-batch-btn').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const batchDoc = batches.find(x => x.id === btn.dataset.deleteBatch);
        if (batchDoc) _showDeleteBatchModal(batchDoc, container);
      });
    });
  } catch (err) {
    console.error('[Reports] Failed to load batches', err);
    listEl.innerHTML = '<p class="rpt-cust-empty rpt-cust-error">Failed to load batches. Please try again.</p>';
  }
}

async function _showTagItemsToBatchModal(batchDoc, container) {
  const { sheet, close: _close } = createModalShell({
    title: `Tag Items → ${batchDoc.label || batchDoc.batch_id || batchDoc.id}`,
    size: 'lg'
  });

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = '<div class="rpt-cust-loading"><div class="rpt-spinner"></div> Loading inventory items...</div>';
  sheet.appendChild(body);

  try {
    const [invSnap, openBatchesSnap] = await Promise.all([
      getDocs(collection(db, 'shops', SHOP_ID, 'inventory')),
      getDocs(query(collection(db, 'shops', SHOP_ID, 'batches'), where('status', '==', 'open')))
    ]);
    const allItems = invSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));

    const allocatedByItem = new Map();
    openBatchesSnap.forEach(d => {
      const b = d.data();
      for (const bi of (b.items || [])) {
        const rem = Number(bi.qty_remaining != null ? bi.qty_remaining : (Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0)));
        if (rem > 0 && bi.item_id) {
          allocatedByItem.set(bi.item_id, (allocatedByItem.get(bi.item_id) || 0) + rem);
        }
      }
    });

    const existingIds = new Set((batchDoc.items || []).map(it => it.item_id));
    let showAll = false;
    let searchQ = '';

    body.innerHTML = `
      <div style="display:flex;gap:8px;align-items:center;margin-bottom:10px;flex-wrap:wrap;">
        <input id="tag-search" type="search" placeholder="Search items..." style="flex:1;min-width:160px;height:36px;padding:0 10px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.85rem;background:var(--bg-surface);color:var(--text-primary);">
        <label style="font-size:0.78rem;color:var(--text-secondary);display:flex;align-items:center;gap:5px;cursor:pointer;">
          <input type="checkbox" id="tag-show-all" style="accent-color:var(--theme-color);">
          Show already-tagged items
        </label>
      </div>
      <div id="tag-items-list" style="max-height:320px;overflow-y:auto;display:flex;flex-direction:column;gap:6px;margin-bottom:12px;"></div>
      <div id="tag-err" style="color:var(--danger);font-size:0.84rem;margin-bottom:8px;display:none;"></div>
      <button type="button" id="tag-save-btn" class="btn btn-primary btn-full">Tag Selected Items to Batch</button>
    `;

    const listWrap = body.querySelector('#tag-items-list');
    const errEl = body.querySelector('#tag-err');
    const saveBtn = body.querySelector('#tag-save-btn');
    const selectedMap = new Map(); // itemId -> { item, qty, unitCost }

    const renderRows = () => {
      const filtered = allItems.filter(it => {
        if (existingIds.has(it.id)) return false;
        if (!showAll && it.batch_id) return false;
        if (searchQ && !String(it.name || '').toLowerCase().includes(searchQ.toLowerCase())) return false;
        return true;
      });

      if (filtered.length === 0) {
        listWrap.innerHTML = '<p style="font-size:0.84rem;color:var(--text-muted);text-align:center;padding:16px 0;">No untagged items found.</p>';
        return;
      }

      const canSeeCost = can(_rbac, 'cost_price.view');
      listWrap.innerHTML = filtered.map(it => {
        const checked = selectedMap.has(it.id);
        const sel = selectedMap.get(it.id);
        const stock = Number(it.stock || 0);
        const allocated = allocatedByItem.get(it.id) || 0;
        const unallocated = Math.max(0, stock - allocated);
        const qtyVal = sel ? sel.qty : (unallocated > 0 ? unallocated : stock);
        const costVal = sel ? sel.unitCost : Number(it.purchase_price || 0);
        const gridCols = canSeeCost ? 'auto 1fr 75px 90px' : 'auto 1fr 75px';
        return `
          <div class="tag-item-row" data-id="${escapeHtml(it.id)}" style="display:grid;grid-template-columns:${gridCols};gap:8px;align-items:center;padding:8px;border:1px solid var(--border);border-radius:8px;background:var(--bg-surface);">
            <input type="checkbox" class="tag-cb" ${checked ? 'checked' : ''} style="accent-color:var(--theme-color);width:16px;height:16px;">
            <div style="min-width:0;">
              <div style="font-size:0.86rem;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(it.name || '')}</div>
              <div style="font-size:0.72rem;color:var(--text-muted);">Stock: ${stock} · Allocated: ${allocated}/${stock} · Sell: ${escapeHtml(_fmt(it.price || 0))}</div>
            </div>
            <input type="number" class="tag-qty" min="1" value="${qtyVal}" title="Qty" style="height:32px;padding:0 6px;border:1px solid var(--border);border-radius:6px;font:inherit;font-size:0.82rem;background:var(--bg-primary);color:var(--text-primary);">
            ${canSeeCost
              ? `<input type="number" class="tag-cost" min="0" step="0.01" value="${costVal}" title="Unit Cost" style="height:32px;padding:0 6px;border:1px solid var(--border);border-radius:6px;font:inherit;font-size:0.82rem;background:var(--bg-primary);color:var(--text-primary);">`
              : ''}
          </div>
        `;
      }).join('');

      listWrap.querySelectorAll('.tag-item-row').forEach(row => {
        const id = row.dataset.id;
        const item = allItems.find(x => x.id === id);
        const cb = row.querySelector('.tag-cb');
        const qtyEl = row.querySelector('.tag-qty');
        const costEl = row.querySelector('.tag-cost');

        const sync = () => {
          if (cb.checked) {
            selectedMap.set(id, {
              item,
              qty: parseInt(qtyEl.value, 10) || 0,
              unitCost: costEl ? (parseFloat(costEl.value) || 0) : Number(item?.purchase_price || 0)
            });
          } else {
            selectedMap.delete(id);
          }
        };
        cb.addEventListener('change', sync);
        qtyEl.addEventListener('input', sync);
        if (costEl) costEl.addEventListener('input', sync);
      });
    };

    renderRows();
    body.querySelector('#tag-search').addEventListener('input', e => { searchQ = e.target.value; renderRows(); });
    body.querySelector('#tag-show-all').addEventListener('change', e => { showAll = e.target.checked; renderRows(); });

    saveBtn.addEventListener('click', async () => {
      errEl.style.display = 'none';
      const chosen = [...selectedMap.values()].filter(x => x.qty > 0);
      if (chosen.length === 0) {
        errEl.textContent = 'Select at least one item with Qty > 0.';
        errEl.style.display = 'block';
        return;
      }

      saveBtn.disabled = true;
      saveBtn.textContent = 'Tagging...';
      try {
        const updatedItems = Array.isArray(batchDoc.items) ? batchDoc.items.map(x => ({ ...x })) : [];
        let addedCost = 0;
        const wb = writeBatch(db);

        for (const { item, qty, unitCost } of chosen) {
          const uc = Math.round(unitCost * 100) / 100;
          const lc = Math.round(qty * uc * 100) / 100;
          addedCost += lc;
          updatedItems.push({
            item_id: item.id,
            name: item.name,
            size_key: null,
            qty_bought: qty,
            qty_sold: 0,
            qty_remaining: qty,
            unit_cost: uc,
            line_cost: lc,
            selling_price_at_purchase: Math.round(Number(item.price || 0) * 100) / 100,
            realized_revenue: 0,
            realized_profit: 0
          });
          wb.update(doc(db, 'shops', SHOP_ID, 'inventory', item.id), { batch_id: batchDoc.id });
        }

        const totals = computeBatchTotals(updatedItems);
        wb.update(doc(db, 'shops', SHOP_ID, 'batches', batchDoc.id), {
          items: updatedItems,
          total_qty: totals.total_qty,
          total_cost: totals.total_cost,
          projected_revenue: totals.projected_revenue,
          projected_profit: totals.projected_profit,
          status: 'open',
          updated_at: serverTimestamp()
        });

        if (addedCost > 0 && batchDoc.date) {
          wb.set(doc(db, 'shops', SHOP_ID, 'daily_summary', batchDoc.date), {
            date: batchDoc.date,
            batch_cost: increment(Math.round(addedCost * 100) / 100),
            last_updated: serverTimestamp()
          }, { merge: true });
        }

        await wb.commit();
        toast.success(`Tagged ${chosen.length} item${chosen.length !== 1 ? 's' : ''} to batch!`);
        _close(true);
        _loadBatches(container);
      } catch (err) {
        errEl.textContent = err.message;
        errEl.style.display = 'block';
        saveBtn.disabled = false;
        saveBtn.textContent = 'Tag Selected Items to Batch';
      }
    });
  } catch (err) {
    body.innerHTML = `<p class="rpt-cust-empty rpt-cust-error">Failed to load inventory: ${escapeHtml(err.message)}</p>`;
  }
}

async function _commitChunkedBatchOps(ops) {
  const CHUNK_SIZE = 450;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const wb = writeBatch(db);
    for (const op of ops.slice(i, i + CHUNK_SIZE)) {
      if (op.type === 'delete') wb.delete(op.ref);
      else if (op.type === 'update') wb.update(op.ref, op.data);
      else if (op.type === 'set') wb.set(op.ref, op.data, op.options || {});
    }
    await wb.commit();
  }
}

function _showDeleteBatchModal(batchDoc, container) {
  const batchTitle = batchDoc.label || batchDoc.batch_id || batchDoc.id;
  const itemCount = (batchDoc.items || []).length;
  const { sheet, close: _close } = createModalShell({
    title: `Delete Batch — ${batchTitle}`,
    size: 'md',
    confirmOnDiscard: false
  });

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = `
    <p style="font-size:0.9rem;color:var(--text-primary);margin:0 0 14px;line-height:1.5;">
      Are you sure you want to delete batch <strong>${escapeHtml(batchTitle)}</strong>
      ${batchDoc.date ? `<span style="color:var(--text-muted);">(${escapeHtml(batchDoc.date)})</span>` : ''}
      with <strong>${itemCount}</strong> line item${itemCount !== 1 ? 's' : ''}?
    </p>
    <label style="display:flex;align-items:flex-start;gap:10px;padding:12px 14px;border:1px solid var(--border);border-radius:var(--radius-md);background:var(--bg-app);cursor:pointer;margin-bottom:10px;">
      <input type="checkbox" id="del-batch-delete-items" style="margin-top:3px;width:16px;height:16px;flex-shrink:0;accent-color:var(--danger);" />
      <span style="font-size:0.85rem;color:var(--text-primary);line-height:1.45;">
        <strong>Also delete items from inventory</strong><br>
        <span style="font-size:0.78rem;color:var(--text-muted);">
          Unchecked (default): items are detagged and remain in inventory.<br>
          Checked: exclusive items are deleted; items shared with other batches have this batch's remaining stock subtracted and WAC recalculated.
        </span>
      </span>
    </label>
    <div id="del-batch-err" style="color:var(--danger);font-size:0.84rem;margin-top:8px;display:none;"></div>
  `;

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  footer.innerHTML = `
    <button type="button" id="del-batch-cancel" class="btn btn-secondary">Cancel</button>
    <button type="button" id="del-batch-confirm" class="btn btn-danger">Delete Batch</button>
  `;

  sheet.appendChild(body);
  sheet.appendChild(footer);

  const deleteItemsCb = body.querySelector('#del-batch-delete-items');
  const errEl = body.querySelector('#del-batch-err');
  const cancelBtn = footer.querySelector('#del-batch-cancel');
  const confirmBtn = footer.querySelector('#del-batch-confirm');

  cancelBtn.addEventListener('click', () => _close(false));

  confirmBtn.addEventListener('click', async () => {
    errEl.style.display = 'none';
    confirmBtn.disabled = true;
    confirmBtn.textContent = 'Deleting…';

    try {
      const deleteItems = Boolean(deleteItemsCb?.checked);
      const [allBatchesSnap, taggedInvSnap] = await Promise.all([
        getDocs(collection(db, 'shops', SHOP_ID, 'batches')),
        getDocs(query(collection(db, 'shops', SHOP_ID, 'inventory'), where('batch_id', '==', batchDoc.id)))
      ]);

      // Map item_id -> entries from all OTHER batches
      const otherBatchesByItem = new Map();
      allBatchesSnap.forEach(d => {
        if (d.id === batchDoc.id) return;
        const bData = d.data();
        for (const it of (bData.items || [])) {
          if (!it.item_id) continue;
          if (!otherBatchesByItem.has(it.item_id)) otherBatchesByItem.set(it.item_id, []);
          const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
          otherBatchesByItem.get(it.item_id).push({
            batchId: d.id,
            status: bData.status || 'open',
            qty_remaining: Math.max(0, rem),
            unit_cost: Number(it.unit_cost || 0)
          });
        }
      });

      const ops = [];
      const taggedDocsMap = new Map();
      taggedInvSnap.forEach(d => taggedDocsMap.set(d.id, d.data()));

      if (!deleteItems) {
        // Default: Detag inventory items pointing to this batch
        for (const [invId] of taggedDocsMap.entries()) {
          const otherEntries = otherBatchesByItem.get(invId) || [];
          const nextOpen = otherEntries.find(e => e.status !== 'sold_out');
          ops.push({
            type: 'update',
            ref: doc(db, 'shops', SHOP_ID, 'inventory', invId),
            data: { batch_id: nextOpen ? nextOpen.batchId : null }
          });
        }
      } else {
        // Aggregate removed quantities & costs per item_id from this batch
        const removedByItem = new Map();
        for (const it of (batchDoc.items || [])) {
          if (!it.item_id) continue;
          const rem = Math.max(0, Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0))));
          const unitCost = Number(it.unit_cost || 0);
          if (!removedByItem.has(it.item_id)) {
            removedByItem.set(it.item_id, { removedQty: 0, totalVal: 0, sizeRemovals: new Map() });
          }
          const agg = removedByItem.get(it.item_id);
          agg.removedQty += rem;
          agg.totalVal += rem * unitCost;
          if (it.size_key) {
            agg.sizeRemovals.set(it.size_key, (agg.sizeRemovals.get(it.size_key) || 0) + rem);
          }
        }

        // Include any inventory doc tagged to this batch even if not in batchDoc.items
        for (const invId of taggedDocsMap.keys()) {
          if (!removedByItem.has(invId)) {
            removedByItem.set(invId, { removedQty: 0, totalVal: 0, sizeRemovals: new Map() });
          }
        }

        // Fetch any inventory docs in removedByItem that weren't in taggedDocsMap
        const missingIds = [...removedByItem.keys()].filter(id => !taggedDocsMap.has(id));
        if (missingIds.length > 0) {
          const fetched = await Promise.all(
            missingIds.map(id => getDoc(doc(db, 'shops', SHOP_ID, 'inventory', id)))
          );
          fetched.forEach(snap => {
            if (snap.exists()) taggedDocsMap.set(snap.id, snap.data());
          });
        }

        for (const [itemId, agg] of removedByItem.entries()) {
          const invData = taggedDocsMap.get(itemId);
          if (!invData) continue;
          const invRef = doc(db, 'shops', SHOP_ID, 'inventory', itemId);
          const otherEntries = otherBatchesByItem.get(itemId) || [];

          if (otherEntries.length === 0) {
            ops.push({ type: 'delete', ref: invRef });
          } else {
            const curStock = Number(invData.stock || 0);
            const curCost = Number(invData.purchase_price || 0);
            const removedUnitCost = agg.removedQty > 0 ? (agg.totalVal / agg.removedQty) : 0;
            const newStock = Math.max(0, curStock - agg.removedQty);
            const newCost = recomputeWACOnBatchRemoval({
              currentStock: curStock,
              currentCost: curCost,
              removedQty: agg.removedQty,
              removedUnitCost,
              remainingBatchEntries: otherEntries
            });

            const updates = { stock: newStock, purchase_price: newCost };
            if (invData.batch_id === batchDoc.id) {
              const nextOpen = otherEntries.find(e => e.status !== 'sold_out');
              updates.batch_id = nextOpen ? nextOpen.batchId : null;
            }
            for (const [sizeKey, sRem] of agg.sizeRemovals.entries()) {
              if (invData.sizes && invData.sizes[sizeKey]) {
                updates[`sizes.${sizeKey}.stock`] = Math.max(0, Number(invData.sizes[sizeKey].stock || 0) - sRem);
              }
            }
            ops.push({ type: 'update', ref: invRef, data: updates });
          }
        }
      }

      if (batchDoc.date) {
        ops.push({
          type: 'set',
          ref: doc(db, 'shops', SHOP_ID, 'daily_summary', batchDoc.date),
          data: {
            date: batchDoc.date,
            batch_cost: increment(-Math.round(Number(batchDoc.total_cost || 0) * 100) / 100),
            batch_count: increment(-1),
            last_updated: serverTimestamp()
          },
          options: { merge: true }
        });
      }

      ops.push({ type: 'delete', ref: doc(db, 'shops', SHOP_ID, 'batches', batchDoc.id) });

      await _commitChunkedBatchOps(ops);
      toast.success(deleteItems
        ? 'Batch deleted and inventory updated.'
        : 'Batch deleted and items detagged.');
      _close(true);
      _loadBatches(container);
    } catch (err) {
      console.error('[Reports] Failed to delete batch', err);
      errEl.textContent = err.message || 'Failed to delete batch.';
      errEl.style.display = 'block';
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Delete Batch';
    }
  });
}




