/**
 * modules/inventory.js — Inventory Management
 * Live-updating stock list with low-stock badges, client-side search/sort,
 * and full CRUD via Firestore bottom-sheet modals.
 * Exported: render(container) — called by app.js on #/inventory route.
 */
import { db, auth } from '../lib/firebase-init.js';
import {
  collection, doc, getDoc, getDocs, onSnapshot, addDoc, updateDoc, deleteDoc,
  writeBatch, increment, serverTimestamp, query, where
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID, CURRENCY } from '../shop.config.js';
import { createModalShell } from '../lib/modal.js';
import { toast } from '../lib/toast.js';
import { computeWAC, calculateUnitMargin, isBarcodeDuplicate, applyGst, computeBatchTotals, recomputeWACOnBatchRemoval } from '../lib/costing.js';
import { getCurrentRBAC, can } from '../lib/rbac.js';

// ── Module State ──────────────────────────────────────────────
let _items           = [];
let _batches         = [];
let _sortMode        = 'name';
let _search          = '';
let _unsub           = null;
let _unsubBatches    = null;
let _docFilterClick  = null;
let _batchFilter     = new Set();
let _typeFilter      = new Set();
let _brandFilter     = new Set();
let _priceMin        = '';
let _priceMax        = '';
let _invTab          = 'items';
let _batchViewSearch = '';
let _batchViewStatus = 'all';
let _batchViewDate   = '';
let _gstConfig       = { purchaseGstPct: 5, sellingGstPct: 5 };
let _rbac            = null;

// ── XSS Safety ────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

// ── Low-stock check ───────────────────────────────────────────
const isLow = it => {
  if (it.hasSizes && it.sizes) {
    return Object.values(it.sizes).some(s => s.stock < (it.threshold ?? 5));
  }
  return it.stock < (it.threshold ?? 5);
};

// ── Per-item Batch Breakdown Helpers (read-only) ──────────────
function _getItemBatchBreakdown(item) {
  const totalStock = (item.hasSizes && item.sizes)
    ? Object.values(item.sizes).reduce((s, v) => s + Number(v?.stock ?? 0), 0)
    : Number(item.stock ?? 0);

  const rows = [];
  for (const b of _batches) {
    for (const entry of (b.items || [])) {
      if (entry.item_id !== item.id) continue;
      const qtyBought = Number(entry.qty_bought || 0);
      const qtySold = Number(entry.qty_sold || 0);
      const qtyRemaining = Number(
        entry.qty_remaining != null ? entry.qty_remaining : (qtyBought - qtySold)
      );
      if (qtyRemaining <= 0) continue;
      rows.push({
        batchId: b.id,
        label: b.label || b.batch_id || b.id,
        date: b.date || '',
        createdAt: b.created_at,
        sizeKey: entry.size_key || null,
        qtyBought,
        qtySold,
        qtyRemaining,
        unitCost: Number(entry.unit_cost || 0)
      });
    }
  }

  // Sort oldest-first (FIFO order, matching billing deduction order)
  rows.sort((a, b) => {
    const d = String(a.date).localeCompare(String(b.date));
    if (d !== 0) return d;
    const ta = a.createdAt?.toMillis ? a.createdAt.toMillis() : (a.createdAt?.seconds ? a.createdAt.seconds * 1000 : 0);
    const tb = b.createdAt?.toMillis ? b.createdAt.toMillis() : (b.createdAt?.seconds ? b.createdAt.seconds * 1000 : 0);
    return ta - tb;
  });

  const batchTotal = rows.reduce((s, r) => s + r.qtyRemaining, 0);
  const unbatchedQty = Math.max(0, totalStock - batchTotal);
  return { rows, batchTotal, totalStock, unbatchedQty };
}

function _buildBatchBreakdownEl(item) {
  const { rows, totalStock, unbatchedQty } = _getItemBatchBreakdown(item);
  const canSeeCost = can(_rbac, 'cost_price.view');
  const hasSizes = rows.some(r => r.sizeKey);

  const wrap = document.createElement('div');
  if (rows.length === 0) {
    wrap.innerHTML = `<div style="font-size:0.8rem;color:var(--text-muted);padding:4px 0;">No active batch stock recorded for this item.${totalStock > 0 ? ` Total stock: <strong>${escapeHtml(String(totalStock))}</strong> (unbatched).` : ''}</div>`;
    return wrap;
  }

  const rowsHtml = rows.map(r => `
    <tr>
      <td>
        <div style="font-weight:500;">${escapeHtml(r.label)}</div>
        ${r.date ? `<div style="font-size:0.72rem;color:var(--text-muted);">${escapeHtml(r.date)}</div>` : ''}
      </td>
      ${hasSizes ? `<td style="font-size:0.78rem;color:var(--text-secondary);">${escapeHtml(r.sizeKey || '—')}</td>` : ''}
      <td style="text-align:right;font-weight:600;font-variant-numeric:tabular-nums;">${r.qtyRemaining}</td>
      <td style="text-align:right;font-size:0.78rem;color:var(--text-muted);font-variant-numeric:tabular-nums;">${r.qtyBought} / ${r.qtySold}</td>
      ${canSeeCost ? `<td style="text-align:right;font-variant-numeric:tabular-nums;">${CURRENCY}${r.unitCost.toFixed(2)}</td>` : ''}
    </tr>
  `).join('');

  const unbatchedHtml = unbatchedQty > 0 ? `
    <tr style="color:var(--text-muted);">
      <td>Unbatched / Opening stock</td>
      ${hasSizes ? `<td>—</td>` : ''}
      <td style="text-align:right;font-weight:600;font-variant-numeric:tabular-nums;">${unbatchedQty}</td>
      <td style="text-align:right;">—</td>
      ${canSeeCost ? `<td style="text-align:right;">—</td>` : ''}
    </tr>
  ` : '';

  wrap.innerHTML = `
    <div style="overflow-x:auto;">
      <table class="inv-table" style="font-size:0.8rem;width:100%;">
        <thead>
          <tr>
            <th style="text-align:left;">Batch</th>
            ${hasSizes ? `<th style="text-align:left;">Size</th>` : ''}
            <th style="text-align:right;">Remaining</th>
            <th style="text-align:right;">Bought / Sold</th>
            ${canSeeCost ? `<th style="text-align:right;">Unit Cost</th>` : ''}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
          ${unbatchedHtml}
        </tbody>
      </table>
    </div>
    <div style="display:flex;justify-content:flex-end;gap:12px;margin-top:8px;font-size:0.78rem;color:var(--text-secondary);">
      <span>Total Stock: <strong style="color:var(--text-primary);">${escapeHtml(String(totalStock))} ${escapeHtml(item.unit ?? '')}</strong></span>
    </div>
  `;
  return wrap;
}

function _showItemBatchBreakdownModal(item) {
  const { sheet, close: _close } = createModalShell({
    title: `Stock by Batch — ${item.name}`,
    size: 'md',
    confirmOnDiscard: false
  });
  const body = document.createElement('div');
  body.className = 'modal-body';
  body.appendChild(_buildBatchBreakdownEl(item));

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-secondary';
  closeBtn.textContent = 'Close';
  closeBtn.addEventListener('click', () => _close(true));
  footer.appendChild(closeBtn);

  sheet.appendChild(body);
  sheet.appendChild(footer);
}

function _syncMultiSelect(container, { btnId, menuId, defaultLabel, pluralLabel, options, selectedSet }) {
  const btn  = container.querySelector(`#${btnId}`);
  const menu = container.querySelector(`#${menuId}`);
  if (!btn || !menu) return;

  const validVals = new Set(options.map(o => o.value));
  for (const v of [...selectedSet]) {
    if (!validVals.has(v)) selectedSet.delete(v);
  }

  const xBtn = btn.parentElement?.querySelector('.inv-filter-x');
  if (selectedSet.size === 0) {
    btn.textContent = defaultLabel;
    btn.classList.remove('has-value');
    if (xBtn) xBtn.style.display = 'none';
  } else if (selectedSet.size === 1) {
    const onlyVal = [...selectedSet][0];
    const opt = options.find(o => o.value === onlyVal);
    btn.textContent = opt ? opt.label : onlyVal;
    btn.classList.add('has-value');
    if (xBtn) xBtn.style.display = 'inline-flex';
  } else {
    btn.textContent = `${pluralLabel} (${selectedSet.size})`;
    btn.classList.add('has-value');
    if (xBtn) xBtn.style.display = 'inline-flex';
  }

  // Preserve focus inside menu across re-renders (e.g. toggling checkboxes with Space)
  const activeEl = document.activeElement;
  let focusVal = null;
  let focusClear = false;
  if (activeEl && menu.contains(activeEl)) {
    if (activeEl.matches('input[type="checkbox"]')) focusVal = activeEl.value;
    else if (activeEl.matches('.inv-multi-clear')) focusClear = true;
  }

  const clearHtml = selectedSet.size > 0
    ? `<button type="button" class="inv-multi-clear" data-clear-menu="${escapeHtml(menuId)}">Clear (${selectedSet.size})</button>`
    : '';
  const optsHtml = options.length === 0
    ? `<div style="padding:6px 8px;font-size:0.78rem;color:var(--text-muted);">No options</div>`
    : options.map(o => `
        <label class="inv-multi-opt">
          <input type="checkbox" value="${escapeHtml(o.value)}" data-filter-menu="${escapeHtml(menuId)}"${selectedSet.has(o.value) ? ' checked' : ''} />
          <span>${escapeHtml(o.label)}</span>
        </label>
      `).join('');
  menu.innerHTML = clearHtml + optsHtml;

  if (focusVal !== null) {
    const target = [...menu.querySelectorAll('input[type="checkbox"]')].find(el => el.value === focusVal);
    if (target) target.focus();
  } else if (focusClear) {
    const clearEl = menu.querySelector('.inv-multi-clear');
    if (clearEl) clearEl.focus();
    else btn.focus();
  }
}

// ── Entry Point ───────────────────────────────────────────────
export async function render(container, routeParam = null) {
  _unsub?.();
  _unsubBatches?.();
  if (_docFilterClick) {
    document.removeEventListener('click', _docFilterClick);
    _docFilterClick = null;
  }
  _items           = [];
  _batches         = [];
  _sortMode        = 'name';
  _search          = '';
  _batchFilter     = new Set();
  _typeFilter      = new Set();
  _brandFilter     = new Set();
  _priceMin        = '';
  _priceMax        = '';
  _batchViewSearch = '';
  _batchViewStatus = 'all';
  _batchViewDate   = '';
  _rbac            = await getCurrentRBAC();

  const canEdit    = can(_rbac, 'inventory.edit');
  const canBatches = can(_rbac, 'batches.manage');
  _invTab = (routeParam === 'batches' && canBatches) ? 'batches' : 'items';

  container.innerHTML = `
    <div id="inv-screen">
      ${canBatches ? `
        <div class="rpt-tabs" role="tablist" aria-label="Inventory sections" style="margin-bottom:14px;">
          <button type="button" class="rpt-tab${_invTab === 'items' ? ' active' : ''}" id="inv-tab-items"
                  role="tab" aria-selected="${_invTab === 'items'}" data-inv-tab="items">Items</button>
          <button type="button" class="rpt-tab${_invTab === 'batches' ? ' active' : ''}" id="inv-tab-batches"
                  role="tab" aria-selected="${_invTab === 'batches'}" data-inv-tab="batches">Stock by Batches</button>
        </div>
      ` : ''}
      <div id="inv-items-pane" style="display:${_invTab === 'items' ? 'block' : 'none'};">
      <div style="display:flex;align-items:center;gap:10px;margin-bottom:16px;flex-wrap:wrap;">
        <div class="billing-search-wrap" style="flex:1;min-width:200px;margin-bottom:0;">
          <span class="billing-search-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
            </svg>
          </span>
          <input id="inv-search" type="search" autocomplete="off"
            class="billing-search-input" placeholder="Search items…"
            aria-label="Search inventory items">
        </div>
        <div class="seg-toggle">
          <button id="sort-name" class="active">Name</button>
          <button id="sort-low">Low Stock</button>
        </div>
        ${canBatches ? '<button id="inv-new-batch-btn" class="btn btn-secondary btn-sm">📦 + New Batch</button>' : ''}
        ${canEdit ? '<button id="inv-add-fab" class="btn btn-primary btn-sm">+ Add Item</button>' : ''}
      </div>
      <div id="inv-filter-row" class="billing-filter-row" style="margin-bottom:12px;align-items:center;">
        ${canBatches ? `
          <div class="inv-multi-wrap">
            <button type="button" id="inv-batch-filter-btn" class="billing-filter-select inv-multi-trigger" data-toggle-menu="inv-batch-filter-menu" aria-haspopup="true" aria-expanded="false" aria-label="Filter by batch">All Batches</button>
            <button type="button" class="inv-filter-x" data-clear-menu="inv-batch-filter-menu" aria-label="Clear batch filter" title="Clear batch filter" style="display:none;">×</button>
            <div id="inv-batch-filter-menu" class="inv-multi-menu" style="display:none;"></div>
          </div>
        ` : ''}
        <div class="inv-multi-wrap">
          <button type="button" id="inv-type-filter-btn" class="billing-filter-select inv-multi-trigger" data-toggle-menu="inv-type-filter-menu" aria-haspopup="true" aria-expanded="false" aria-label="Filter by type">All Types</button>
          <button type="button" class="inv-filter-x" data-clear-menu="inv-type-filter-menu" aria-label="Clear type filter" title="Clear type filter" style="display:none;">×</button>
          <div id="inv-type-filter-menu" class="inv-multi-menu" style="display:none;"></div>
        </div>
        <div class="inv-multi-wrap">
          <button type="button" id="inv-brand-filter-btn" class="billing-filter-select inv-multi-trigger" data-toggle-menu="inv-brand-filter-menu" aria-haspopup="true" aria-expanded="false" aria-label="Filter by brand">All Brands</button>
          <button type="button" class="inv-filter-x" data-clear-menu="inv-brand-filter-menu" aria-label="Clear brand filter" title="Clear brand filter" style="display:none;">×</button>
          <div id="inv-brand-filter-menu" class="inv-multi-menu" style="display:none;"></div>
        </div>
        <div id="inv-price-filter-wrap" class="inv-price-filter">
          <input id="inv-price-min" type="number" inputmode="decimal" min="0" step="0.01" class="inv-price-input" placeholder="Min ${escapeHtml(CURRENCY)}0" aria-label="Minimum price" />
          <span class="inv-price-sep">–</span>
          <input id="inv-price-max" type="number" inputmode="decimal" min="0" step="0.01" class="inv-price-input" placeholder="Max ${escapeHtml(CURRENCY)}0" aria-label="Maximum price" />
          <button type="button" id="inv-price-clear" class="inv-filter-x" aria-label="Clear price filter" title="Clear price filter" style="display:none;">×</button>
        </div>
        <button type="button" id="inv-clear-filters" class="btn btn-ghost btn-sm" style="height:38px;white-space:nowrap;" disabled>Reset</button>
      </div>
      <div class="inv-table-wrap">
        <table class="inv-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>Brand</th>
              <th>Stock</th>
              <th>Price</th>
              <th>Unit</th>
              <th class="cell-actions"></th>
            </tr>
          </thead>
          <tbody id="inv-table-body"></tbody>
        </table>
      </div>
      <div id="inv-mobile-list" class="inv-mobile-list"></div>
      </div>
      ${canBatches ? `
        <div id="inv-batches-pane" style="display:${_invTab === 'batches' ? 'block' : 'none'};">
          <div style="display:flex;align-items:center;gap:10px;margin-bottom:12px;flex-wrap:wrap;">
            <div class="billing-search-wrap" style="flex:1;min-width:200px;margin-bottom:0;">
              <span class="billing-search-icon">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                  <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
                </svg>
              </span>
              <input id="inv-batch-search" type="search" autocomplete="off"
                class="billing-search-input" placeholder="Search batch or item…"
                aria-label="Search batches or items">
            </div>
            <select id="inv-batch-status" class="billing-filter-select" style="flex:0 0 auto;min-width:120px;" aria-label="Filter batches by status">
              <option value="all">All Status</option>
              <option value="open">Open</option>
              <option value="sold_out">Sold Out</option>
            </select>
            <input id="inv-batch-date" type="date" class="billing-filter-select" style="flex:0 0 auto;min-width:145px;background-image:none;padding-right:10px;" aria-label="Filter batches by date" />
            <button type="button" id="inv-batch-reset" class="btn btn-ghost btn-sm" style="height:38px;white-space:nowrap;" disabled>Reset</button>
            <button type="button" id="inv-batches-new-btn" class="btn btn-primary btn-sm">📦 + New Batch</button>
          </div>
          <div id="inv-batches-list"></div>
        </div>
      ` : ''}
    </div>
  `;

  if (canBatches) {
    const tabBtns = [...container.querySelectorAll('[data-inv-tab]')];
    tabBtns.forEach((btn, idx) => {
      btn.addEventListener('click', () => {
        const target = btn.dataset.invTab;
        const targetHash = target === 'batches' ? '#/inventory/batches' : '#/inventory';
        if (window.location.hash !== targetHash) window.location.hash = targetHash;
      });
      btn.addEventListener('keydown', e => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const next = tabBtns[(idx + (e.key === 'ArrowRight' ? 1 : -1) + tabBtns.length) % tabBtns.length];
          next.focus();
          next.click();
        }
      });
    });

    const bSearchEl = container.querySelector('#inv-batch-search');
    const bStatusEl = container.querySelector('#inv-batch-status');
    const bDateEl   = container.querySelector('#inv-batch-date');
    const bResetEl  = container.querySelector('#inv-batch-reset');
    const bNewBtn   = container.querySelector('#inv-batches-new-btn');
    const bListEl   = container.querySelector('#inv-batches-list');

    bSearchEl?.addEventListener('input', () => { _batchViewSearch = bSearchEl.value; _renderBatchesPane(container); });
    bStatusEl?.addEventListener('change', () => { _batchViewStatus = bStatusEl.value; _renderBatchesPane(container); });
    bDateEl?.addEventListener('change', () => { _batchViewDate = bDateEl.value; _renderBatchesPane(container); });
    bResetEl?.addEventListener('click', () => {
      _batchViewSearch = '';
      _batchViewStatus = 'all';
      _batchViewDate   = '';
      if (bSearchEl) bSearchEl.value = '';
      if (bStatusEl) bStatusEl.value = 'all';
      if (bDateEl)   bDateEl.value   = '';
      _renderBatchesPane(container);
    });
    bNewBtn?.addEventListener('click', () => _showNewBatchModal());

    bListEl?.addEventListener('click', e => {
      const tagBtn = e.target.closest('.inv-tag-batch-btn');
      if (tagBtn) {
        e.preventDefault();
        e.stopPropagation();
        const bDoc = _batches.find(x => x.id === tagBtn.dataset.tagBatch);
        if (bDoc) _showTagItemsToBatchModal(bDoc);
        return;
      }
      const delBtn = e.target.closest('.inv-delete-batch-btn');
      if (delBtn) {
        e.preventDefault();
        e.stopPropagation();
        const bDoc = _batches.find(x => x.id === delBtn.dataset.deleteBatch);
        if (bDoc) _showDeleteBatchModal(bDoc);
        return;
      }
      const editQtyBtn = e.target.closest('.inv-edit-batch-qty-btn');
      if (editQtyBtn) {
        e.preventDefault();
        e.stopPropagation();
        const bDoc = _batches.find(x => x.id === editQtyBtn.dataset.batchId);
        const idx  = parseInt(editQtyBtn.dataset.itemIdx, 10);
        if (bDoc && !Number.isNaN(idx)) _showEditBatchItemQtyModal(bDoc, idx);
      }
    });
  }

  const searchEl = container.querySelector('#inv-search');
  const sortName = container.querySelector('#sort-name');
  const sortLow  = container.querySelector('#sort-low');
  const fab      = container.querySelector('#inv-add-fab');

  searchEl.addEventListener('input', () => { _search = searchEl.value; _renderList(container); });
  sortName.addEventListener('click', () => {
    _sortMode = 'name';
    sortName.classList.add('active');
    sortLow.classList.remove('active');
    _renderList(container);
  });
  sortLow.addEventListener('click', () => {
    _sortMode = 'lowstock';
    sortLow.classList.add('active');
    sortName.classList.remove('active');
    _renderList(container);
  });
  if (fab) fab.addEventListener('click', () => _showAddModal(container));
  const newBatchBtn = container.querySelector('#inv-new-batch-btn');
  if (newBatchBtn) newBatchBtn.addEventListener('click', () => _showNewBatchModal());

  const filterRowEl   = container.querySelector('#inv-filter-row');
  const priceMinEl    = container.querySelector('#inv-price-min');
  const priceMaxEl    = container.querySelector('#inv-price-max');
  const priceClearEl  = container.querySelector('#inv-price-clear');
  const priceWrapEl   = container.querySelector('#inv-price-filter-wrap');
  const clearAllBtn   = container.querySelector('#inv-clear-filters');

  const menuSetMap = {
    'inv-batch-filter-menu': _batchFilter,
    'inv-type-filter-menu':  _typeFilter,
    'inv-brand-filter-menu': _brandFilter
  };

  const closeAllMenus = (exceptId = null) => {
    filterRowEl.querySelectorAll('.inv-multi-menu').forEach(m => {
      if (m.id !== exceptId) {
        m.style.display = 'none';
        const trig = filterRowEl.querySelector(`[data-toggle-menu="${m.id}"]`);
        if (trig) trig.setAttribute('aria-expanded', 'false');
      }
    });
  };

  const openMenu = (menuId, focusFirst = false) => {
    const menu = container.querySelector(`#${menuId}`);
    const trig = filterRowEl.querySelector(`[data-toggle-menu="${menuId}"]`);
    if (!menu || !trig) return;
    closeAllMenus(menuId);
    menu.style.display = 'block';
    trig.setAttribute('aria-expanded', 'true');
    if (focusFirst) {
      const first = menu.querySelector('input[type="checkbox"], .inv-multi-clear');
      if (first) first.focus();
    }
  };

  filterRowEl.addEventListener('click', e => {
    const toggleBtn = e.target.closest('[data-toggle-menu]');
    if (toggleBtn) {
      e.stopPropagation();
      const targetId = toggleBtn.dataset.toggleMenu;
      const menu = container.querySelector(`#${targetId}`);
      if (!menu) return;
      if (menu.style.display === 'none') openMenu(targetId);
      else closeAllMenus();
      return;
    }
    const clearBtn = e.target.closest('[data-clear-menu]');
    if (clearBtn) {
      e.stopPropagation();
      const menuId = clearBtn.dataset.clearMenu;
      const targetSet = menuSetMap[menuId];
      if (targetSet) {
        targetSet.clear();
        _renderList(container);
        const trig = filterRowEl.querySelector(`[data-toggle-menu="${menuId}"]`);
        if (trig) trig.focus();
      }
    }
  });

  filterRowEl.addEventListener('keydown', e => {
    const trig = e.target.closest('.inv-multi-trigger');
    if (trig) {
      const menuId = trig.dataset.toggleMenu;
      if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu(menuId, true);
      } else if (e.key === 'Escape') {
        closeAllMenus();
      }
      return;
    }

    const menu = e.target.closest('.inv-multi-menu');
    if (menu) {
      const items = [...menu.querySelectorAll('.inv-multi-clear, input[type="checkbox"]')];
      const idx = items.indexOf(e.target);
      if (e.key === 'Escape') {
        e.preventDefault();
        const menuTrig = filterRowEl.querySelector(`[data-toggle-menu="${menu.id}"]`);
        closeAllMenus();
        if (menuTrig) menuTrig.focus();
      } else if (e.key === 'ArrowDown' && items.length > 0) {
        e.preventDefault();
        items[(idx + 1) % items.length].focus();
      } else if (e.key === 'ArrowUp' && items.length > 0) {
        e.preventDefault();
        items[(idx - 1 + items.length) % items.length].focus();
      } else if (e.key === 'Home' && items.length > 0) {
        e.preventDefault();
        items[0].focus();
      } else if (e.key === 'End' && items.length > 0) {
        e.preventDefault();
        items[items.length - 1].focus();
      } else if (e.key === 'Tab') {
        closeAllMenus();
      }
    }
  });

  filterRowEl.addEventListener('change', e => {
    const cb = e.target.closest('input[data-filter-menu]');
    if (!cb) return;
    const targetSet = menuSetMap[cb.dataset.filterMenu];
    if (!targetSet) return;
    if (cb.checked) targetSet.add(cb.value);
    else targetSet.delete(cb.value);
    _renderList(container);
  });

  _docFilterClick = e => {
    if (!e.target.closest('#inv-filter-row .inv-multi-wrap')) closeAllMenus();
  };
  document.addEventListener('click', _docFilterClick);

  const syncPriceInputs = () => {
    _priceMin = priceMinEl.value.trim();
    _priceMax = priceMaxEl.value.trim();
    const hasPrice = _priceMin !== '' || _priceMax !== '';
    priceMinEl.classList.toggle('has-value', _priceMin !== '');
    priceMaxEl.classList.toggle('has-value', _priceMax !== '');
    priceClearEl.style.display = hasPrice ? 'inline-flex' : 'none';
    _renderList(container);
  };
  priceMinEl.addEventListener('input', syncPriceInputs);
  priceMaxEl.addEventListener('input', syncPriceInputs);
  priceClearEl.addEventListener('click', e => {
    e.stopPropagation();
    _priceMin = '';
    _priceMax = '';
    priceMinEl.value = '';
    priceMaxEl.value = '';
    priceMinEl.classList.remove('has-value');
    priceMaxEl.classList.remove('has-value');
    priceClearEl.style.display = 'none';
    _renderList(container);
    priceMinEl.focus();
  });
  clearAllBtn.addEventListener('click', () => {
    _batchFilter.clear();
    _typeFilter.clear();
    _brandFilter.clear();
    _priceMin = '';
    _priceMax = '';
    priceMinEl.value = '';
    priceMaxEl.value = '';
    priceMinEl.classList.remove('has-value');
    priceMaxEl.classList.remove('has-value');
    priceClearEl.style.display = 'none';
    closeAllMenus();
    _renderList(container);
  });

  if (canBatches) {
    const attachPeekClick = id => {
      const el = container.querySelector(id);
      if (!el) return;
      el.addEventListener('click', e => {
        const peekBtn = e.target.closest('.inv-batch-peek-btn');
        if (!peekBtn) return;
        e.stopPropagation();
        const item = _items.find(it => it.id === peekBtn.dataset.batchPeekId);
        if (item) _showItemBatchBreakdownModal(item);
      });
    };
    attachPeekClick('#inv-table-body');
    attachPeekClick('#inv-mobile-list');
  }

  if (canEdit) {
    const attachClick = id => {
      const el = container.querySelector(id);
      if (!el) return;
      el.addEventListener('click', e => {
        if (e.target.closest('.inv-batch-peek-btn')) return;
        const row = e.target.closest('[data-item-id]');
        if (!row) return;
        const item = _items.find(it => it.id === row.dataset.itemId);
        if (item) _showEditModal(container, item);
      });
    };
    attachClick('#inv-table-body');
    attachClick('#inv-mobile-list');
  }

  _unsub = onSnapshot(
    collection(db, 'shops', SHOP_ID, 'inventory'),
    snapshot => {
      _items = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
      _renderList(container);
      if (canBatches) _renderBatchesPane(container);
    }
  );

  if (canBatches) {
    _unsubBatches = onSnapshot(
      collection(db, 'shops', SHOP_ID, 'batches'),
      snapshot => {
        _batches = snapshot.docs
          .map(d => ({ id: d.id, ...d.data() }))
          .sort((a, b) => {
            const da = String(b.date || '').localeCompare(String(a.date || ''));
            if (da !== 0) return da;
            const ta = a.created_at?.toMillis ? a.created_at.toMillis() : (a.created_at?.seconds ? a.created_at.seconds * 1000 : 0);
            const tb = b.created_at?.toMillis ? b.created_at.toMillis() : (b.created_at?.seconds ? b.created_at.seconds * 1000 : 0);
            return tb - ta;
          });
        _renderList(container);
        _renderBatchesPane(container);
      }
    );
  }

  // Load configured GST defaults (non-blocking, falls back to 5%)
  getDoc(doc(db, 'shops', SHOP_ID, 'config', 'main')).then(snap => {
    if (snap.exists()) {
      const data = snap.data();
      _gstConfig = {
        purchaseGstPct: data.purchaseGstPct != null ? Number(data.purchaseGstPct) : 5,
        sellingGstPct:  data.sellingGstPct  != null ? Number(data.sellingGstPct)  : 5
      };
    }
  }).catch(() => {});
}

// ── List Renderer ─────────────────────────────────────────────
function _renderList(container) {
  const tableBody  = container.querySelector('#inv-table-body');
  const mobileList = container.querySelector('#inv-mobile-list');
  if (!tableBody || !mobileList) return;

  const canBatches = can(_rbac, 'batches.manage');
  if (canBatches) {
    const batchOptions = _batches.map(b => ({
      value: b.id,
      label: b.label ? `${b.label} (${b.date || ''})` : `${b.batch_id || b.id} (${b.date || ''})`
    }));
    batchOptions.push({ value: '__unbatched__', label: 'Unbatched / Opening stock' });
    _syncMultiSelect(container, {
      btnId: 'inv-batch-filter-btn',
      menuId: 'inv-batch-filter-menu',
      defaultLabel: 'All Batches',
      pluralLabel: 'Batches',
      options: batchOptions,
      selectedSet: _batchFilter
    });
  }

  const types  = [...new Set(_items.map(it => it.type  || '').filter(Boolean))].sort();
  const brands = [...new Set(_items.map(it => it.brand || '').filter(Boolean))].sort();
  _syncMultiSelect(container, {
    btnId: 'inv-type-filter-btn',
    menuId: 'inv-type-filter-menu',
    defaultLabel: 'All Types',
    pluralLabel: 'Types',
    options: types.map(t => ({ value: t, label: t })),
    selectedSet: _typeFilter
  });
  _syncMultiSelect(container, {
    btnId: 'inv-brand-filter-btn',
    menuId: 'inv-brand-filter-menu',
    defaultLabel: 'All Brands',
    pluralLabel: 'Brands',
    options: brands.map(b => ({ value: b, label: b })),
    selectedSet: _brandFilter
  });

  const maxPrice = Math.ceil(_items.reduce((m, it) => Math.max(m, Number(it.price ?? 0)), 0));
  const priceMaxEl = container.querySelector('#inv-price-max');
  if (priceMaxEl) priceMaxEl.placeholder = `Max ${CURRENCY}${maxPrice}`;

  const clearAllBtn = container.querySelector('#inv-clear-filters');
  if (clearAllBtn) {
    const hasAnyFilter = _batchFilter.size > 0 || _typeFilter.size > 0 || _brandFilter.size > 0 || _priceMin !== '' || _priceMax !== '';
    clearAllBtn.disabled = !hasAnyFilter;
  }

  const q = _search.toLowerCase();
  let list = _items.filter(it => it.name.toLowerCase().includes(q) || (it.barcode && String(it.barcode).toLowerCase().includes(q)));
  if (_typeFilter.size > 0)  list = list.filter(it => _typeFilter.has(it.type ?? ''));
  if (_brandFilter.size > 0) list = list.filter(it => _brandFilter.has(it.brand ?? ''));
  if (canBatches && _batchFilter.size > 0) {
    list = list.filter(it => {
      const { rows, unbatchedQty } = _getItemBatchBreakdown(it);
      if (_batchFilter.has('__unbatched__') && unbatchedQty > 0) return true;
      return rows.some(r => _batchFilter.has(r.batchId));
    });
  }
  const minVal = _priceMin !== '' ? parseFloat(_priceMin) : NaN;
  const maxVal = _priceMax !== '' ? parseFloat(_priceMax) : NaN;
  if (!Number.isNaN(minVal) && minVal >= 0) {
    list = list.filter(it => Number(it.price ?? 0) >= minVal);
  }
  if (!Number.isNaN(maxVal) && maxVal >= 0) {
    list = list.filter(it => Number(it.price ?? 0) <= maxVal);
  }

  if (_sortMode === 'name') {
    list.sort((a, b) => a.name.localeCompare(b.name));
  } else {
    list.sort((a, b) => {
      const aLow = isLow(a) ? 0 : 1;
      const bLow = isLow(b) ? 0 : 1;
      if (aLow !== bLow) return aLow - bLow;
      return a.name.localeCompare(b.name);
    });
  }

  const emptyHtml = `<div class="empty-state" style="padding:48px 24px;"><div class="empty-state-icon">📦</div><h3>No inventory items yet</h3><p>Tap <strong>+ Add Item</strong> to get started.</p></div>`;
  const noMatchHtml = _search.trim()
    ? `<div class="empty-state" style="padding:32px 24px;"><p>No items match "<strong>${escapeHtml(_search)}</strong>".</p></div>`
    : `<div class="empty-state" style="padding:32px 24px;"><p>No items match the selected filters.</p></div>`;

  if (_items.length === 0) { tableBody.innerHTML = `<tr><td colspan="7">${emptyHtml}</td></tr>`; mobileList.innerHTML = emptyHtml; return; }
  if (list.length === 0)   { tableBody.innerHTML = `<tr><td colspan="7">${noMatchHtml}</td></tr>`; mobileList.innerHTML = noMatchHtml; return; }

  const fmtPrice   = p => `${CURRENCY}${parseFloat(p ?? 0).toFixed(2)}`;
  const canSeeCost = can(_rbac, 'cost_price.view');
  const canEdit    = can(_rbac, 'inventory.edit');

  tableBody.innerHTML = list.map(item => {
    const low = isLow(item);
    const lowBadge = low ? '<span class="badge badge-red" style="margin-left:6px;">Low</span>' : '';
    const barcodeBadge = item.barcode ? `<div style="font-size:0.75rem;color:var(--text-muted);font-family:monospace;margin-top:2px;">🏷️ ${escapeHtml(item.barcode)}</div>` : '';
    let costDisplay = '';
    if (canSeeCost && item.purchase_price != null && Number(item.purchase_price) >= 0) {
      const { marginPct } = calculateUnitMargin(item.price, item.purchase_price);
      costDisplay = `<div style="font-size:0.72rem;color:var(--text-muted);">Cost: ${fmtPrice(item.purchase_price)} <span style="color:var(--success);font-weight:600;">(${marginPct}%)</span></div>`;
    }
    let stockDisplay, variantBadge = '';
    if (item.has_colors && item.variants) {
      if (item.has_sizes) {
        const colorSet = new Set(item.variants.map(v => v.color));
        const sizeSet  = new Set(item.variants.map(v => v.size));
        stockDisplay = escapeHtml(String(item.stock ?? 0));
        variantBadge = `<span class="badge badge-blue" style="margin-left:4px;">${colorSet.size} colors × ${sizeSet.size} sizes</span>`;
      } else {
        stockDisplay = escapeHtml(String(item.stock ?? 0));
        variantBadge = `<span class="badge badge-blue" style="margin-left:4px;">${item.variants.length} colors</span>`;
      }
    } else if (item.hasSizes && item.sizes) {
      const n = Object.keys(item.sizes).length;
      const total = Object.values(item.sizes).reduce((s, v) => s + (v.stock ?? 0), 0);
      stockDisplay = escapeHtml(String(total));
      variantBadge = `<span class="badge badge-blue" style="margin-left:4px;">${n} sizes</span>`;
    } else {
      stockDisplay = escapeHtml(String(item.stock ?? 0));
    }
    let batchPeekBadge = '';
    if (canBatches) {
      const { rows } = _getItemBatchBreakdown(item);
      if (rows.length > 0) {
        const bCount = rows.length;
        batchPeekBadge = `<button type="button" class="badge badge-blue inv-batch-peek-btn" data-batch-peek-id="${escapeHtml(item.id)}" title="View stock by batch" style="margin-left:6px;cursor:pointer;border:none;">📦 ${bCount} batch${bCount !== 1 ? 'es' : ''}</button>`;
      }
    }
    return `<tr data-item-id="${escapeHtml(item.id)}" style="${canEdit ? 'cursor:pointer;' : ''}">
      <td class="cell-name">${escapeHtml(item.name)}${lowBadge}${barcodeBadge}</td>
      <td>${escapeHtml(item.type   ?? '')}</td>
      <td>${escapeHtml(item.brand ?? '')}</td>
      <td style="font-variant-numeric:tabular-nums;">${stockDisplay}${variantBadge}${batchPeekBadge}</td>
      <td style="font-variant-numeric:tabular-nums;">${fmtPrice(item.price)}${costDisplay}</td>
      <td>${escapeHtml(item.unit ?? '')}</td>
      <td class="cell-actions">${canEdit ? '<button class="btn btn-ghost btn-sm">Edit</button>' : ''}</td>
    </tr>`;
  }).join('');

  mobileList.innerHTML = list.map(item => {
    const low = isLow(item);
    const barcodeBadge = item.barcode ? `<div style="font-size:0.75rem;color:var(--text-muted);font-family:monospace;margin-top:2px;">🏷️ ${escapeHtml(item.barcode)}</div>` : '';
    let costDisplay = '';
    if (canSeeCost && item.purchase_price != null && Number(item.purchase_price) >= 0) {
      const { marginPct } = calculateUnitMargin(item.price, item.purchase_price);
      costDisplay = ` · Cost: ${fmtPrice(item.purchase_price)} (${marginPct}%)`;
    }
    let stockDisplay, variantBadge = '';
    if (item.has_colors && item.variants) {
      if (item.has_sizes) {
        const colorSet = new Set(item.variants.map(v => v.color));
        const sizeSet  = new Set(item.variants.map(v => v.size));
        stockDisplay = `${escapeHtml(String(item.stock ?? 0))} ${escapeHtml(item.unit ?? '')}`;
        variantBadge = `<div style="margin-top:3px;"><span class="badge badge-blue">${colorSet.size} colors × ${sizeSet.size} sizes</span></div>`;
      } else {
        stockDisplay = `${escapeHtml(String(item.stock ?? 0))} ${escapeHtml(item.unit ?? '')}`;
        variantBadge = `<div style="margin-top:3px;"><span class="badge badge-blue">${item.variants.length} colors</span></div>`;
      }
    } else if (item.hasSizes && item.sizes) {
      const n = Object.keys(item.sizes).length;
      const total = Object.values(item.sizes).reduce((s, v) => s + (v.stock ?? 0), 0);
      stockDisplay = `${total} ${escapeHtml(item.unit ?? '')}`;
      variantBadge = `<div style="margin-top:3px;"><span class="badge badge-blue">${n} sizes</span></div>`;
    } else {
      stockDisplay = `${escapeHtml(String(item.stock ?? 0))} ${escapeHtml(item.unit ?? '')}`;
    }
    let batchPeekBadge = '';
    if (canBatches) {
      const { rows } = _getItemBatchBreakdown(item);
      if (rows.length > 0) {
        const bCount = rows.length;
        batchPeekBadge = `<div style="margin-top:3px;"><button type="button" class="badge badge-blue inv-batch-peek-btn" data-batch-peek-id="${escapeHtml(item.id)}" style="cursor:pointer;border:none;">📦 ${bCount} batch${bCount !== 1 ? 'es' : ''}</button></div>`;
      }
    }
    return `<div class="inv-card" data-item-id="${escapeHtml(item.id)}">
      <div>
        <div class="inv-card-name">${escapeHtml(item.name)}</div>
        ${barcodeBadge}
        ${(!item.has_colors && item.color) ? `<div style="margin-top:2px;"><span class="badge" style="font-size:0.7rem;background:var(--bg-surface);border:1px solid var(--border);color:var(--text-secondary);border-radius:4px;padding:1px 5px;">${escapeHtml(item.color)}</span></div>` : ''}
        ${(item.type || item.brand) ? `<div style="font-size:0.75rem;color:var(--text-muted);margin-top:2px;">${[item.type, item.brand].filter(Boolean).map(escapeHtml).join(' · ')}</div>` : ''}
        <div class="inv-card-meta">${fmtPrice(item.price)} / ${escapeHtml(item.unit ?? 'pc')}${costDisplay}</div>
      </div>
      <div class="inv-card-right">
        <div class="inv-card-stock">${stockDisplay}</div>
        ${variantBadge}
        ${batchPeekBadge}
        ${low ? '<div style="margin-top:3px;"><span class="badge badge-red">Low</span></div>' : ''}
      </div>
    </div>`;
  }).join('');
}

// ── Generic Bottom-Sheet Modal ────────────────────────────────
function _showModal(container, titleText, fields, onSave, onDelete) {
  const { sheet, close: _close } = createModalShell({ title: titleText, size: 'md' });
  const form = document.createElement('form');
  form.className = 'modal-body';
  form.addEventListener('submit', e => e.preventDefault());
  fields.forEach(f => {
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'margin-bottom:14px;';
    const label = document.createElement('label');
    label.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
    label.textContent = f.label;
    const input = document.createElement('input');
    input.id = f.id;
    input.type = f.type ?? 'text';
    if (f.value !== undefined) input.value = f.value;
    if (f.required) input.required = true;
    if (f.min !== undefined) input.min = f.min;
    if (f.step) input.step = f.step;
    if (f.placeholder) input.placeholder = f.placeholder;
    if (f.readonly) { input.readOnly = true; input.style.cssText = 'opacity:0.6;cursor:not-allowed;'; }
    input.style.cssText += 'width:100%;height:44px;padding:0 12px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.95rem;background:var(--bg-surface);color:var(--text-primary);outline:none;transition:border-color 0.15s;box-sizing:border-box;';
    if (!f.readonly) {
      input.addEventListener('focus', () => { input.style.borderColor = 'var(--theme-color)'; });
      input.addEventListener('blur',  () => { input.style.borderColor = 'var(--border)'; });
    }
    wrapper.appendChild(label);
    wrapper.appendChild(input);
    if (f.readonly && f.hint) {
      const hint = document.createElement('small');
      hint.style.cssText = 'color:var(--text-muted);font-size:0.75rem;';
      hint.textContent = f.hint;
      wrapper.appendChild(hint);
    }
    form.appendChild(wrapper);
  });
  const errEl = document.createElement('p');
  errEl.style.cssText = 'color:var(--danger);font-size:0.85rem;margin:8px 0 0;display:none;';
  form.appendChild(errEl);
  const saveBtn = document.createElement('button');
  saveBtn.textContent = 'Save';
  saveBtn.className = 'btn btn-primary btn-full';
  saveBtn.style.marginTop = '16px';
  saveBtn.addEventListener('click', async () => {
    errEl.style.display = 'none';
    const data = {};
    for (const f of fields) {
      const el = form.querySelector(`#${f.id}`);
      data[f.id] = el ? el.value.trim() : '';
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    try {
      await onSave(data, errEl);
      _close(true);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });
  form.appendChild(saveBtn);
  if (onDelete) {
    const delBtn = document.createElement('button');
    delBtn.textContent = 'Delete';
    delBtn.className = 'btn btn-danger btn-full';
    delBtn.style.marginTop = '8px';
    const confirmRow = document.createElement('div');
    confirmRow.style.cssText = 'margin-top:8px;display:none;text-align:center;font-size:0.9rem;';
    confirmRow.innerHTML = `Are you sure? <button id="confirm-del" class="btn btn-danger" style="margin:0 6px;padding:6px 16px;">Yes, delete</button><button id="cancel-del" class="btn btn-secondary" style="padding:6px 16px;">Cancel</button>`;
    delBtn.addEventListener('click', () => { delBtn.style.display = 'none'; confirmRow.style.display = 'block'; });
    confirmRow.querySelector('#cancel-del').addEventListener('click', () => { confirmRow.style.display = 'none'; delBtn.style.display = ''; });
    confirmRow.querySelector('#confirm-del').addEventListener('click', async () => {
      try { await onDelete(); _close(true); }
      catch (err) { errEl.textContent = err.message; errEl.style.display = 'block'; confirmRow.style.display = 'none'; delBtn.style.display = ''; }
    });
    form.appendChild(delBtn);
    form.appendChild(confirmRow);
  }
  sheet.appendChild(form);
}

// ── Shared input style ────────────────────────────────────────
function _inputStyle(extra) {
  return 'width:100%;height:44px;padding:0 12px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.95rem;background:var(--bg-surface);color:var(--text-primary);outline:none;transition:border-color 0.15s;box-sizing:border-box;' + (extra || '');
}

// ── Sanitise size key (label + optional color for uniqueness) ──
function _sizeKey(label, color) {
  const base = label.trim().toLowerCase().replace(/[^a-z0-9]/g, '-').substring(0, 25);
  if (!color) return base;
  const col  = color.trim().toLowerCase().replace(/[^a-z0-9]/g, '-').substring(0, 20);
  return (base + '-' + col).substring(0, 40);
}

// ── Append a size variant row (Phase-13) ──────────────────────
function _appendSizeRow(sizesList, { label = '', color = '', width = '', psi = '', stock = '' } = {}) {
  const row = document.createElement('div');
  row.className = 'size-row';
  row.style.cssText = 'display:grid;grid-template-columns:2fr 1fr 1fr 1fr 1fr auto;gap:6px;margin-bottom:8px;background:var(--bg-surface);border-radius:8px;padding:8px;';
  const mkInput = (cls, placeholder, val, type) => {
    const el = document.createElement('input');
    el.type = type || 'text';
    el.className = cls;
    el.placeholder = placeholder;
    el.value = val || '';
    el.style.cssText = 'width:100%;height:36px;padding:0 8px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.85rem;background:var(--bg-primary);color:var(--text-primary);outline:none;box-sizing:border-box;';
    el.addEventListener('focus', () => { el.style.borderColor = 'var(--theme-color)'; });
    el.addEventListener('blur',  () => { el.style.borderColor = 'var(--border)'; });
    if (type === 'number') el.min = '0';
    return el;
  };
  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.textContent = '×';
  removeBtn.style.cssText = 'background:none;border:none;font-size:1.2rem;cursor:pointer;color:var(--danger);align-self:center;padding:0 4px;';
  removeBtn.addEventListener('click', () => row.remove());
  row.appendChild(mkInput('size-label-input', 'Size (e.g. 8, L, 10x12)', label));
  row.appendChild(mkInput('size-color-input', 'Color (e.g. White)', color));
  row.appendChild(mkInput('size-width-input', 'Width (opt)', width));
  row.appendChild(mkInput('size-psi-input',   'PSI (opt)', psi));
  row.appendChild(mkInput('size-stock-input', 'Qty', stock, 'number'));
  row.appendChild(removeBtn);
  sizesList.appendChild(row);
}

// ── Color variant row helper (Phase-27) ──────────────────────
function _appendColorRow(colorRowsList, { color = '', qty = 0, sizes = [] } = {}, showSizes = false) {
  const row = document.createElement('div');
  row.className = 'inv-color-row';

  const colorNameInput = document.createElement('input');
  colorNameInput.type = 'text';
  colorNameInput.className = 'inv-color-name-input';
  colorNameInput.placeholder = 'Color (e.g. Blue, Red)';
  colorNameInput.value = color;
  colorNameInput.style.cssText = 'flex:1;height:38px;padding:0 10px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.9rem;background:var(--bg-surface);color:var(--text-primary);outline:none;box-sizing:border-box;min-width:0;';
  colorNameInput.addEventListener('focus', () => { colorNameInput.style.borderColor = 'var(--theme-color)'; });
  colorNameInput.addEventListener('blur',  () => { colorNameInput.style.borderColor = 'var(--border)'; });

  const colorQtyInput = document.createElement('input');
  colorQtyInput.type = 'number';
  colorQtyInput.min = '0';
  colorQtyInput.className = 'inv-color-qty-input';
  colorQtyInput.placeholder = 'Qty';
  colorQtyInput.value = qty;
  colorQtyInput.style.cssText = 'width:70px;height:38px;padding:0 8px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.9rem;background:var(--bg-surface);color:var(--text-primary);outline:none;box-sizing:border-box;flex-shrink:0;' + (showSizes ? 'display:none;' : '');
  colorQtyInput.addEventListener('focus', () => { colorQtyInput.style.borderColor = 'var(--theme-color)'; });
  colorQtyInput.addEventListener('blur',  () => { colorQtyInput.style.borderColor = 'var(--border)'; });

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.textContent = '×';
  removeBtn.setAttribute('aria-label', 'Remove color');
  removeBtn.style.cssText = 'background:none;border:none;font-size:1.3rem;cursor:pointer;color:var(--danger);flex-shrink:0;padding:0 4px;align-self:center;';
  removeBtn.addEventListener('click', () => row.remove());

  const rowHeader = document.createElement('div');
  rowHeader.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:6px;';
  rowHeader.appendChild(colorNameInput);
  rowHeader.appendChild(colorQtyInput);
  rowHeader.appendChild(removeBtn);
  row.appendChild(rowHeader);

  const sizesSub = document.createElement('div');
  sizesSub.className = 'inv-color-sizes-sub';
  sizesSub.style.display = showSizes ? '' : 'none';

  const sizesSubList = document.createElement('div');
  const addSizeSubBtn = document.createElement('button');
  addSizeSubBtn.type = 'button';
  addSizeSubBtn.textContent = '+ Add Size';
  addSizeSubBtn.className = 'btn btn-ghost btn-sm';
  addSizeSubBtn.style.cssText = 'margin-top:4px;font-size:0.78rem;';
  addSizeSubBtn.addEventListener('click', () => _appendSizeSubRow(sizesSubList, {}));
  sizesSub.appendChild(sizesSubList);
  sizesSub.appendChild(addSizeSubBtn);
  row.appendChild(sizesSub);

  if (sizes && sizes.length) sizes.forEach(s => _appendSizeSubRow(sizesSubList, s));
  colorRowsList.appendChild(row);
}

// ── Size sub-row helper (for color+size variants, Phase-27) ──
function _appendSizeSubRow(list, { size = '', qty = 0 } = {}) {
  const row = document.createElement('div');
  row.className = 'inv-size-sub-row';

  const sizeInput = document.createElement('input');
  sizeInput.type = 'text';
  sizeInput.className = 'inv-size-sub-label';
  sizeInput.placeholder = 'Size (e.g. S, M, L, 38)';
  sizeInput.value = size;
  sizeInput.style.cssText = 'flex:1;height:34px;padding:0 8px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.85rem;background:var(--bg-surface);color:var(--text-primary);outline:none;box-sizing:border-box;min-width:0;';
  sizeInput.addEventListener('focus', () => { sizeInput.style.borderColor = 'var(--theme-color)'; });
  sizeInput.addEventListener('blur',  () => { sizeInput.style.borderColor = 'var(--border)'; });

  const qtyInput = document.createElement('input');
  qtyInput.type = 'number';
  qtyInput.min = '0';
  qtyInput.className = 'inv-size-sub-qty';
  qtyInput.placeholder = 'Qty';
  qtyInput.value = qty;
  qtyInput.style.cssText = 'width:60px;height:34px;padding:0 8px;border:1.5px solid var(--border);border-radius:var(--border-radius);font:inherit;font-size:0.85rem;background:var(--bg-surface);color:var(--text-primary);outline:none;box-sizing:border-box;flex-shrink:0;';
  qtyInput.addEventListener('focus', () => { qtyInput.style.borderColor = 'var(--theme-color)'; });
  qtyInput.addEventListener('blur',  () => { qtyInput.style.borderColor = 'var(--border)'; });

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.textContent = '×';
  removeBtn.setAttribute('aria-label', 'Remove size');
  removeBtn.style.cssText = 'background:none;border:none;font-size:1.1rem;cursor:pointer;color:var(--danger);flex-shrink:0;padding:0 2px;';
  removeBtn.addEventListener('click', () => row.remove());

  row.appendChild(sizeInput);
  row.appendChild(qtyInput);
  row.appendChild(removeBtn);
  list.appendChild(row);
}

// ── Custom piece/sizes modal ──────────────────────────────────
function _showPieceModal(container, titleText, item, onSave, onDelete) {
  const canSeeCost = can(_rbac, 'cost_price.view');
  const canBatches = can(_rbac, 'batches.manage');
  const { sheet, close: _close } = createModalShell({ title: titleText, size: 'lg' });
  const form = document.createElement('form');
  form.className = 'modal-body';
  form.addEventListener('submit', e => e.preventDefault());

  // 1. Name
  const nameWrap = document.createElement('div');
  nameWrap.style.cssText = 'margin-bottom:14px;';
  const nameLbl = document.createElement('label');
  nameLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  nameLbl.textContent = 'Name';
  const nameInput = document.createElement('input');
  nameInput.id = 'inv-name';
  nameInput.type = 'text';
  if (item) {
    nameInput.value = item.name;
    nameInput.readOnly = true;
    nameInput.style.cssText = _inputStyle('opacity:0.6;cursor:not-allowed;');
    const nameHint = document.createElement('small');
    nameHint.style.cssText = 'color:var(--text-muted);font-size:0.75rem;';
    nameHint.textContent = 'Name is the item identifier — to rename, delete and re-add.';
    nameWrap.appendChild(nameLbl);
    nameWrap.appendChild(nameInput);
    nameWrap.appendChild(nameHint);
  } else {
    nameInput.required = true;
    nameInput.placeholder = 'Item name';
    nameInput.style.cssText = _inputStyle();
    nameInput.addEventListener('focus', () => { nameInput.style.borderColor = 'var(--theme-color)'; });
    nameInput.addEventListener('blur',  () => { nameInput.style.borderColor = 'var(--border)'; });
    nameWrap.appendChild(nameLbl);
    nameWrap.appendChild(nameInput);
  }
  form.appendChild(nameWrap);

  // 2. Brand (directly below Name)
  const brandWrap = document.createElement('div');
  brandWrap.style.cssText = 'margin-bottom:14px;';
  const brandLbl = document.createElement('label');
  brandLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  brandLbl.textContent = 'Brand';
  const brandInput = document.createElement('input');
  brandInput.id = 'inv-brand';
  brandInput.type = 'text';
  brandInput.placeholder = 'e.g. Nike, Samsung, Local';
  brandInput.style.cssText = _inputStyle();
  if (item) brandInput.value = item.brand ?? '';
  brandInput.addEventListener('focus', () => { brandInput.style.borderColor = 'var(--theme-color)'; });
  brandInput.addEventListener('blur',  () => { brandInput.style.borderColor = 'var(--border)'; });
  const brandListId = 'inv-brand-list-' + Date.now();
  const brandDatalist = document.createElement('datalist');
  brandDatalist.id = brandListId;
  brandInput.setAttribute('list', brandListId);
  [...new Set(_items.map(it => it.brand || '').filter(Boolean))].sort()
    .forEach(v => { const opt = document.createElement('option'); opt.value = v; brandDatalist.appendChild(opt); });
  brandWrap.appendChild(brandLbl);
  brandWrap.appendChild(brandInput);
  brandWrap.appendChild(brandDatalist);
  form.appendChild(brandWrap);

  // 2.5 Barcode (directly below Brand / Name)
  const barcodeWrap = document.createElement('div');
  barcodeWrap.style.cssText = 'margin-bottom:14px;';
  const barcodeLbl = document.createElement('label');
  barcodeLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  barcodeLbl.textContent = '🏷️ Barcode (Optional)';
  const barcodeInput = document.createElement('input');
  barcodeInput.id = 'inv-barcode';
  barcodeInput.type = 'text';
  barcodeInput.placeholder = 'e.g. 8901234567890';
  barcodeInput.style.cssText = _inputStyle();
  if (item && item.barcode) barcodeInput.value = item.barcode;
  const barcodeErr = document.createElement('div');
  barcodeErr.id = 'inv-barcode-err';
  barcodeErr.style.cssText = 'color:var(--danger);font-size:0.75rem;margin-top:4px;display:none;';
  barcodeErr.textContent = 'This barcode is already assigned to another item.';
  barcodeInput.addEventListener('focus', () => { barcodeInput.style.borderColor = 'var(--theme-color)'; });
  barcodeInput.addEventListener('blur', () => {
    const val = barcodeInput.value.trim();
    if (val && isBarcodeDuplicate(_items, val, item?.id)) {
      barcodeInput.style.borderColor = 'var(--danger)';
      barcodeErr.style.display = 'block';
    } else {
      barcodeInput.style.borderColor = 'var(--border)';
      barcodeErr.style.display = 'none';
    }
  });
  barcodeWrap.appendChild(barcodeLbl);
  barcodeWrap.appendChild(barcodeInput);
  barcodeWrap.appendChild(barcodeErr);
  form.appendChild(barcodeWrap);

  // 3. Unit type toggle
  const unitTypeLbl = document.createElement('label');
  unitTypeLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  unitTypeLbl.textContent = 'Unit';
  const toggleWrap = document.createElement('div');
  toggleWrap.style.cssText = 'margin-bottom:14px;';
  toggleWrap.appendChild(unitTypeLbl);
  const segToggle = document.createElement('div');
  segToggle.className = 'seg-toggle';
  const btnPieces = document.createElement('button');
  btnPieces.type = 'button';
  btnPieces.textContent = 'Pieces';
  const btnOther = document.createElement('button');
  btnOther.type = 'button';
  btnOther.textContent = 'Other';
  segToggle.appendChild(btnPieces);
  segToggle.appendChild(btnOther);
  toggleWrap.appendChild(segToggle);
  const customUnitInput = document.createElement('input');
  customUnitInput.id = 'inv-unit-custom';
  customUnitInput.type = 'text';
  customUnitInput.placeholder = 'e.g. kg / ltr / CG';
  customUnitInput.style.cssText = _inputStyle('margin-top:8px;');
  customUnitInput.addEventListener('focus', () => { customUnitInput.style.borderColor = 'var(--theme-color)'; });
  customUnitInput.addEventListener('blur',  () => { customUnitInput.style.borderColor = 'var(--border)'; });
  toggleWrap.appendChild(customUnitInput);
  form.appendChild(toggleWrap);

  // 4. Has Colors
  const hasColorsWrap = document.createElement('div');
  hasColorsWrap.style.cssText = 'margin-bottom:10px;display:flex;align-items:center;gap:10px;';
  const hasColorsCb = document.createElement('input');
  hasColorsCb.id = 'inv-has-colors';
  hasColorsCb.type = 'checkbox';
  hasColorsCb.style.cssText = 'width:18px;height:18px;cursor:pointer;';
  const hasColorsLbl = document.createElement('label');
  hasColorsLbl.htmlFor = 'inv-has-colors';
  hasColorsLbl.textContent = 'Has Colors';
  hasColorsLbl.style.cssText = 'font-size:0.9rem;font-weight:500;color:var(--text-primary);cursor:pointer;';
  hasColorsWrap.appendChild(hasColorsCb);
  hasColorsWrap.appendChild(hasColorsLbl);
  form.appendChild(hasColorsWrap);

  // 5. Has Sizes (only active when Has Colors on)
  const hasSizesVariantWrap = document.createElement('div');
  hasSizesVariantWrap.style.cssText = 'margin-bottom:10px;display:flex;align-items:center;gap:10px;padding-left:28px;';
  const hasSizesVariantCb = document.createElement('input');
  hasSizesVariantCb.id = 'inv-has-colors-sizes';
  hasSizesVariantCb.type = 'checkbox';
  hasSizesVariantCb.disabled = true;
  hasSizesVariantCb.style.cssText = 'width:18px;height:18px;cursor:pointer;';
  const hasSizesVariantLbl = document.createElement('label');
  hasSizesVariantLbl.htmlFor = 'inv-has-colors-sizes';
  hasSizesVariantLbl.textContent = 'Has Sizes';
  hasSizesVariantLbl.style.cssText = 'font-size:0.9rem;font-weight:500;color:var(--text-muted);cursor:pointer;';
  hasSizesVariantWrap.appendChild(hasSizesVariantCb);
  hasSizesVariantWrap.appendChild(hasSizesVariantLbl);
  form.appendChild(hasSizesVariantWrap);

  // 6. Color variant section
  const colorVariantSection = document.createElement('div');
  colorVariantSection.style.cssText = 'margin-bottom:14px;display:none;';
  const colorVariantLbl = document.createElement('div');
  colorVariantLbl.style.cssText = 'font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:8px;';
  colorVariantLbl.textContent = 'Color Variants';
  const colorRowsList = document.createElement('div');
  colorRowsList.id = 'inv-color-rows';
  const addColorBtn = document.createElement('button');
  addColorBtn.type = 'button';
  addColorBtn.textContent = '+ Add Color';
  addColorBtn.className = 'btn btn-secondary btn-sm';
  addColorBtn.style.cssText = 'margin-top:8px;';
  addColorBtn.addEventListener('click', () => _appendColorRow(colorRowsList, {}, hasSizesVariantCb.checked));
  colorVariantSection.appendChild(colorVariantLbl);
  colorVariantSection.appendChild(colorRowsList);
  colorVariantSection.appendChild(addColorBtn);
  form.appendChild(colorVariantSection);

  // 7. Has sizes? (Phase-13)
  const hasSizesWrap = document.createElement('div');
  hasSizesWrap.style.cssText = 'margin-bottom:14px;display:flex;align-items:center;gap:10px;';
  const hasSizesCb = document.createElement('input');
  hasSizesCb.id = 'inv-has-sizes';
  hasSizesCb.type = 'checkbox';
  hasSizesCb.style.cssText = 'width:18px;height:18px;cursor:pointer;';
  const hasSizesLbl = document.createElement('label');
  hasSizesLbl.htmlFor = 'inv-has-sizes';
  hasSizesLbl.style.cssText = 'font-size:0.9rem;font-weight:500;color:var(--text-primary);cursor:pointer;';
  hasSizesLbl.textContent = 'Has sizes?';
  hasSizesWrap.appendChild(hasSizesCb);
  hasSizesWrap.appendChild(hasSizesLbl);
  form.appendChild(hasSizesWrap);

  // 8. Qty
  const qtyWrap = document.createElement('div');
  qtyWrap.style.cssText = 'margin-bottom:14px;';
  const qtyLbl = document.createElement('label');
  qtyLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  qtyLbl.textContent = 'Quantity (stock)';
  const qtyInput = document.createElement('input');
  qtyInput.id = 'inv-qty';
  qtyInput.type = 'number';
  qtyInput.min = '0';
  qtyInput.style.cssText = _inputStyle();
  qtyInput.addEventListener('focus', () => { qtyInput.style.borderColor = 'var(--theme-color)'; });
  qtyInput.addEventListener('blur',  () => { qtyInput.style.borderColor = 'var(--border)'; });
  qtyWrap.appendChild(qtyLbl);
  qtyWrap.appendChild(qtyInput);

  const sellingGstPct  = _gstConfig.sellingGstPct;
  const purchaseGstPct = _gstConfig.purchaseGstPct;

  // Restock Assistant (Edit mode — requires cost_price.view because it computes WAC)
  let restockBox = null;
  let restockBtn = null;
  let addQtyEl = null;
  let batchCostEl = null;
  let restockGstCb = null;
  let restockGstPreview = null;
  let previewEl = null;
  let applyBtn = null;
  let logBatchCb = null;
  let restockBatchWrap = null;
  let restockBatchSelect = null;
  let restockQuickBatchBtn = null;
  let restockQueuedNote = null;
  let _populateRestockBatches = null;
  let pendingRestock = null;

  if (item && canSeeCost) {
    restockBtn = document.createElement('button');
    restockBtn.type = 'button';
    restockBtn.className = 'btn btn-secondary btn-sm';
    restockBtn.style.cssText = 'margin-top:8px;font-size:0.8rem;display:inline-flex;align-items:center;gap:6px;cursor:pointer;';
    restockBtn.innerHTML = '<span>📦</span> <span>+ Restock Assistant</span>';

    restockBox = document.createElement('div');
    restockBox.style.cssText = 'display:none;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:12px;margin-top:8px;';
    restockBox.innerHTML = `
      <div style="font-size:0.82rem;font-weight:600;color:var(--text-primary);margin-bottom:8px;">📦 Restock & Moving Weighted Average Cost (WAC)</div>
      <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px;">
        <div>
          <label style="font-size:0.75rem;color:var(--text-secondary);display:block;margin-bottom:4px;">Added Qty (+)</label>
          <input id="restock-add-qty" type="number" min="1" placeholder="e.g. 5" style="${_inputStyle('height:36px;font-size:0.85rem;')}" />
        </div>
        <div>
          <label style="font-size:0.75rem;color:var(--text-secondary);display:block;margin-bottom:4px;">Batch Cost Price (₹)</label>
          <input id="restock-batch-cost" type="number" min="0" step="0.01" placeholder="e.g. 110" style="${_inputStyle('height:36px;font-size:0.85rem;')}" />
          <label style="display:flex;align-items:center;gap:6px;margin-top:6px;font-size:0.76rem;color:var(--text-secondary);cursor:pointer;user-select:none;">
            <input type="checkbox" id="restock-gst-cb" style="width:14px;height:14px;accent-color:var(--theme-color);cursor:pointer;" />
            <span>Add GST (+${purchaseGstPct}%)</span>
          </label>
          <div id="restock-gst-preview" style="font-size:0.72rem;color:var(--text-muted);margin-top:2px;display:none;"></div>
        </div>
      </div>
      <div id="restock-preview-text" style="font-size:0.75rem;color:var(--text-muted);margin-top:8px;line-height:1.4;">
        Enter incoming restock quantity and batch unit cost to compute blended cost.
      </div>
      <label style="display:flex;align-items:center;gap:6px;margin-top:8px;font-size:0.78rem;color:var(--text-secondary);cursor:pointer;">
        <input type="checkbox" id="restock-log-batch" checked style="accent-color:var(--theme-color);" />
        Log restock to purchase batch
      </label>
      <div id="restock-batch-picker-wrap" style="margin-top:6px;">
        <label style="font-size:0.74rem;color:var(--text-secondary);display:block;margin-bottom:4px;">Restock Into Batch</label>
        <div style="display:flex;gap:6px;align-items:center;">
          <select id="restock-batch-select" style="${_inputStyle('height:34px;font-size:0.82rem;flex:1;padding:0 8px;')}"></select>
          <button type="button" id="restock-quick-batch-btn" class="btn btn-secondary btn-sm" style="height:34px;white-space:nowrap;flex-shrink:0;font-size:0.76rem;">+ New</button>
        </div>
      </div>
      <button type="button" id="btn-apply-restock" class="btn btn-primary btn-sm" style="margin-top:8px;width:100%;height:34px;font-size:0.8rem;" disabled>
        Apply Restock
      </button>
    `;

    addQtyEl = restockBox.querySelector('#restock-add-qty');
    batchCostEl = restockBox.querySelector('#restock-batch-cost');
    restockGstCb = restockBox.querySelector('#restock-gst-cb');
    restockGstPreview = restockBox.querySelector('#restock-gst-preview');
    previewEl = restockBox.querySelector('#restock-preview-text');
    logBatchCb = restockBox.querySelector('#restock-log-batch');
    restockBatchWrap = restockBox.querySelector('#restock-batch-picker-wrap');
    restockBatchSelect = restockBox.querySelector('#restock-batch-select');
    restockQuickBatchBtn = restockBox.querySelector('#restock-quick-batch-btn');
    applyBtn = restockBox.querySelector('#btn-apply-restock');

    restockQueuedNote = document.createElement('div');
    restockQueuedNote.style.cssText = 'display:none;font-size:0.76rem;color:var(--success);margin-top:6px;font-weight:500;';

    qtyWrap.appendChild(restockBtn);
    qtyWrap.appendChild(restockQueuedNote);
    qtyWrap.appendChild(restockBox);
  }
  form.appendChild(qtyWrap);

  // 9. Phase-13 Sizes section
  const sizesSection = document.createElement('div');
  sizesSection.style.cssText = 'margin-bottom:14px;display:none;';
  const sizesLbl = document.createElement('label');
  sizesLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:8px;';
  sizesLbl.textContent = 'Size Variants';
  const sizesList = document.createElement('div');
  const addSizeBtn = document.createElement('button');
  addSizeBtn.type = 'button';
  addSizeBtn.textContent = '+ Add size';
  addSizeBtn.className = 'btn btn-secondary btn-sm';
  addSizeBtn.style.cssText = 'margin-top:8px;';
  addSizeBtn.addEventListener('click', () => _appendSizeRow(sizesList, {}));
  sizesSection.appendChild(sizesLbl);
  sizesSection.appendChild(sizesList);
  sizesSection.appendChild(addSizeBtn);
  form.appendChild(sizesSection);

  // 10. Selling Price & Purchase Cost (Side by Side when cost_price.view enabled)
  const priceGridWrap = document.createElement('div');
  priceGridWrap.style.cssText = canSeeCost
    ? 'display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:6px;'
    : 'display:grid;grid-template-columns:1fr;gap:12px;margin-bottom:14px;';

  const priceCol = document.createElement('div');
  const priceLbl = document.createElement('label');
  priceLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  priceLbl.textContent = 'Selling Price';
  const priceInput = document.createElement('input');
  priceInput.id = 'inv-price';
  priceInput.type = 'number';
  priceInput.min = '0.01';
  priceInput.step = '0.01';
  priceInput.style.cssText = _inputStyle();
  priceInput.addEventListener('focus', () => { priceInput.style.borderColor = 'var(--theme-color)'; });
  priceInput.addEventListener('blur',  () => { priceInput.style.borderColor = 'var(--border)'; });
  const sellingGstWrap = document.createElement('label');
  sellingGstWrap.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px;font-size:0.78rem;color:var(--text-secondary);cursor:pointer;user-select:none;';
  const sellingGstCb = document.createElement('input');
  sellingGstCb.id = 'inv-selling-gst-cb';
  sellingGstCb.type = 'checkbox';
  sellingGstCb.style.cssText = 'width:15px;height:15px;accent-color:var(--theme-color);cursor:pointer;';
  const sellingGstLbl = document.createElement('span');
  sellingGstLbl.textContent = `Add GST (+${sellingGstPct}%)`;
  sellingGstWrap.appendChild(sellingGstCb);
  sellingGstWrap.appendChild(sellingGstLbl);
  const sellingGstPreview = document.createElement('div');
  sellingGstPreview.id = 'inv-selling-gst-preview';
  sellingGstPreview.style.cssText = 'font-size:0.73rem;color:var(--text-muted);margin-top:3px;display:none;';
  priceCol.appendChild(priceLbl);
  priceCol.appendChild(priceInput);
  priceCol.appendChild(sellingGstWrap);
  priceCol.appendChild(sellingGstPreview);

  const costCol = document.createElement('div');
  const costLbl = document.createElement('label');
  costLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  costLbl.textContent = 'Purchase Cost (₹)';
  const costInput = document.createElement('input');
  costInput.id = 'inv-purchase-price';
  costInput.type = 'number';
  costInput.min = '0';
  costInput.step = '0.01';
  costInput.placeholder = '0.00';
  costInput.style.cssText = _inputStyle();
  costInput.addEventListener('focus', () => { costInput.style.borderColor = 'var(--theme-color)'; });
  costInput.addEventListener('blur',  () => { costInput.style.borderColor = 'var(--border)'; });
  const purchaseGstWrap = document.createElement('label');
  purchaseGstWrap.style.cssText = 'display:flex;align-items:center;gap:6px;margin-top:6px;font-size:0.78rem;color:var(--text-secondary);cursor:pointer;user-select:none;';
  const purchaseGstCb = document.createElement('input');
  purchaseGstCb.id = 'inv-purchase-gst-cb';
  purchaseGstCb.type = 'checkbox';
  purchaseGstCb.style.cssText = 'width:15px;height:15px;accent-color:var(--theme-color);cursor:pointer;';
  const purchaseGstLbl = document.createElement('span');
  purchaseGstLbl.textContent = `Add GST (+${purchaseGstPct}%)`;
  purchaseGstWrap.appendChild(purchaseGstCb);
  purchaseGstWrap.appendChild(purchaseGstLbl);
  const purchaseGstPreview = document.createElement('div');
  purchaseGstPreview.id = 'inv-purchase-gst-preview';
  purchaseGstPreview.style.cssText = 'font-size:0.73rem;color:var(--text-muted);margin-top:3px;display:none;';
  costCol.appendChild(costLbl);
  costCol.appendChild(costInput);
  costCol.appendChild(purchaseGstWrap);
  costCol.appendChild(purchaseGstPreview);

  if (canSeeCost) priceGridWrap.appendChild(costCol);
  priceGridWrap.appendChild(priceCol);
  form.appendChild(priceGridWrap);

  const marginBadge = document.createElement('div');
  marginBadge.id = 'inv-margin-badge';
  marginBadge.style.cssText = 'font-size:0.78rem;font-weight:600;padding:4px 8px;border-radius:6px;margin-bottom:14px;display:none;';
  if (canSeeCost) form.appendChild(marginBadge);

  const _getEffectiveSellingPrice = () => {
    const raw = parseFloat(priceInput.value);
    if (isNaN(raw) || raw <= 0) return NaN;
    return sellingGstCb.checked ? applyGst(raw, sellingGstPct) : Math.round(raw * 100) / 100;
  };

  const _getEffectivePurchasePrice = () => {
    const raw = parseFloat(costInput.value);
    if (isNaN(raw) || raw < 0) return null;
    return purchaseGstCb.checked ? applyGst(raw, purchaseGstPct) : Math.round(raw * 100) / 100;
  };

  const updateGstPreviews = () => {
    const rawSp = parseFloat(priceInput.value);
    if (sellingGstCb.checked) {
      sellingGstPreview.style.display = 'block';
      if (!isNaN(rawSp) && rawSp > 0) {
        const finalSp = applyGst(rawSp, sellingGstPct);
        sellingGstPreview.textContent = `Final: ${CURRENCY}${finalSp.toFixed(2)} (incl. ${sellingGstPct}% GST)`;
      } else {
        sellingGstPreview.textContent = `Enter selling price to see +${sellingGstPct}% GST total`;
      }
    } else {
      sellingGstPreview.style.display = 'none';
    }

    const rawPp = parseFloat(costInput.value);
    if (purchaseGstCb.checked) {
      purchaseGstPreview.style.display = 'block';
      if (!isNaN(rawPp) && rawPp >= 0) {
        const finalPp = applyGst(rawPp, purchaseGstPct);
        purchaseGstPreview.textContent = `Final: ${CURRENCY}${finalPp.toFixed(2)} (incl. ${purchaseGstPct}% GST)`;
      } else {
        purchaseGstPreview.textContent = `Enter purchase cost to see +${purchaseGstPct}% GST total`;
      }
    } else {
      purchaseGstPreview.style.display = 'none';
    }
  };

  const updateMarginPreview = () => {
    updateGstPreviews();
    if (!canSeeCost) return;
    const sp = _getEffectiveSellingPrice();
    const pp = _getEffectivePurchasePrice();
    if (sp > 0 && pp != null && pp >= 0) {
      const { profit, marginPct } = calculateUnitMargin(sp, pp);
      const isPositive = profit >= 0;
      marginBadge.style.display = 'inline-block';
      marginBadge.style.color = isPositive ? 'var(--success)' : 'var(--danger)';
      marginBadge.style.background = isPositive ? 'rgba(16,185,129,0.1)' : 'rgba(239,68,68,0.1)';
      marginBadge.textContent = `Margin: ${marginPct}% (Profit: ${CURRENCY}${profit.toFixed(2)}/pc)`;
    } else {
      marginBadge.style.display = 'none';
    }
  };
  priceInput.addEventListener('input', updateMarginPreview);
  costInput.addEventListener('input', updateMarginPreview);
  sellingGstCb.addEventListener('change', updateMarginPreview);
  purchaseGstCb.addEventListener('change', updateMarginPreview);

  if (item && restockBox) {
    _populateRestockBatches = (preferredId) => {
      if (!restockBatchSelect) return;
      const openBatches = _batches.filter(b => b.status !== 'sold_out');
      const optionsHtml = `<option value="__new__">+ New batch for today (Restock: ${escapeHtml(item.name)})</option>` +
        openBatches.map(b => {
          const lbl = b.label ? `${b.label} (${b.date || ''})` : `${b.batch_id || b.id} (${b.date || ''})`;
          return `<option value="${escapeHtml(b.id)}">${escapeHtml(lbl)}</option>`;
        }).join('');
      restockBatchSelect.innerHTML = optionsHtml;

      const target = preferredId !== undefined ? preferredId : (item.batch_id || '');
      if (target && openBatches.some(b => b.id === target)) {
        restockBatchSelect.value = target;
      } else {
        restockBatchSelect.value = '__new__';
      }
    };
    _populateRestockBatches(item.batch_id || '');

    logBatchCb.addEventListener('change', () => {
      if (restockBatchWrap) {
        restockBatchWrap.style.display = logBatchCb.checked ? 'block' : 'none';
      }
    });

    restockQuickBatchBtn?.addEventListener('click', () => {
      _showQuickBatchModal((created) => {
        _populateRestockBatches(created.id);
        _populateBatchOptions?.(batchSelect?.value || created.id);
      });
    });

    const _getEffectiveRestockCost = () => {
      const raw = parseFloat(batchCostEl.value);
      if (isNaN(raw) || raw < 0) return NaN;
      return restockGstCb?.checked ? applyGst(raw, purchaseGstPct) : Math.round(raw * 100) / 100;
    };

    const updateRestockCalc = () => {
      const addQ = parseInt(addQtyEl.value, 10);
      const rawAddC = parseFloat(batchCostEl.value);
      const addC = _getEffectiveRestockCost();
      const curQ = parseInt(qtyInput.value, 10) || 0;
      const curC = _getEffectivePurchasePrice() || 0;

      if (restockGstPreview) {
        if (restockGstCb?.checked && !isNaN(rawAddC) && rawAddC >= 0) {
          restockGstPreview.style.display = 'block';
          restockGstPreview.textContent = `Final: ${CURRENCY}${addC.toFixed(2)} (incl. ${purchaseGstPct}% GST)`;
        } else {
          restockGstPreview.style.display = 'none';
        }
      }

      if (addQ > 0 && !isNaN(addC) && addC >= 0) {
        const newCost = computeWAC(curQ, curC, addQ, addC);
        const newStock = curQ + addQ;
        previewEl.innerHTML = `Current: <strong>${curQ}</strong> @ ${CURRENCY}${curC.toFixed(2)} + Adding: <strong>${addQ}</strong> @ ${CURRENCY}${addC.toFixed(2)} &rarr; Result: <strong>${newStock}</strong> @ <strong>${CURRENCY}${newCost.toFixed(2)}</strong>`;
        applyBtn.disabled = false;
      } else {
        previewEl.textContent = 'Enter incoming restock quantity and batch unit cost to compute blended cost.';
        applyBtn.disabled = true;
      }
    };

    addQtyEl.addEventListener('input', updateRestockCalc);
    batchCostEl.addEventListener('input', updateRestockCalc);
    restockGstCb?.addEventListener('change', updateRestockCalc);

    applyBtn.addEventListener('click', () => {
      const addQ = parseInt(addQtyEl.value, 10);
      const addC = _getEffectiveRestockCost();
      const curQ = parseInt(qtyInput.value, 10) || 0;
      const curC = _getEffectivePurchasePrice() || 0;
      if (addQ > 0 && !isNaN(addC) && addC >= 0) {
        const newCost = computeWAC(curQ, curC, addQ, addC);
        const newStock = curQ + addQ;
        qtyInput.value = newStock;
        costInput.value = newCost;
        purchaseGstCb.checked = false;
        updateMarginPreview();
        if (logBatchCb?.checked) {
          const targetBatchId = restockBatchSelect?.value || '__new__';
          pendingRestock = { qty: addQ, unit_cost: addC, targetBatchId };
          const selectedLbl = restockBatchSelect?.selectedOptions?.[0]?.textContent || 'New batch';
          if (restockQueuedNote) {
            restockQueuedNote.style.display = 'block';
            restockQueuedNote.textContent = `Queued restock: +${addQ} @ ${CURRENCY}${addC.toFixed(2)} → ${selectedLbl} (click Save to apply)`;
          }
        } else {
          pendingRestock = null;
          if (restockQueuedNote) restockQueuedNote.style.display = 'none';
        }
        restockBox.style.display = 'none';
        restockBtn.innerHTML = '<span>📦</span> <span>+ Restock Assistant</span>';
        addQtyEl.value = '';
        batchCostEl.value = '';
        if (restockGstCb) restockGstCb.checked = false;
        if (restockGstPreview) restockGstPreview.style.display = 'none';
        applyBtn.disabled = true;
      }
    });

    restockBtn.addEventListener('click', () => {
      const isOpen = restockBox.style.display !== 'none';
      restockBox.style.display = isOpen ? 'none' : 'block';
      restockBtn.innerHTML = isOpen ? '<span>📦</span> <span>+ Restock Assistant</span>' : '✕ Hide Restock Assistant';
      if (!isOpen) updateRestockCalc();
    });
  }

  // 11. Threshold
  const threshWrap = document.createElement('div');
  threshWrap.style.cssText = 'margin-bottom:14px;';
  const threshLbl = document.createElement('label');
  threshLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  threshLbl.textContent = 'Low-stock threshold';
  const threshInput = document.createElement('input');
  threshInput.id = 'inv-threshold';
  threshInput.type = 'number';
  threshInput.min = '0';
  threshInput.style.cssText = _inputStyle();
  threshInput.addEventListener('focus', () => { threshInput.style.borderColor = 'var(--theme-color)'; });
  threshInput.addEventListener('blur',  () => { threshInput.style.borderColor = 'var(--border)'; });
  threshWrap.appendChild(threshLbl);
  threshWrap.appendChild(threshInput);
  form.appendChild(threshWrap);

  // 11b. Batch Assignment
  const batchWrap = document.createElement('div');
  batchWrap.style.cssText = 'margin-bottom:14px;';
  const batchLbl = document.createElement('label');
  batchLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  batchLbl.textContent = 'Purchase Batch';
  const batchRow = document.createElement('div');
  batchRow.style.cssText = 'display:flex;gap:8px;align-items:center;';
  const batchSelect = document.createElement('select');
  batchSelect.id = 'inv-batch';
  batchSelect.style.cssText = _inputStyle('flex:1;');

  const _populateBatchOptions = (selectedId) => {
    const openBatches = _batches.filter(b => b.status !== 'sold_out');
    const list = openBatches.length > 0 ? openBatches : _batches;
    batchSelect.innerHTML = `<option value="">No Batch (Assign later)</option>` +
      list.map(b => {
        const lbl = b.label ? `${b.label} (${b.date || ''})` : `${b.batch_id || b.id} (${b.date || ''})`;
        return `<option value="${escapeHtml(b.id)}">${escapeHtml(lbl)}</option>`;
      }).join('');
    if (selectedId && list.some(b => b.id === selectedId)) {
      batchSelect.value = selectedId;
    } else if (!item && list.length > 0 && selectedId === undefined) {
      batchSelect.value = list[0].id; // default to latest batch when adding new item
    } else {
      batchSelect.value = '';
    }
  };
  _populateBatchOptions(item ? (item.batch_id || '') : undefined);

  const quickBatchBtn = document.createElement('button');
  quickBatchBtn.type = 'button';
  quickBatchBtn.className = 'btn btn-secondary btn-sm';
  quickBatchBtn.style.cssText = 'height:44px;white-space:nowrap;flex-shrink:0;';
  quickBatchBtn.textContent = '+ New Batch';
  quickBatchBtn.addEventListener('click', () => {
    _showQuickBatchModal((created) => {
      _populateBatchOptions(created.id);
    });
  });

  batchRow.appendChild(batchSelect);
  batchRow.appendChild(quickBatchBtn);
  batchWrap.appendChild(batchLbl);
  batchWrap.appendChild(batchRow);
  if (canBatches) form.appendChild(batchWrap);

  // 11c. Read-only Stock by Batch breakdown (Edit mode)
  if (item && canBatches) {
    const breakdownBox = document.createElement('div');
    breakdownBox.style.cssText = 'margin-bottom:14px;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:10px 12px;';
    const breakdownHdr = document.createElement('div');
    breakdownHdr.style.cssText = 'font-size:0.8rem;font-weight:600;color:var(--text-primary);margin-bottom:8px;';
    breakdownHdr.textContent = '📦 Stock by Batch';
    breakdownBox.appendChild(breakdownHdr);
    breakdownBox.appendChild(_buildBatchBreakdownEl(item));
    form.appendChild(breakdownBox);
  }

  // 12. Type (with datalist)
  const typeWrap = document.createElement('div');
  typeWrap.style.cssText = 'margin-bottom:14px;';
  const typeLbl = document.createElement('label');
  typeLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  typeLbl.textContent = 'Type';
  const typeInput = document.createElement('input');
  typeInput.id = 'inv-type';
  typeInput.type = 'text';
  typeInput.placeholder = 'e.g. Doors, Windows, Hardware';
  typeInput.style.cssText = _inputStyle();
  if (item) typeInput.value = item.type ?? '';
  typeInput.addEventListener('focus', () => { typeInput.style.borderColor = 'var(--theme-color)'; });
  typeInput.addEventListener('blur',  () => { typeInput.style.borderColor = 'var(--border)'; });
  const typeListId = 'inv-type-list-' + Date.now();
  const typeDatalist = document.createElement('datalist');
  typeDatalist.id = typeListId;
  typeInput.setAttribute('list', typeListId);
  [...new Set(_items.map(it => it.type || '').filter(Boolean))].sort()
    .forEach(v => { const opt = document.createElement('option'); opt.value = v; typeDatalist.appendChild(opt); });
  typeWrap.appendChild(typeLbl);
  typeWrap.appendChild(typeInput);
  typeWrap.appendChild(typeDatalist);
  form.appendChild(typeWrap);

  // 13. Flat Color (hidden when Has Colors checked)
  const colorWrap = document.createElement('div');
  colorWrap.style.cssText = 'margin-bottom:14px;';
  const colorLbl = document.createElement('label');
  colorLbl.style.cssText = 'display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;';
  colorLbl.textContent = 'Color';
  const colorInput = document.createElement('input');
  colorInput.id = 'inv-color';
  colorInput.type = 'text';
  colorInput.placeholder = 'e.g. White, Grey';
  colorInput.style.cssText = _inputStyle();
  if (item) colorInput.value = item.color ?? '';
  colorInput.addEventListener('focus', () => { colorInput.style.borderColor = 'var(--theme-color)'; });
  colorInput.addEventListener('blur',  () => { colorInput.style.borderColor = 'var(--border)'; });
  colorWrap.appendChild(colorLbl);
  colorWrap.appendChild(colorInput);
  form.appendChild(colorWrap);

  const errEl = document.createElement('p');
  errEl.style.cssText = 'color:var(--danger);font-size:0.85rem;margin:8px 0 0;display:none;';
  form.appendChild(errEl);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = 'Save';
  saveBtn.className = 'btn btn-primary btn-full';
  saveBtn.style.marginTop = '16px';
  form.appendChild(saveBtn);

  if (onDelete) {
    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.textContent = 'Delete';
    delBtn.className = 'btn btn-danger btn-full';
    delBtn.style.marginTop = '8px';
    const confirmRow = document.createElement('div');
    confirmRow.style.cssText = 'margin-top:8px;display:none;text-align:center;font-size:0.9rem;';
    confirmRow.innerHTML = 'Are you sure? <button id="confirm-del" class="btn btn-danger" style="margin:0 6px;padding:6px 16px;">Yes, delete</button><button id="cancel-del" class="btn btn-secondary" style="padding:6px 16px;">Cancel</button>';
    delBtn.addEventListener('click', () => { delBtn.style.display = 'none'; confirmRow.style.display = 'block'; });
    confirmRow.querySelector('#cancel-del').addEventListener('click', () => { confirmRow.style.display = 'none'; delBtn.style.display = ''; });
    confirmRow.querySelector('#confirm-del').addEventListener('click', async () => {
      try { await onDelete(); _close(true); }
      catch (err) { errEl.textContent = err.message; errEl.style.display = 'block'; confirmRow.style.display = 'none'; delBtn.style.display = ''; }
    });
    form.appendChild(delBtn);
    form.appendChild(confirmRow);
  }

  // Phase-13 unit-type state machine
  let _unitType = 'pieces';
  const syncSizes = () => {
    if (hasSizesCb.checked) { sizesSection.style.display = ''; qtyWrap.style.display = 'none'; }
    else                    { sizesSection.style.display = 'none'; qtyWrap.style.display = ''; }
  };
  const setUnitType = type => {
    _unitType = type;
    if (type === 'pieces') {
      btnPieces.classList.add('active');
      btnOther.classList.remove('active');
      customUnitInput.style.display = 'none';
      if (!hasColorsCb.checked) hasSizesWrap.style.display = 'flex';
    } else {
      btnOther.classList.add('active');
      btnPieces.classList.remove('active');
      customUnitInput.style.display = '';
      hasSizesWrap.style.display = 'none';
      hasSizesCb.checked = false;
      sizesSection.style.display = 'none';
      qtyWrap.style.display = '';
    }
  };
  btnPieces.addEventListener('click', () => setUnitType('pieces'));
  btnOther.addEventListener('click',  () => setUnitType('other'));
  hasSizesCb.addEventListener('change', syncSizes);

  // Color-variant mode sync
  const syncColorVariantMode = () => {
    const isColors = hasColorsCb.checked;
    const isSizes  = hasSizesVariantCb.checked;
    hasSizesVariantCb.disabled = !isColors;
    hasSizesVariantLbl.style.color = isColors ? 'var(--text-primary)' : 'var(--text-muted)';
    if (!isColors) hasSizesVariantCb.checked = false;
    colorVariantSection.style.display = isColors ? '' : 'none';
    colorWrap.style.display           = isColors ? 'none' : '';
    if (isColors) {
      qtyWrap.style.display      = 'none';
      sizesSection.style.display = 'none';
      hasSizesWrap.style.display = 'none';
    } else {
      syncSizes();
      hasSizesWrap.style.display = (_unitType === 'pieces') ? 'flex' : 'none';
    }
    colorRowsList.querySelectorAll('.inv-color-row').forEach(row => {
      const sub   = row.querySelector('.inv-color-sizes-sub');
      const qtyEl = row.querySelector('.inv-color-qty-input');
      if (sub)   sub.style.display   = (isColors && isSizes) ? '' : 'none';
      if (qtyEl) qtyEl.style.display = (isColors && isSizes) ? 'none' : '';
    });
  };
  hasColorsCb.addEventListener('change', syncColorVariantMode);
  hasSizesVariantCb.addEventListener('change', syncColorVariantMode);

  // Pre-populate (edit mode)
  if (item) {
    const ut = item.unitType ?? 'other';
    setUnitType(ut);
    if (ut === 'other') customUnitInput.value = item.unit ?? '';
    if (item.has_colors && item.variants) {
      hasColorsCb.checked = true;
      hasSizesVariantCb.disabled = false;
      hasSizesVariantLbl.style.color = 'var(--text-primary)';
      if (item.has_sizes) hasSizesVariantCb.checked = true;
      syncColorVariantMode();
      if (item.has_sizes) {
        const colorGroups = {};
        item.variants.forEach(v => {
          if (!colorGroups[v.color]) colorGroups[v.color] = [];
          colorGroups[v.color].push({ size: v.size, qty: v.qty });
        });
        Object.entries(colorGroups).forEach(([color, sizes]) => {
          _appendColorRow(colorRowsList, { color, qty: 0, sizes }, true);
        });
      } else {
        item.variants.forEach(v => _appendColorRow(colorRowsList, { color: v.color, qty: v.qty }, false));
      }
    } else if (item.hasSizes) {
      hasSizesCb.checked = true;
      syncSizes();
      if (item.sizes) Object.values(item.sizes).forEach(s => _appendSizeRow(sizesList, s));
    } else {
      qtyInput.value = item.stock ?? 0;
    }
    if (item.selling_gst_applied && item.selling_base_price != null) {
      priceInput.value = item.selling_base_price;
      sellingGstCb.checked = true;
    } else {
      priceInput.value = item.price ?? '';
    }
    if (item.purchase_gst_applied && item.purchase_base_price != null) {
      costInput.value = item.purchase_base_price;
      purchaseGstCb.checked = true;
    } else if (item.purchase_price != null) {
      costInput.value = item.purchase_price;
    }
    updateMarginPreview();
    threshInput.value = item.threshold ?? 5;
  } else {
    setUnitType('pieces');
    threshInput.value = 5;
  }

  // Save handler
  saveBtn.addEventListener('click', async () => {
    errEl.style.display = 'none';
    const name      = nameInput.value.trim();
    const rawPrice  = parseFloat(priceInput.value);
    const price     = _getEffectiveSellingPrice();
    const threshold = parseInt(threshInput.value, 10);
    if (!item && !name)                    { errEl.textContent = 'Name is required.';             errEl.style.display = 'block'; return; }
    if (!(price > 0))                      { errEl.textContent = 'Price must be greater than 0.'; errEl.style.display = 'block'; return; }
    if (isNaN(threshold) || threshold < 0) { errEl.textContent = 'Threshold must be 0 or more.'; errEl.style.display = 'block'; return; }

    const barcode = form.querySelector('#inv-barcode')?.value.trim() || null;
    const rawCost = parseFloat(form.querySelector('#inv-purchase-price')?.value);
    const purchase_price = canSeeCost
      ? _getEffectivePurchasePrice()
      : (item?.purchase_price ?? null);
    const selling_gst_applied  = sellingGstCb.checked;
    const selling_gst_pct      = selling_gst_applied ? sellingGstPct : 0;
    const selling_base_price   = selling_gst_applied ? Math.round(rawPrice * 100) / 100 : null;
    const purchase_gst_applied = canSeeCost
      ? Boolean(purchaseGstCb.checked && purchase_price != null)
      : Boolean(item?.purchase_gst_applied);
    const purchase_gst_pct     = canSeeCost
      ? (purchase_gst_applied ? purchaseGstPct : 0)
      : (item?.purchase_gst_pct ?? 0);
    const purchase_base_price  = canSeeCost
      ? (purchase_gst_applied ? Math.round(rawCost * 100) / 100 : null)
      : (item?.purchase_base_price ?? null);

    if (barcode && isBarcodeDuplicate(_items, barcode, item?.id)) {
      errEl.textContent = `Duplicate barcode: "${barcode}" is already assigned to another item.`;
      errEl.style.display = 'block';
      return;
    }

    const hasColors       = hasColorsCb.checked;
    const hasSizesVariant = hasSizesVariantCb.checked;
    let unit, stock, hasSizes, sizes, variants = null;

    if (hasColors) {
      unit     = 'pcs';
      hasSizes = false;
      const colorRows = colorRowsList.querySelectorAll('.inv-color-row');
      if (!colorRows.length) { errEl.textContent = 'Add at least one color variant.'; errEl.style.display = 'block'; return; }
      variants = [];
      if (hasSizesVariant) {
        for (const colorRow of colorRows) {
          const colorName = colorRow.querySelector('.inv-color-name-input').value.trim();
          if (!colorName) { errEl.textContent = 'Each color row must have a color name.'; errEl.style.display = 'block'; return; }
          const sizeSubRows = colorRow.querySelectorAll('.inv-size-sub-row');
          if (!sizeSubRows.length) { errEl.textContent = `Color "${colorName}" must have at least one size.`; errEl.style.display = 'block'; return; }
          for (const sizeRow of sizeSubRows) {
            const sizeName = sizeRow.querySelector('.inv-size-sub-label').value.trim();
            const sizeQty  = parseInt(sizeRow.querySelector('.inv-size-sub-qty').value, 10);
            if (!sizeName)                      { errEl.textContent = 'Each size must have a label.'; errEl.style.display = 'block'; return; }
            if (isNaN(sizeQty) || sizeQty < 0) { errEl.textContent = 'Size qty must be 0 or more.'; errEl.style.display = 'block'; return; }
            variants.push({ color: colorName, size: sizeName, qty: sizeQty });
          }
        }
      } else {
        for (const colorRow of colorRows) {
          const colorName = colorRow.querySelector('.inv-color-name-input').value.trim();
          const colorQty  = parseInt(colorRow.querySelector('.inv-color-qty-input').value, 10);
          if (!colorName)                      { errEl.textContent = 'Each color row must have a color name.'; errEl.style.display = 'block'; return; }
          if (isNaN(colorQty) || colorQty < 0) { errEl.textContent = 'Color qty must be 0 or more.'; errEl.style.display = 'block'; return; }
          variants.push({ color: colorName, qty: colorQty });
        }
      }
      stock = variants.reduce((s, v) => s + v.qty, 0);
    } else if (_unitType === 'pieces') {
      unit     = 'pcs';
      hasSizes = hasSizesCb.checked;
      if (hasSizes) {
        const rows = sizesList.querySelectorAll('.size-row');
        if (!rows.length) { errEl.textContent = 'Add at least one size variant.'; errEl.style.display = 'block'; return; }
        sizes = {};
        for (const row of rows) {
          const lbl  = row.querySelector('.size-label-input').value.trim();
          const col  = row.querySelector('.size-color-input').value.trim();
          const wid  = row.querySelector('.size-width-input').value.trim();
          const ps   = row.querySelector('.size-psi-input').value.trim();
          const stk  = parseInt(row.querySelector('.size-stock-input').value, 10);
          if (!lbl)                   { errEl.textContent = 'Each size must have a label.';   errEl.style.display = 'block'; return; }
          if (isNaN(stk) || stk < 0) { errEl.textContent = 'Size stock must be 0 or more.'; errEl.style.display = 'block'; return; }
          const key = _sizeKey(lbl, col);
          if (sizes[key])             { errEl.textContent = `Duplicate size/color combo: "${lbl}${col ? ' · ' + col : ''}".`; errEl.style.display = 'block'; return; }
          sizes[key] = { label: lbl, color: col || null, width: wid || null, psi: ps || null, stock: stk };
        }
        stock = 0;
      } else {
        stock = parseInt(qtyInput.value, 10);
        if (isNaN(stock) || stock < 0) { errEl.textContent = 'Quantity must be 0 or more.'; errEl.style.display = 'block'; return; }
      }
    } else {
      unit = customUnitInput.value.trim();
      if (!unit) { errEl.textContent = 'Unit is required.'; errEl.style.display = 'block'; return; }
      stock    = parseInt(qtyInput.value, 10);
      hasSizes = false;
      if (isNaN(stock) || stock < 0) { errEl.textContent = 'Quantity must be 0 or more.'; errEl.style.display = 'block'; return; }
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';
    const type  = form.querySelector('#inv-type')?.value.trim()  ?? '';
    const brand = form.querySelector('#inv-brand')?.value.trim() ?? '';
    const color = form.querySelector('#inv-color')?.value.trim() ?? '';
    try {
      await onSave({
        name: item ? item.name : name,
        unitType: _unitType, unit, price, stock, threshold,
        hasSizes, sizes, type, brand, color,
        has_colors: hasColors, has_sizes: hasSizesVariant,
        variants,
        barcode,
        purchase_price,
        selling_gst_applied,
        selling_gst_pct,
        selling_base_price,
        purchase_gst_applied,
        purchase_gst_pct,
        purchase_base_price,
        costing_method: 'wac',
        pendingRestock,
        batch_id: canBatches ? (batchSelect.value || null) : (item?.batch_id || null)
      });
      _close(true);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  sheet.appendChild(form);
}

// ── Add Modal ─────────────────────────────────────────────────
function _showAddModal(container) {
  _showPieceModal(
    container, 'Add Item', null,
    async ({ name, unitType, unit, price, stock, threshold, hasSizes, sizes, type, brand, color, has_colors, has_sizes, variants, barcode, purchase_price, selling_gst_applied, selling_gst_pct, selling_base_price, purchase_gst_applied, purchase_gst_pct, purchase_base_price, costing_method, batch_id }) => {
      const docData = { name, unitType, unit, price, stock, threshold, hasSizes, type, brand, color,
        has_colors: has_colors ?? false, has_sizes: has_sizes ?? false };
      if (barcode) docData.barcode = barcode;
      if (purchase_price != null) docData.purchase_price = purchase_price;
      if (batch_id) docData.batch_id = batch_id;
      if (selling_gst_applied) {
        docData.selling_gst_applied = true;
        docData.selling_gst_pct = selling_gst_pct;
        docData.selling_base_price = selling_base_price;
      }
      if (purchase_gst_applied) {
        docData.purchase_gst_applied = true;
        docData.purchase_gst_pct = purchase_gst_pct;
        docData.purchase_base_price = purchase_base_price;
      }
      if (costing_method) docData.costing_method = costing_method;
      if (hasSizes && sizes) docData.sizes = sizes;
      if (has_colors && variants) docData.variants = variants;
      const docRef = await addDoc(collection(db, 'shops', SHOP_ID, 'inventory'), docData);

      if (batch_id && Number(stock) > 0) {
        await _appendItemsToBatch(batch_id, [{
          item_id: docRef.id,
          name,
          size_key: null,
          qty_bought: Number(stock),
          unit_cost: Number(purchase_price || 0),
          selling_price_at_purchase: Number(price || 0)
        }]);
      }
    },
    null
  );
}

// ── Edit Modal ────────────────────────────────────────────────
function _showEditModal(container, item) {
  _showPieceModal(
    container, `Edit: ${item.name}`, item,
    async ({ unitType, unit, price, stock, threshold, hasSizes, sizes, type, brand, color, has_colors, has_sizes, variants, barcode, purchase_price, selling_gst_applied, selling_gst_pct, selling_base_price, purchase_gst_applied, purchase_gst_pct, purchase_base_price, costing_method, pendingRestock, batch_id }) => {
      const updates = { unitType, unit, price, stock, threshold, hasSizes, type, brand, color,
        has_colors: has_colors ?? false, has_sizes: has_sizes ?? false,
        barcode: barcode || null,
        batch_id: batch_id || null,
        purchase_price: purchase_price != null ? purchase_price : null,
        selling_gst_applied: Boolean(selling_gst_applied),
        selling_gst_pct: selling_gst_applied ? selling_gst_pct : 0,
        selling_base_price: selling_gst_applied ? selling_base_price : null,
        purchase_gst_applied: Boolean(purchase_gst_applied),
        purchase_gst_pct: purchase_gst_applied ? purchase_gst_pct : 0,
        purchase_base_price: purchase_gst_applied ? purchase_base_price : null,
        costing_method: costing_method || 'wac'
      };
      if (hasSizes && sizes) updates.sizes = sizes;
      updates.variants = (has_colors && variants) ? variants : null;
      await updateDoc(doc(db, 'shops', SHOP_ID, 'inventory', item.id), updates);

      if (pendingRestock && pendingRestock.qty > 0) {
        const entry = {
          item_id: item.id,
          name: item.name,
          size_key: null,
          qty_bought: pendingRestock.qty,
          unit_cost: pendingRestock.unit_cost,
          selling_price_at_purchase: Number(price || 0)
        };
        const targetBatchId = pendingRestock.targetBatchId;
        if (targetBatchId && targetBatchId !== '__new__') {
          await _appendItemsToBatch(targetBatchId, [entry]);
        } else {
          const today = new Date().toISOString().slice(0, 10);
          await _createPurchaseBatch({
            date: today,
            label: `Restock: ${item.name}`,
            entries: [entry],
            skipInventoryUpdate: true
          });
        }
      } else if (batch_id && batch_id !== (item.batch_id || '') && Number(stock) > 0) {
        // Manual tagging of existing/unassigned item to a batch
        await _appendItemsToBatch(batch_id, [{
          item_id: item.id,
          name: item.name,
          size_key: null,
          qty_bought: Number(stock),
          unit_cost: Number(purchase_price || 0),
          selling_price_at_purchase: Number(price || 0)
        }]);
      }
    },
    can(_rbac, 'inventory.delete')
      ? async () => deleteDoc(doc(db, 'shops', SHOP_ID, 'inventory', item.id))
      : null
  );
}

// ── Purchase Batch Creation ───────────────────────────────────
async function _createPurchaseBatch({ date, label = '', entries = [], skipInventoryUpdate = false }) {
  const batchDate = date || new Date().toISOString().slice(0, 10);
  const batchId = `BATCH-${batchDate.replace(/-/g, '')}-${Date.now().toString(36).slice(-4).toUpperCase()}`;

  const batchItems = entries.map(e => {
    const qty = Number(e.qty_bought || 0);
    const unitCost = Math.round(Number(e.unit_cost || 0) * 100) / 100;
    const lineCost = Math.round(qty * unitCost * 100) / 100;
    return {
      item_id: e.item_id,
      name: e.name,
      size_key: e.size_key || null,
      qty_bought: qty,
      qty_sold: 0,
      qty_remaining: qty,
      unit_cost: unitCost,
      line_cost: lineCost,
      selling_price_at_purchase: Math.round(Number(e.selling_price_at_purchase || 0) * 100) / 100,
      realized_revenue: 0,
      realized_profit: 0
    };
  });

  const totals = computeBatchTotals(batchItems);
  const wb = writeBatch(db);

  wb.set(doc(db, 'shops', SHOP_ID, 'batches', batchId), {
    batch_id: batchId,
    date: batchDate,
    label: label.trim(),
    status: 'open',
    total_cost: totals.total_cost,
    projected_revenue: totals.projected_revenue,
    projected_profit: totals.projected_profit,
    realized_revenue: 0,
    realized_cogs: 0,
    realized_profit: 0,
    total_qty: totals.total_qty,
    sold_qty: 0,
    items: batchItems,
    created_by: auth.currentUser?.email ?? null,
    created_at: serverTimestamp(),
    updated_at: serverTimestamp()
  });

  if (!skipInventoryUpdate) {
    // Group by item_id to compute cumulative stock and WAC cleanly per item
    const byItem = new Map();
    for (const e of batchItems) {
      if (!byItem.has(e.item_id)) byItem.set(e.item_id, []);
      byItem.get(e.item_id).push(e);
    }

    for (const [itemId, itemEntries] of byItem.entries()) {
      const invItem = _items.find(it => it.id === itemId);
      if (!invItem) continue;
      const invRef = doc(db, 'shops', SHOP_ID, 'inventory', itemId);

      let runningStock = Number(invItem.stock || 0);
      let runningCost = Number(invItem.purchase_price || 0);
      const updates = {};

      for (const entry of itemEntries) {
        runningCost = computeWAC(runningStock, runningCost, entry.qty_bought, entry.unit_cost);
        runningStock += entry.qty_bought;
        if (entry.size_key) {
          updates[`sizes.${entry.size_key}.stock`] = increment(entry.qty_bought);
        }
      }

      if (Object.keys(updates).length === 0) {
        updates.stock = increment(itemEntries.reduce((s, x) => s + x.qty_bought, 0));
      } else {
        // Also keep top-level stock in sync if item tracks total stock
        updates.stock = increment(itemEntries.reduce((s, x) => s + x.qty_bought, 0));
      }
      updates.purchase_price = runningCost;
      wb.update(invRef, updates);
    }
  }

  wb.set(doc(db, 'shops', SHOP_ID, 'daily_summary', batchDate), {
    date: batchDate,
    batch_cost: increment(totals.total_cost),
    batch_count: increment(1),
    last_updated: serverTimestamp()
  }, { merge: true });

  await wb.commit();
  return { id: batchId, batch_id: batchId, date: batchDate, label: label.trim(), totals };
}

async function _appendItemsToBatch(batchId, newEntries) {
  if (!batchId || !Array.isArray(newEntries) || newEntries.length === 0) return;
  const batchRef = doc(db, 'shops', SHOP_ID, 'batches', batchId);
  let batchDoc = _batches.find(b => b.id === batchId);
  if (!batchDoc) {
    const snap = await getDoc(batchRef);
    if (!snap.exists()) return;
    batchDoc = { id: snap.id, ...snap.data() };
  }

  const existingItems = Array.isArray(batchDoc.items) ? batchDoc.items.map(it => ({ ...it })) : [];
  let addedCost = 0;

  for (const e of newEntries) {
    const qty = Number(e.qty_bought || 0);
    if (qty <= 0) continue;
    const unitCost = Math.round(Number(e.unit_cost || 0) * 100) / 100;
    const lineCost = Math.round(qty * unitCost * 100) / 100;
    addedCost += lineCost;

    existingItems.push({
      item_id: e.item_id,
      name: e.name,
      size_key: e.size_key || null,
      qty_bought: qty,
      qty_sold: 0,
      qty_remaining: qty,
      unit_cost: unitCost,
      line_cost: lineCost,
      selling_price_at_purchase: Math.round(Number(e.selling_price_at_purchase || 0) * 100) / 100,
      realized_revenue: 0,
      realized_profit: 0
    });
  }

  const totals = computeBatchTotals(existingItems);
  const allSoldOut = existingItems.length > 0 && existingItems.every(it => Number(it.qty_remaining || 0) <= 0);
  const wb = writeBatch(db);
  wb.update(batchRef, {
    items: existingItems,
    total_qty: totals.total_qty,
    total_cost: totals.total_cost,
    projected_revenue: totals.projected_revenue,
    projected_profit: totals.projected_profit,
    status: allSoldOut ? 'sold_out' : 'open',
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
}

function _showQuickBatchModal(onCreated) {
  const { sheet, close: _close } = createModalShell({
    title: '📦 Create New Batch',
    size: 'sm'
  });

  const today = new Date().toISOString().slice(0, 10);
  const form = document.createElement('form');
  form.className = 'modal-body';
  form.noValidate = true;
  form.innerHTML = `
    <div style="margin-bottom:12px;">
      <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-secondary);margin-bottom:4px;">Purchase Date *</label>
      <input id="qb-date" type="date" value="${today}" required style="${_inputStyle('height:40px;')}" />
    </div>
    <div style="margin-bottom:14px;">
      <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-secondary);margin-bottom:4px;">Batch Name / Label *</label>
      <input id="qb-label" type="text" placeholder="e.g. Morning Stock / Supplier A" required style="${_inputStyle('height:40px;')}" />
    </div>
    <div id="qb-err" style="color:var(--danger);font-size:0.84rem;margin-bottom:10px;display:none;"></div>
    <button type="submit" id="qb-save-btn" class="btn btn-primary btn-full">Create Batch</button>
  `;

  const errEl = form.querySelector('#qb-err');
  const saveBtn = form.querySelector('#qb-save-btn');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.style.display = 'none';
    const date = form.querySelector('#qb-date').value;
    const label = form.querySelector('#qb-label').value.trim();
    if (!date) {
      errEl.textContent = 'Please select a date.';
      errEl.style.display = 'block';
      return;
    }
    if (!label) {
      errEl.textContent = 'Please enter a batch name/label.';
      errEl.style.display = 'block';
      return;
    }
    saveBtn.disabled = true;
    saveBtn.textContent = 'Creating…';
    try {
      const created = await _createPurchaseBatch({ date, label, entries: [], skipInventoryUpdate: true });
      // Ensure local _batches has it immediately before snapshot fires
      if (!_batches.some(b => b.id === created.id)) {
        _batches.unshift({ id: created.id, batch_id: created.batch_id, date: created.date, label: created.label, status: 'open', items: [] });
      }
      toast.success(`Batch "${label}" created`);
      _close(true);
      onCreated?.(created);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Create Batch';
    }
  });

  sheet.appendChild(form);
}

function _showNewBatchModal() {
  const canSeeCost = can(_rbac, 'cost_price.view');

  const { sheet, close: _close } = createModalShell({
    title: '📦 Receive Stock Batch',
    size: 'lg'
  });

  const today = new Date().toISOString().slice(0, 10);
  const form = document.createElement('form');
  form.className = 'modal-body';
  form.noValidate = true;

  form.innerHTML = `
    <div style="display:grid;grid-template-columns:1fr 1.4fr;gap:10px;margin-bottom:14px;">
      <div>
        <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-secondary);margin-bottom:4px;">Purchase Date *</label>
        <input id="batch-date" type="date" value="${today}" required style="${_inputStyle('height:40px;font-size:0.9rem;')}" />
      </div>
      <div>
        <label style="display:block;font-size:0.8rem;font-weight:500;color:var(--text-secondary);margin-bottom:4px;">Batch Label / Supplier (optional)</label>
        <input id="batch-label" type="text" placeholder="e.g. Morning Wholesale" style="${_inputStyle('height:40px;font-size:0.9rem;')}" />
      </div>
    </div>
    <div style="font-size:0.8rem;font-weight:600;color:var(--text-secondary);margin-bottom:8px;">Batch Items</div>
    <div id="batch-rows-list" style="display:flex;flex-direction:column;gap:8px;margin-bottom:10px;"></div>
    <button type="button" id="batch-add-row" class="btn btn-secondary btn-sm" style="margin-bottom:14px;">+ Add Item Row</button>
    ${canSeeCost ? `
    <div id="batch-summary-box" style="background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:14px;display:grid;grid-template-columns:repeat(3,1fr);gap:8px;text-align:center;">
      <div>
        <div style="font-size:0.72rem;color:var(--text-muted);">Total Batch Cost</div>
        <div id="batch-sum-cost" style="font-size:1rem;font-weight:700;color:var(--text-primary);">${CURRENCY}0.00</div>
      </div>
      <div>
        <div style="font-size:0.72rem;color:var(--text-muted);">Projected Revenue</div>
        <div id="batch-sum-rev" style="font-size:1rem;font-weight:700;color:var(--text-primary);">${CURRENCY}0.00</div>
      </div>
      <div>
        <div style="font-size:0.72rem;color:var(--text-muted);">Projected Profit</div>
        <div id="batch-sum-profit" style="font-size:1rem;font-weight:700;color:var(--success);">${CURRENCY}0.00</div>
      </div>
    </div>` : ''}
    <div id="batch-err" style="color:var(--danger);font-size:0.85rem;margin-bottom:10px;display:none;"></div>
    <button type="submit" id="batch-save-btn" class="btn btn-primary btn-full">Save Batch &amp; Update Stock</button>
  `;

  const rowsList = form.querySelector('#batch-rows-list');
  const sumCostEl = form.querySelector('#batch-sum-cost');
  const sumRevEl = form.querySelector('#batch-sum-rev');
  const sumProfitEl = form.querySelector('#batch-sum-profit');
  const errEl = form.querySelector('#batch-err');
  const saveBtn = form.querySelector('#batch-save-btn');

  const sortedItems = [..._items].sort((a, b) => a.name.localeCompare(b.name));

  function _collectEntries() {
    const entries = [];
    rowsList.querySelectorAll('.batch-item-row').forEach(row => {
      const itemId = row.querySelector('.batch-item-sel').value;
      const sizeKey = row.querySelector('.batch-size-sel').value || null;
      const qty = parseInt(row.querySelector('.batch-qty-inp').value, 10) || 0;
      const inv = _items.find(it => it.id === itemId);
      const rawCost = parseFloat(row.querySelector('.batch-cost-inp')?.value);
      const unitCost = canSeeCost ? rawCost : Number(inv?.purchase_price || 0);
      if (inv && qty > 0 && !isNaN(unitCost) && unitCost >= 0) {
        entries.push({
          item_id: inv.id,
          name: sizeKey ? `${inv.name} (${inv.sizes?.[sizeKey]?.label || sizeKey})` : inv.name,
          size_key: sizeKey,
          qty_bought: qty,
          unit_cost: unitCost,
          selling_price_at_purchase: Number(inv.price || 0)
        });
      }
    });
    return entries;
  }

  function _updateSummary() {
    if (!canSeeCost || !sumCostEl || !sumRevEl || !sumProfitEl) return;
    const entries = _collectEntries();
    const t = computeBatchTotals(entries);
    sumCostEl.textContent = CURRENCY + t.total_cost.toFixed(2);
    sumRevEl.textContent = CURRENCY + t.projected_revenue.toFixed(2);
    sumProfitEl.textContent = (t.projected_profit >= 0 ? '' : '-') + CURRENCY + Math.abs(t.projected_profit).toFixed(2);
    sumProfitEl.style.color = t.projected_profit >= 0 ? 'var(--success)' : 'var(--danger)';
  }

  function _addBatchRow() {
    const row = document.createElement('div');
    row.className = 'batch-item-row';
    row.style.cssText = canSeeCost
      ? 'display:grid;grid-template-columns:2fr 1fr 0.9fr 1fr auto;gap:6px;align-items:center;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:8px;'
      : 'display:grid;grid-template-columns:2fr 1fr 0.9fr auto;gap:6px;align-items:center;background:var(--bg-surface);border:1px solid var(--border);border-radius:8px;padding:8px;';

    const itemSel = document.createElement('select');
    itemSel.className = 'batch-item-sel';
    itemSel.style.cssText = _inputStyle('height:36px;font-size:0.85rem;padding:0 8px;');
    itemSel.innerHTML = `<option value="">Select item…</option>` + sortedItems.map(it =>
      `<option value="${escapeHtml(it.id)}">${escapeHtml(it.name)} (Stk: ${it.stock ?? 0})</option>`
    ).join('');

    const sizeSel = document.createElement('select');
    sizeSel.className = 'batch-size-sel';
    sizeSel.style.cssText = _inputStyle('height:36px;font-size:0.82rem;padding:0 6px;display:none;');
    sizeSel.innerHTML = `<option value="">Size…</option>`;

    const qtyInp = document.createElement('input');
    qtyInp.type = 'number';
    qtyInp.min = '1';
    qtyInp.placeholder = 'Qty';
    qtyInp.className = 'batch-qty-inp';
    qtyInp.style.cssText = _inputStyle('height:36px;font-size:0.85rem;padding:0 8px;');

    const costInp = document.createElement('input');
    costInp.type = 'number';
    costInp.min = '0';
    costInp.step = '0.01';
    costInp.placeholder = 'Unit Cost';
    costInp.className = 'batch-cost-inp';
    costInp.style.cssText = _inputStyle('height:36px;font-size:0.85rem;padding:0 8px;');
    if (!canSeeCost) costInp.style.display = 'none';

    const rmBtn = document.createElement('button');
    rmBtn.type = 'button';
    rmBtn.textContent = '×';
    rmBtn.style.cssText = 'background:none;border:none;font-size:1.25rem;color:var(--danger);cursor:pointer;padding:0 4px;';
    rmBtn.addEventListener('click', () => {
      if (rowsList.children.length > 1) {
        row.remove();
        _updateSummary();
      }
    });

    itemSel.addEventListener('change', () => {
      const inv = _items.find(it => it.id === itemSel.value);
      if (inv) {
        if (canSeeCost && inv.purchase_price != null && !costInp.value) {
          costInp.value = inv.purchase_price;
        }
        if (inv.hasSizes && inv.sizes && Object.keys(inv.sizes).length > 0) {
          sizeSel.innerHTML = Object.entries(inv.sizes).map(([k, s]) =>
            `<option value="${escapeHtml(k)}">${escapeHtml(s.label || k)}</option>`
          ).join('');
          sizeSel.style.display = 'block';
        } else {
          sizeSel.innerHTML = `<option value="">—</option>`;
          sizeSel.value = '';
          sizeSel.style.display = 'none';
        }
      }
      _updateSummary();
    });

    qtyInp.addEventListener('input', _updateSummary);
    costInp.addEventListener('input', _updateSummary);
    sizeSel.addEventListener('change', _updateSummary);

    row.appendChild(itemSel);
    row.appendChild(sizeSel);
    row.appendChild(qtyInp);
    if (canSeeCost) row.appendChild(costInp);
    row.appendChild(rmBtn);
    rowsList.appendChild(row);
  }

  _addBatchRow();
  form.querySelector('#batch-add-row').addEventListener('click', _addBatchRow);

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    errEl.style.display = 'none';
    const date = form.querySelector('#batch-date').value;
    const label = form.querySelector('#batch-label').value;
    const entries = _collectEntries();

    if (!date) {
      errEl.textContent = 'Please select a purchase date.';
      errEl.style.display = 'block';
      return;
    }
    if (entries.length === 0 && !label.trim()) {
      errEl.textContent = 'Enter a Batch Label or add at least one item.';
      errEl.style.display = 'block';
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving Batch…';
    try {
      const created = await _createPurchaseBatch({ date, label, entries, skipInventoryUpdate: entries.length === 0 });
      if (!_batches.some(b => b.id === created.id)) {
        _batches.unshift({ id: created.id, batch_id: created.batch_id, date: created.date, label: created.label, status: 'open', items: [] });
      }
      toast.success(entries.length > 0
        ? (canSeeCost
            ? `Batch saved! Total cost: ${CURRENCY}${created.totals.total_cost.toFixed(2)}`
            : 'Batch saved & stock updated!')
        : `Empty batch "${label.trim()}" created! New items will auto-select it.`);
      _close(true);
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Batch & Update Stock';
    }
  });

  sheet.appendChild(form);
}


// ── Stock by Batches Screen (Operations) ──────────────────────
function _renderBatchesPane(container) {
  const listEl  = container.querySelector('#inv-batches-list');
  const resetEl = container.querySelector('#inv-batch-reset');
  if (!listEl) return;

  const hasFilters = Boolean(_batchViewSearch.trim() || _batchViewStatus !== 'all' || _batchViewDate);
  if (resetEl) resetEl.disabled = !hasFilters;

  const q = _batchViewSearch.trim().toLowerCase();
  const filtered = _batches.filter(b => {
    if (_batchViewStatus === 'open' && b.status === 'sold_out') return false;
    if (_batchViewStatus === 'sold_out' && b.status !== 'sold_out') return false;
    if (_batchViewDate && b.date !== _batchViewDate) return false;
    if (q) {
      const lblMatch = String(b.label || b.batch_id || b.id).toLowerCase().includes(q);
      const itemMatch = (b.items || []).some(it => String(it.name || '').toLowerCase().includes(q));
      if (!lblMatch && !itemMatch) return false;
    }
    return true;
  });

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="empty-state" style="padding:36px 20px;"><p>No purchase batches match${hasFilters ? ' the selected filters' : ' yet. Click <strong>📦 + New Batch</strong> to create one'}.</p></div>`;
    return;
  }

  const canSeeCost = can(_rbac, 'cost_price.view');
  const fmt = v => `${CURRENCY}${Number(v || 0).toFixed(2)}`;

  listEl.innerHTML = filtered.map(b => {
    const isSoldOut = b.status === 'sold_out';
    const statusBadge = isSoldOut
      ? `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--success-bg,rgba(34,197,94,0.12));color:var(--success);">Sold Out</span>`
      : `<span style="font-size:0.7rem;font-weight:600;padding:2px 8px;border-radius:999px;background:var(--theme-tint,rgba(249,115,22,0.12));color:var(--theme-color);">Open</span>`;

    const rowsHtml = (b.items || []).map((it, idx) => {
      const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
      const sizeText = it.size_key ? ` <span style="font-size:0.74rem;color:var(--text-muted);">(${escapeHtml(it.size_key)})</span>` : '';
      return `
        <tr>
          <td>${escapeHtml(it.name || '—')}${sizeText}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">${Number(it.qty_bought || 0)}</td>
          <td style="text-align:right;font-variant-numeric:tabular-nums;">${Number(it.qty_sold || 0)}</td>
          <td style="text-align:right;font-weight:600;font-variant-numeric:tabular-nums;">${rem}</td>
          ${canSeeCost ? `<td style="text-align:right;font-variant-numeric:tabular-nums;">${escapeHtml(fmt(it.unit_cost || 0))}</td>` : ''}
          <td style="text-align:right;">
            <button type="button" class="btn btn-ghost btn-sm inv-edit-batch-qty-btn"
                    data-batch-id="${escapeHtml(b.id)}" data-item-idx="${idx}"
                    style="padding:2px 8px;font-size:0.75rem;">Edit Qty</button>
          </td>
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
          <div style="display:flex;gap:12px;font-size:0.84rem;flex-wrap:wrap;align-items:center;">
            ${canSeeCost ? `<span>Cost: <strong>${escapeHtml(fmt(b.total_cost || 0))}</strong></span>` : ''}
            <span style="color:var(--text-muted);">Sold ${Number(b.sold_qty || 0)}/${Number(b.total_qty || 0)}</span>
            ${!isSoldOut ? `<button type="button" class="btn btn-secondary btn-sm inv-tag-batch-btn" data-tag-batch="${escapeHtml(b.id)}" style="padding:3px 10px;font-size:0.75rem;">+ Tag Items</button>` : ''}
            <button type="button" class="btn btn-danger btn-sm inv-delete-batch-btn" data-delete-batch="${escapeHtml(b.id)}" style="padding:3px 10px;font-size:0.75rem;">Delete</button>
          </div>
        </summary>
        <div style="overflow-x:auto;margin-top:10px;">
          ${(b.items || []).length === 0
            ? `<p style="font-size:0.82rem;color:var(--text-muted);margin:4px 0 0;">No items in this batch yet — click <strong>+ Tag Items</strong> or add items in the Items tab.</p>`
            : `<table class="inv-table" style="font-size:0.82rem;width:100%;">
                <thead>
                  <tr>
                    <th style="text-align:left;">Item</th>
                    <th style="text-align:right;">Bought</th>
                    <th style="text-align:right;">Sold</th>
                    <th style="text-align:right;">Remaining</th>
                    ${canSeeCost ? `<th style="text-align:right;">Unit Cost</th>` : ''}
                    <th style="text-align:right;"></th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>`}
        </div>
      </details>
    `;
  }).join('');
}

function _showEditBatchItemQtyModal(batchDoc, itemIdx) {
  const entry = (batchDoc.items || [])[itemIdx];
  if (!entry) return;
  const canSeeCost = can(_rbac, 'cost_price.view');
  const oldBought = Number(entry.qty_bought || 0);
  const qtySold = Number(entry.qty_sold || 0);
  const oldCost = Number(entry.unit_cost || 0);
  const invItem = _items.find(it => it.id === entry.item_id);

  const { sheet, close: _close } = createModalShell({
    title: `Edit Batch Qty — ${entry.name || 'Item'}`,
    size: 'sm',
    confirmOnDiscard: false
  });

  const body = document.createElement('div');
  body.className = 'modal-body';
  body.innerHTML = `
    <div style="font-size:0.82rem;color:var(--text-secondary);margin-bottom:12px;">
      Batch: <strong>${escapeHtml(batchDoc.label || batchDoc.batch_id || batchDoc.id)}</strong>
      ${entry.size_key ? ` · Size: <strong>${escapeHtml(entry.size_key)}</strong>` : ''}
      · Already sold: <strong>${qtySold}</strong>
    </div>
    <div style="margin-bottom:12px;">
      <label for="edit-batch-bought" style="display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;">
        Bought Quantity (min ${qtySold})
      </label>
      <input id="edit-batch-bought" type="number" min="${qtySold}" step="1" value="${oldBought}" style="${_inputStyle()}" />
    </div>
    ${canSeeCost ? `
      <div style="margin-bottom:12px;">
        <label for="edit-batch-cost" style="display:block;font-size:0.82rem;font-weight:500;color:var(--text-secondary);margin-bottom:6px;">
          Unit Cost (${escapeHtml(CURRENCY)})
        </label>
        <input id="edit-batch-cost" type="number" min="0" step="0.01" value="${oldCost}" style="${_inputStyle()}" />
      </div>
    ` : ''}
    <div id="edit-batch-preview" style="font-size:0.8rem;color:var(--text-secondary);background:var(--bg-app);padding:8px 10px;border-radius:6px;margin-bottom:8px;"></div>
    <div id="edit-batch-err" style="color:var(--danger);font-size:0.82rem;display:none;"></div>
  `;

  const footer = document.createElement('div');
  footer.className = 'modal-footer';
  footer.innerHTML = `
    <button type="button" id="edit-batch-cancel" class="btn btn-secondary">Cancel</button>
    <button type="button" id="edit-batch-save" class="btn btn-primary">Save Changes</button>
  `;

  sheet.appendChild(body);
  sheet.appendChild(footer);

  const boughtEl  = body.querySelector('#edit-batch-bought');
  const costEl    = body.querySelector('#edit-batch-cost');
  const previewEl = body.querySelector('#edit-batch-preview');
  const errEl     = body.querySelector('#edit-batch-err');
  const cancelBtn = footer.querySelector('#edit-batch-cancel');
  const saveBtn   = footer.querySelector('#edit-batch-save');

  const updatePreview = () => {
    const newBought = parseInt(boughtEl.value, 10);
    if (Number.isNaN(newBought) || newBought < qtySold) {
      previewEl.textContent = `Enter a quantity of ${qtySold} or more.`;
      return;
    }
    const delta = newBought - oldBought;
    const newRem = newBought - qtySold;
    const curInvStock = invItem
      ? (entry.size_key && invItem.sizes?.[entry.size_key] ? Number(invItem.sizes[entry.size_key].stock || 0) : Number(invItem.stock || 0))
      : null;
    const deltaText = delta === 0 ? 'No stock change' : (delta > 0 ? `+${delta} to inventory` : `${delta} from inventory`);
    previewEl.innerHTML = `New batch remaining: <strong>${newRem}</strong> · ${deltaText}${curInvStock != null ? ` (Item stock: ${curInvStock} → <strong>${Math.max(0, curInvStock + delta)}</strong>)` : ''}`;
  };
  updatePreview();
  boughtEl.addEventListener('input', updatePreview);
  boughtEl.focus();
  boughtEl.select();

  cancelBtn.addEventListener('click', () => _close(false));

  saveBtn.addEventListener('click', async () => {
    errEl.style.display = 'none';
    const newBought = parseInt(boughtEl.value, 10);
    const newCost = costEl ? parseFloat(costEl.value) : oldCost;
    if (Number.isNaN(newBought) || newBought < qtySold) {
      errEl.textContent = `Bought quantity must be at least ${qtySold} (already sold).`;
      errEl.style.display = 'block';
      return;
    }
    if (Number.isNaN(newCost) || newCost < 0) {
      errEl.textContent = 'Unit cost must be 0 or more.';
      errEl.style.display = 'block';
      return;
    }

    const delta = newBought - oldBought;
    const roundedCost = Math.round(newCost * 100) / 100;
    const oldLineCost = Number(entry.line_cost != null ? entry.line_cost : (oldBought * oldCost));
    const newLineCost = Math.round(newBought * roundedCost * 100) / 100;
    const costDelta = Math.round((newLineCost - oldLineCost) * 100) / 100;

    saveBtn.disabled = true;
    saveBtn.textContent = 'Saving…';

    try {
      const updatedItems = (batchDoc.items || []).map((it, i) => {
        if (i !== itemIdx) return { ...it };
        return {
          ...it,
          qty_bought: newBought,
          qty_remaining: newBought - qtySold,
          unit_cost: roundedCost,
          line_cost: newLineCost
        };
      });

      const totals = computeBatchTotals(updatedItems);
      const totalRemaining = updatedItems.reduce((s, it) => {
        const rem = Number(it.qty_remaining != null ? it.qty_remaining : (Number(it.qty_bought || 0) - Number(it.qty_sold || 0)));
        return s + Math.max(0, rem);
      }, 0);
      const newStatus = totalRemaining <= 0 && totals.total_qty > 0 ? 'sold_out' : 'open';

      const wb = writeBatch(db);
      wb.update(doc(db, 'shops', SHOP_ID, 'batches', batchDoc.id), {
        items: updatedItems,
        total_qty: totals.total_qty,
        total_cost: totals.total_cost,
        projected_revenue: totals.projected_revenue,
        projected_profit: totals.projected_profit,
        status: newStatus,
        updated_at: serverTimestamp()
      });

      if (costDelta !== 0 && batchDoc.date) {
        wb.set(doc(db, 'shops', SHOP_ID, 'daily_summary', batchDoc.date), {
          date: batchDoc.date,
          batch_cost: increment(costDelta),
          last_updated: serverTimestamp()
        }, { merge: true });
      }

      if (entry.item_id && invItem && (delta !== 0 || roundedCost !== oldCost)) {
        const invUpdates = {};
        if (delta !== 0) {
          if (entry.size_key && invItem.sizes?.[entry.size_key]) {
            const curSizeStk = Number(invItem.sizes[entry.size_key].stock || 0);
            invUpdates[`sizes.${entry.size_key}.stock`] = Math.max(0, curSizeStk + delta);
          } else {
            const curStk = Number(invItem.stock || 0);
            invUpdates.stock = Math.max(0, curStk + delta);
          }
        }

        // Recompute WAC across all batches including the updated entry
        const remainingEntries = [];
        for (const b of _batches) {
          const itemsArr = b.id === batchDoc.id ? updatedItems : (b.items || []);
          for (const bi of itemsArr) {
            if (bi.item_id !== entry.item_id) continue;
            const rem = Number(bi.qty_remaining != null ? bi.qty_remaining : (Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0)));
            if (rem > 0) remainingEntries.push({ qty_remaining: rem, unit_cost: Number(bi.unit_cost || 0) });
          }
        }
        if (remainingEntries.length > 0) {
          const sumQty = remainingEntries.reduce((s, e) => s + e.qty_remaining, 0);
          const sumVal = remainingEntries.reduce((s, e) => s + e.qty_remaining * e.unit_cost, 0);
          invUpdates.purchase_price = Math.round((sumVal / sumQty) * 100) / 100;
        }

        if (Object.keys(invUpdates).length > 0) {
          wb.update(doc(db, 'shops', SHOP_ID, 'inventory', entry.item_id), invUpdates);
        }
      }

      await wb.commit();
      toast.success('Batch quantity updated!');
      _close(true);
    } catch (err) {
      errEl.textContent = err.message || 'Failed to update batch quantity.';
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save Changes';
    }
  });
}

async function _showTagItemsToBatchModal(batchDoc) {
  const { sheet, close: _close } = createModalShell({
    title: `Tag Items → ${batchDoc.label || batchDoc.batch_id || batchDoc.id}`,
    size: 'lg'
  });

  const body = document.createElement('div');
  body.className = 'modal-body';
  sheet.appendChild(body);

  const allItems = [..._items].sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
  const allocatedByItem = new Map();
  for (const b of _batches) {
    if (b.status === 'sold_out') continue;
    for (const bi of (b.items || [])) {
      const rem = Number(bi.qty_remaining != null ? bi.qty_remaining : (Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0)));
      if (rem > 0 && bi.item_id) {
        allocatedByItem.set(bi.item_id, (allocatedByItem.get(bi.item_id) || 0) + rem);
      }
    }
  }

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
  const errEl    = body.querySelector('#tag-err');
  const saveBtn  = body.querySelector('#tag-save-btn');
  const selectedMap = new Map();
  const canSeeCost = can(_rbac, 'cost_price.view');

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
            <div style="font-size:0.72rem;color:var(--text-muted);">Stock: ${stock} · Allocated: ${allocated}/${stock} · Sell: ${CURRENCY}${Number(it.price || 0).toFixed(2)}</div>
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
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      saveBtn.disabled = false;
      saveBtn.textContent = 'Tag Selected Items to Batch';
    }
  });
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

function _showDeleteBatchModal(batchDoc) {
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
  const errEl         = body.querySelector('#del-batch-err');
  const cancelBtn     = footer.querySelector('#del-batch-cancel');
  const confirmBtn    = footer.querySelector('#del-batch-confirm');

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

        for (const invId of taggedDocsMap.keys()) {
          if (!removedByItem.has(invId)) {
            removedByItem.set(invId, { removedQty: 0, totalVal: 0, sizeRemovals: new Map() });
          }
        }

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
    } catch (err) {
      console.error('[Inventory] Failed to delete batch', err);
      errEl.textContent = err.message || 'Failed to delete batch.';
      errEl.style.display = 'block';
      confirmBtn.disabled = false;
      confirmBtn.textContent = 'Delete Batch';
    }
  });
}



