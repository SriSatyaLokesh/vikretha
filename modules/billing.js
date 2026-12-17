/**
 * modules/billing.js — Billing & Sale Recording
 * 2026 seller-optimised UI: product card grid, in-cart stepper,
 * live-total submit, animated confirmation with ⏳/✓ sync badge.
 * Exported: render(container) — called by app.js on #/billing route.
 */
import { db } from '../lib/firebase-init.js';
import { auth } from '../lib/firebase-init.js';
import {
  collection, doc, addDoc, runTransaction, writeBatch,
  onSnapshot, increment, serverTimestamp, getDocs, setDoc,
  query, where, FieldPath
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID, CURRENCY, LOCALE } from '../shop.config.js';
import { toast } from '../lib/toast.js';
import { createModalShell } from '../lib/modal.js';
import { calculateSaleFinancials, findItemByBarcode, allocateSaleToBatches } from '../lib/costing.js';
import { getCurrentRBAC, can } from '../lib/rbac.js';
import { listCustomers, findCustomerByPhone, lookupCustomerByPhone, upsertCustomerOnSale } from '../lib/customers.js';

// ── Module State ──────────────────────────────────────────────
let _rbac      = null;
let _inventory = [];        // [{ id, name, price, unit, stock }]
let _openBatches = [];      // open purchase batches for FIFO profit tracking
let _cart      = new Map(); // item_id → { id, name, price, unit, qty }
let _discMode  = 'pct';     // 'pct' | 'inr'
let _unsubInv  = null;      // inventory onSnapshot unsubscribe
let _unsubBatches = null;   // open batches onSnapshot unsubscribe
let _customers = [];        // [{ name, phone }] — loaded once per billing session
let _billingTypeFilter   = '';
let _billingbrandFilter = '';
let _paymentMode = 'cash';  // 'cash' | 'upi' | 'card' | 'split'
let _currentFilteredProducts = []; // products currently matching search & filters
let _activeProductIndex = 0;       // keyboard navigation index in the filtered list

// ── XSS Safety ────────────────────────────────────────────────
function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
/** Normalises an Indian mobile number for wa.me URLs.
 *  Accepts: 10 digits, 9110-digits, +9110-digits.
 *  Returns "91XXXXXXXXXX", null (empty), or false (invalid). */
function normalizeIndianPhone(raw) {
  if (!raw) return null;
  const stripped = String(raw).trim();
  if (!stripped) return null;
  const digits = stripped.replace(/\D/g, '');
  if (digits.length === 10) return '91' + digits;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return false;
}


// ── Stock Lookup Helper ──────────────────────────────────────
function _getAvailableStock(item) {
  if (!item || item.adhoc) return Infinity;
  const id = item.id || item.item_id;
  if (!id) return Infinity;
  const inv = _inventory.find(p => p.id === id);
  if (!inv) return 0;
  const sizeKey = item.sizeKey || item.size_key;
  if (inv.has_colors && Array.isArray(inv.variants) && sizeKey) {
    const v = inv.variants.find(v => (v.color + '/' + v.size) === sizeKey || v.color === sizeKey);
    return v ? Math.max(0, Number(v.qty ?? 0)) : 0;
  }
  if (inv.hasSizes && inv.sizes && sizeKey && inv.sizes[sizeKey]) {
    return Math.max(0, Number(inv.sizes[sizeKey].stock ?? 0));
  }
  return Math.max(0, Number(inv.stock ?? 0));
}

function _tryIncrementCartItem(item, availableStock = _getAvailableStock(item)) {
  if (item.qty >= availableStock) {
    toast(`Only ${availableStock} in stock`, 'error');
    return false;
  }
  item.qty++;
  return true;
}

// ── Customer Contact Book ─────────────────────────────────────
async function _loadCustomers() {
  try {
    _customers = await listCustomers();
  } catch (e) {
    console.warn('[Billing] Could not load customers', e);
  }
}

// ── Entry Point ───────────────────────────────────────────────
export async function render(container) {
  _unsubInv?.();           // clean up previous listener
  _unsubBatches?.();
  _rbac        = await getCurrentRBAC();
  _openBatches = [];
  _cart      = new Map();
  _discMode  = 'pct';
  _customers = [];
  _billingTypeFilter   = '';
  _billingbrandFilter = '';
  _paymentMode = 'cash';

  container.innerHTML = `
    <div id="billing-screen" class="billing-screen">

      <!-- Products panel -->
      <div class="billing-products-panel">
        <div class="billing-search-wrap">
          <span class="billing-search-icon">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>
            </svg>
          </span>
          <input id="product-search" type="search" autocomplete="off"
            class="billing-search-input" placeholder="Search products..."
            aria-label="Search products">
        </div>
        <div id="billing-filter-row" class="billing-filter-row">
          <select id="billing-type-filter" class="billing-filter-select" aria-label="Filter by type">
            <option value="">All Types</option>
          </select>
          <select id="billing-brand-filter" class="billing-filter-select" aria-label="Filter by brand">
            <option value="">All Brands</option>
          </select>
        </div>
        <div id="product-grid" class="product-grid"></div>
        <div class="adhoc-btn-wrap">
          <button id="adhoc-item-btn" class="adhoc-item-btn" aria-label="Add an unlisted item to cart">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
            Other item
          </button>
        </div>
      </div>

      <!-- Mobile sticky cart bar (shown when cart has items) -->
      <div id="mobile-cart-bar" class="mobile-cart-bar" style="display:none;" aria-live="polite">
        <div class="mobile-cart-bar-inner">
          <span id="mcb-count" class="mobile-cart-bar-count"></span>
          <span id="mcb-total" class="mobile-cart-bar-total"></span>
        </div>
        <button id="mcb-toggle" class="mobile-cart-bar-btn">View Cart ↓</button>
      </div>

      <!-- Cart panel -->
      <div class="billing-cart-panel">
        <div class="card">
          <div class="section-header" style="margin-bottom:12px;">
            <span class="section-title">Cart</span>
          </div>

          <div id="cart-rows"></div>
          <div id="cart-empty" class="cart-empty">No items yet. Tap a product to add.</div>

          <!-- Discount -->
          <div style="margin-top:14px;">
            <div class="discount-row">
              <label style="font-size:0.875rem;font-weight:500;color:var(--text-secondary);flex:1;">Discount</label>
              <div class="seg-toggle">
                <button id="disc-pct" class="active">%</button>
                <button id="disc-inr">₹</button>
              </div>
            </div>
            <input id="discount-val" type="number" min="0" step="0.01" value="0"
              placeholder="0" class="form-input" style="margin-top:8px;">
          </div>

          <!-- Customer phone + name -->
          <div class="form-group" style="margin-top:12px;">
            <label class="form-label">
              Customer Phone <span style="color:var(--text-muted);font-weight:400;">(optional)</span>
            </label>
            <input id="customer-phone" type="tel" autocomplete="tel"
              list="phone-suggestions" placeholder="+91 98765 43210" class="form-input">
            <datalist id="phone-suggestions"></datalist>
            <div id="phone-err" style="display:none;font-size:0.78rem;color:var(--danger);margin-top:4px;">Phone must be 10 digits or start with +91</div>
          </div>
          <div class="form-group" style="margin-top:8px;">
            <label class="form-label">
              Customer Name <span style="color:var(--text-muted);font-weight:400;">(optional)</span>
            </label>
            <input id="customer-name" type="text" autocomplete="name"
              placeholder="Auto-fills from phone" class="form-input">
          </div>

          <!-- Payment mode -->
          <div class="form-group" style="margin-top:12px;">
            <label class="form-label">Payment</label>
            <div class="pay-mode-group">
              <button type="button" class="pay-mode-btn active" data-mode="cash">Cash</button>
              <button type="button" class="pay-mode-btn" data-mode="upi">UPI</button>
              <button type="button" class="pay-mode-btn" data-mode="card">Card</button>
              <button type="button" class="pay-mode-btn" data-mode="split">Split</button>
            </div>
            <div id="pay-split-inputs" style="display:none;margin-top:8px;">
              <div class="pay-split-row">
                <span class="pay-split-label">Cash</span>
                <input id="split-cash" type="number" min="0" step="0.01" placeholder="0" class="form-input pay-split-input">
                <button type="button" class="btn-split-fill" data-target="split-cash" title="Fill remaining balance into Cash">Fill</button>
              </div>
              <div class="pay-split-row" style="margin-top:4px;">
                <span class="pay-split-label">UPI</span>
                <input id="split-upi"  type="number" min="0" step="0.01" placeholder="0" class="form-input pay-split-input">
                <button type="button" class="btn-split-fill" data-target="split-upi" title="Fill remaining balance into UPI">Fill</button>
              </div>
              <div class="pay-split-row" style="margin-top:4px;">
                <span class="pay-split-label">Card</span>
                <input id="split-card" type="number" min="0" step="0.01" placeholder="0" class="form-input pay-split-input">
                <button type="button" class="btn-split-fill" data-target="split-card" title="Fill remaining balance into Card">Fill</button>
              </div>
              <div id="split-balance"></div>
            </div>
          </div>
          <!-- Totals -->
          <div class="divider"></div>
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:0.875rem;color:var(--text-secondary);">Subtotal</span>
            <span id="subtotal-val" style="font-size:0.875rem;font-variant-numeric:tabular-nums;">${CURRENCY}0</span>
          </div>
          <div id="disc-line" style="display:none;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <span style="font-size:0.875rem;color:var(--text-secondary);">Discount</span>
            <span id="disc-val" style="font-size:0.875rem;color:var(--success);font-variant-numeric:tabular-nums;">−${CURRENCY}0</span>
          </div>
          <div class="cart-total-row">
            <span class="cart-total-label">Total</span>
            <span id="total-val" class="cart-total-value">${CURRENCY}0</span>
          </div>

          <div id="submit-err" class="alert alert-error" style="display:none;margin-bottom:10px;"></div>
          <button id="submit-btn" class="btn btn-primary btn-full" style="height:52px;font-size:1rem;">
            Submit Sale
          </button>
        </div>
      </div>
    </div>`;

  // ── Attach event listeners ────────────────────────────────
  const searchInput = container.querySelector('#product-search');
  if (searchInput) {
    searchInput.addEventListener('input', e => {
      _activeProductIndex = 0;
      _renderGrid(e.target.value);
    });

    searchInput.addEventListener('keydown', e => {
      // 1. Enter: Check barcode scan first, then auto-add single match or add currently highlighted product (only plain Enter, not Ctrl+Enter / Cmd+Enter)
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const val = searchInput.value.trim();
        if (val) {
          const match = findItemByBarcode(_inventory, val);
          if (match && match.item) {
            e.preventDefault();
            const item = match.item;
            if (match.variantType === 'color_variant' && match.variant) {
              const v = match.variant;
              const cartKey = item.id + '__' + v.color + (v.size ? '__' + v.size : '');
              if (_cart.has(cartKey)) {
                const cItem = _cart.get(cartKey);
                if (!_tryIncrementCartItem(cItem, v.qty)) return;
              } else {
                if (v.qty <= 0) { toast('Item is out of stock', 'error'); return; }
                _cart.set(cartKey, {
                  id: item.id, cartKey, name: item.name,
                  price: Number(v.price || item.price),
                  purchase_price: Number(v.purchase_price || item.purchase_price || 0),
                  unit: item.unit || 'pcs', qty: 1,
                  sizeKey: v.color + (v.size ? '/' + v.size : ''),
                  sizeLabel: v.color + (v.size ? ' · ' + v.size : '')
                });
              }
              toast(`Added: ${item.name} (${v.color}${v.size ? ' · ' + v.size : ''})`);
            } else if (match.variantType === 'size_variant' && match.variant) {
              const s = match.variant;
              const cartKey = item.id + '::' + match.sizeKey;
              const sizeLabel = s.color ? s.label + ' · ' + s.color : s.label;
              if (_cart.has(cartKey)) {
                const cItem = _cart.get(cartKey);
                if (!_tryIncrementCartItem(cItem, s.stock)) return;
              } else {
                if (s.stock <= 0) { toast('Item is out of stock', 'error'); return; }
                _cart.set(cartKey, {
                  id: item.id, cartKey, name: item.name,
                  price: Number(s.price || item.price),
                  purchase_price: Number(s.purchase_price || item.purchase_price || 0),
                  unit: 'pcs', qty: 1,
                  sizeKey: match.sizeKey, sizeLabel
                });
              }
              toast(`Added: ${item.name} (${sizeLabel})`);
            } else {
              if (item.has_colors && item.variants && item.variants.length > 0) {
                _showVariantPicker(container, item);
                return;
              }
              if (item.hasSizes && item.sizes && Object.keys(item.sizes).length > 0) {
                _showSizePicker(container, item);
                return;
              }
              const maxStock = Number(item.stock ?? 0);
              if (maxStock <= 0) {
                toast('Item is out of stock', 'error');
                return;
              }
              if (_cart.has(item.id)) {
                const cItem = _cart.get(item.id);
                if (!_tryIncrementCartItem(cItem, maxStock)) return;
              } else {
                _cart.set(item.id, {
                  id: item.id, cartKey: item.id, name: item.name,
                  price: Number(item.price),
                  purchase_price: Number(item.purchase_price || 0),
                  unit: item.unit || 'pc', qty: 1,
                  sizeKey: null, sizeLabel: null
                });
              }
              toast(`Added: ${item.name}`);
            }
            searchInput.value = '';
            _activeProductIndex = 0;
            _renderGrid('');
            _refresh(container);
            return;
          }
        }

        if (_currentFilteredProducts.length === 1) {
          e.preventDefault();
          const target = _currentFilteredProducts[0];
          _selectProduct(container, target);
          searchInput.value = '';
          _activeProductIndex = 0;
          _renderGrid('');
          return;
        }
        if (_currentFilteredProducts.length > 1) {
          e.preventDefault();
          const target = _currentFilteredProducts[_activeProductIndex] || _currentFilteredProducts[0];
          if (target) {
            _selectProduct(container, target);
            searchInput.value = '';
            _activeProductIndex = 0;
            _renderGrid('');
          }
          return;
        }
      }

      // 2. 4-way arrow navigation: Left, Right, Up, Down across the product grid
      if (!e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
        if (_handleGridArrowNavigation(e.key, grid)) {
          e.preventDefault();
          return;
        }
      }

      // 3. Alt + 1..5: Quick pick matching index
      if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= '1' && e.key <= '5') {
        const num = parseInt(e.key, 10);
        const targetIdx = num - 1;
        if (_currentFilteredProducts[targetIdx]) {
          e.preventDefault();
          e.stopPropagation();
          _selectProduct(container, _currentFilteredProducts[targetIdx]);
          searchInput.value = '';
          _activeProductIndex = 0;
          _renderGrid('');
          return;
        }
      }
    });
  }

  container.querySelector('#billing-type-filter')
    .addEventListener('change', e => {
      _billingTypeFilter = e.target.value;
      _activeProductIndex = 0;
      _renderGrid(container.querySelector('#product-search')?.value ?? '');
    });
  container.querySelector('#billing-brand-filter')
    .addEventListener('change', e => {
      _billingbrandFilter = e.target.value;
      _activeProductIndex = 0;
      _renderGrid(container.querySelector('#product-search')?.value ?? '');
    });

  container.querySelector('#discount-val')
    .addEventListener('input', _updateTotals);

  container.querySelector('#disc-pct').addEventListener('click', () => {
    _discMode = 'pct';
    container.querySelector('#disc-pct').classList.add('active');
    container.querySelector('#disc-inr').classList.remove('active');
    _updateTotals();
  });
  container.querySelector('#disc-inr').addEventListener('click', () => {
    _discMode = 'inr';
    container.querySelector('#disc-inr').classList.add('active');
    container.querySelector('#disc-pct').classList.remove('active');
    _updateTotals();
  });

  // Delegated — product grid: card tap + stepper buttons
  const grid = container.querySelector('#product-grid');
  const handleGridClick = e => {
    const stepBtn = e.target.closest('[data-step]');
    const card    = e.target.closest('.product-card');
    if (stepBtn) {
      e.stopPropagation();
      const id   = stepBtn.dataset.id;
      const item = _cart.get(id);
      if (!item) return;
      if (stepBtn.dataset.step === 'inc') {
        if (!_tryIncrementCartItem(item)) return;
      } else {
        item.qty--;
      }
      if (item.qty <= 0) _cart.delete(id);
      _refresh(container);
      return;
    }
    if (card && card.getAttribute('aria-disabled') !== 'true') {
      const id  = card.dataset.id;
      const inv = _inventory.find(p => p.id === id);
      if (inv) _selectProduct(container, inv);
    }
  };
  grid.addEventListener('click', handleGridClick);
  grid.addEventListener('keydown', e => {
    if (!e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
      if (_handleGridArrowNavigation(e.key, grid)) {
        e.preventDefault();
        return;
      }
    }
    if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      e.preventDefault();
      handleGridClick(e);
    }
  });

  // Delegated — cart rows: stepper + remove
  container.querySelector('#cart-rows').addEventListener('click', e => {
    const btn = e.target.closest('[data-cart]');
    if (!btn) return;
    const id   = btn.dataset.id;
    const item = _cart.get(id);
    if (!item) return;
    const action = btn.dataset.cart;
    if (action === 'inc') {
      if (!_tryIncrementCartItem(item)) return;
    }
    else if (action === 'dec') { item.qty--; if (item.qty <= 0) _cart.delete(id); }
    else if (action === 'remove') { _cart.delete(id); }
    _refresh(container);
  });

  container.querySelector('#submit-btn')
    .addEventListener('click', () => _handleSubmit(container));

  // Mobile cart bar — "View Cart" scrolls to cart panel
  container.querySelector('#mcb-toggle')
    ?.addEventListener('click', () => {
      document.querySelector('.billing-cart-panel')
        ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });

  container.querySelector('#adhoc-item-btn')
    .addEventListener('click', () => _showAdhocItemForm(container));

  _loadInventory(container);

  // Load customers for phone autocomplete (only when customers.view is enabled)
  if (can(_rbac, 'customers.view')) {
    _loadCustomers().then(() => {
      const dl = document.getElementById('phone-suggestions');
      if (dl) {
        dl.innerHTML = _customers
          .map(c => `<option value="${escapeHtml(c.phone)}">${escapeHtml(c.name)}</option>`)
          .join('');
      }
    });
  }

  // Track manual edits to customer name so auto-fill doesn't overwrite user input
  const custNameInput = container.querySelector('#customer-name');
  if (custNameInput) {
    custNameInput.addEventListener('input', () => {
      custNameInput.dataset.autofilled = 'false';
    });
  }

  // Phone input: auto-fill/clear/update name when phone changes (works for all roles via phone index)
  let _phoneLookupSeq = 0;
  container.querySelector('#customer-phone').addEventListener('input', async e => {
    const raw   = e.target.value.trim();
    const errEl = document.getElementById('phone-err');
    const norm  = raw ? normalizeIndianPhone(raw) : null;
    if (raw) {
      if (errEl) errEl.style.display = norm === false ? 'block' : 'none';
    } else {
      if (errEl) errEl.style.display = 'none';
    }

    const nameEl = document.getElementById('customer-name');
    const applyMatch = (match) => {
      if (!nameEl) return;
      if (match) {
        if (!nameEl.value || nameEl.dataset.autofilled === 'true') {
          nameEl.value = match.name || '';
          nameEl.dataset.autofilled = 'true';
        }
      } else if (nameEl.dataset.autofilled === 'true') {
        nameEl.value = '';
        nameEl.dataset.autofilled = 'false';
      }
    };

    let match = findCustomerByPhone(_customers, raw);
    if (match) {
      applyMatch(match);
      return;
    }

    // Clear previously auto-filled name immediately if digits were removed / no longer match
    applyMatch(null);

    // For roles without customers.view (e.g. cashier), do single-doc index lookup when phone is valid
    if (raw && norm && norm !== false) {
      const seq = ++_phoneLookupSeq;
      const hit = await lookupCustomerByPhone(raw);
      if (seq !== _phoneLookupSeq) return; // stale response
      const currentRaw = document.getElementById('customer-phone')?.value.trim() || '';
      if (currentRaw !== raw) return;
      if (hit) {
        if (!findCustomerByPhone(_customers, raw)) {
          _customers.push(hit);
        }
        applyMatch(hit);
      }
    }
  });

  // Payment mode buttons
  container.querySelector('.pay-mode-group').addEventListener('click', e => {
    const btn = e.target.closest('.pay-mode-btn');
    if (!btn) return;
    _paymentMode = btn.dataset.mode;
    container.querySelectorAll('.pay-mode-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const splitEl = container.querySelector('#pay-split-inputs');
    if (splitEl) splitEl.style.display = _paymentMode === 'split' ? 'block' : 'none';
    if (_paymentMode === 'split') _updateTotals(); // refresh balance hint on switch
  });

  // Split inputs — live balance hint
  ['split-cash', 'split-upi', 'split-card'].forEach(id => {
    container.querySelector(`#${id}`)?.addEventListener('input', _updateTotals);
  });

  // Split fill buttons & quick auto-fill
  container.addEventListener('click', e => {
    const fillBtn = e.target.closest('.btn-split-fill');
    if (fillBtn) {
      const targetId = fillBtn.dataset.target;
      const targetInput = container.querySelector(`#${targetId}`);
      if (targetInput) {
        const subtotal = [..._cart.values()].reduce((s, i) => s + i.price * i.qty, 0);
        const discRaw  = parseFloat(document.getElementById('discount-val')?.value) || 0;
        const disc     = _discMode === 'pct'
          ? subtotal * Math.min(Math.max(discRaw, 0), 100) / 100
          : Math.min(Math.max(discRaw, 0), subtotal);
        const total    = Math.max(0, subtotal - disc);

        const otherIds = ['split-cash', 'split-upi', 'split-card'].filter(id => id !== targetId);
        const othersSum = otherIds.reduce((sum, id) => {
          return sum + (parseFloat(document.getElementById(id)?.value) || 0);
        }, 0);

        const needed = Math.max(0, +(total - othersSum).toFixed(2));
        targetInput.value = needed > 0 ? needed : '';
        _updateTotals();
        targetInput.focus();
      }
      return;
    }

    const quickBalBtn = e.target.closest('.btn-split-quick-balance');
    if (quickBalBtn) {
      const subtotal = [..._cart.values()].reduce((s, i) => s + i.price * i.qty, 0);
      const discRaw  = parseFloat(document.getElementById('discount-val')?.value) || 0;
      const disc     = _discMode === 'pct'
        ? subtotal * Math.min(Math.max(discRaw, 0), 100) / 100
        : Math.min(Math.max(discRaw, 0), subtotal);
      const total    = Math.max(0, subtotal - disc);

      const splitIds = ['split-cash', 'split-upi', 'split-card'];
      const values = splitIds.map(id => parseFloat(document.getElementById(id)?.value) || 0);
      const currentSum = values.reduce((a, b) => a + b, 0);
      const remaining = +(total - currentSum).toFixed(2);
      if (remaining > 0) {
        const emptyIdx = values.findIndex(v => v === 0);
        const targetId = emptyIdx !== -1 ? splitIds[emptyIdx] : 'split-card';
        const targetInput = document.getElementById(targetId);
        if (targetInput) {
          const currentVal = parseFloat(targetInput.value) || 0;
          targetInput.value = +(currentVal + remaining).toFixed(2);
          _updateTotals();
          targetInput.focus();
        }
      }
    }
  });

}

// ── Fast Product Selection & Keyboard Navigation Helper ─────
function _selectProduct(container, inv) {
  if (!inv) return;
  if (inv.has_colors && inv.variants && inv.variants.length > 0) {
    _showVariantPicker(container, inv);
    return;
  }
  if (inv.hasSizes && inv.sizes && Object.keys(inv.sizes).length > 0) {
    _showSizePicker(container, inv);
    return;
  }
  const maxStock = Number(inv.stock ?? 0);
  if (maxStock <= 0) {
    toast('Item is out of stock', 'error');
    return;
  }
  if (!_cart.has(inv.id)) {
    _cart.set(inv.id, {
      id: inv.id,
      cartKey: inv.id,
      name: inv.name,
      price: Number(inv.price),
      purchase_price: Number(inv.purchase_price || 0),
      unit: inv.unit || 'pc',
      qty: 1,
      sizeKey: null,
      sizeLabel: null
    });
  } else {
    const item = _cart.get(inv.id);
    if (!_tryIncrementCartItem(item, maxStock)) return;
  }
  _refresh(container);
}

function _updateActiveProductHighlight(grid) {
  if (!grid) grid = document.getElementById('product-grid');
  if (!grid) return;
  const cards = grid.querySelectorAll('.product-card');
  cards.forEach((c, i) => {
    const isAct = i === _activeProductIndex;
    c.classList.toggle('product-card--active', isAct);
    if (isAct) {
      c.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });
}

function _getGridColumnsCount(grid) {
  if (!grid) grid = document.getElementById('product-grid');
  if (!grid) return 1;
  const cards = grid.querySelectorAll('.product-card');
  if (cards.length <= 1) return 1;
  const firstTop = cards[0].offsetTop;
  let cols = 0;
  for (const c of cards) {
    if (Math.abs(c.offsetTop - firstTop) < 6) cols++;
    else break;
  }
  return cols || 1;
}

function _handleGridArrowNavigation(key, grid = document.getElementById('product-grid')) {
  const total = _currentFilteredProducts.length;
  if (total <= 0) return false;

  const cols = _getGridColumnsCount(grid);

  if (key === 'ArrowRight') {
    _activeProductIndex = (_activeProductIndex + 1) % total;
    _updateActiveProductHighlight(grid);
    return true;
  }
  if (key === 'ArrowLeft') {
    _activeProductIndex = (_activeProductIndex - 1 + total) % total;
    _updateActiveProductHighlight(grid);
    return true;
  }
  if (key === 'ArrowDown') {
    if (_activeProductIndex + cols < total) {
      _activeProductIndex += cols;
    } else {
      _activeProductIndex = _activeProductIndex % cols;
    }
    _updateActiveProductHighlight(grid);
    return true;
  }
  if (key === 'ArrowUp') {
    if (_activeProductIndex - cols >= 0) {
      _activeProductIndex -= cols;
    } else {
      const col = _activeProductIndex % cols;
      let target = col + Math.floor((total - 1) / cols) * cols;
      if (target >= total) target -= cols;
      _activeProductIndex = Math.max(0, target);
    }
    _updateActiveProductHighlight(grid);
    return true;
  }
  return false;
}

// ── Variant Picker Keyboard Navigation (4-Way Arrows, Enter, Alt+1..5) ──
function _attachVariantKeyboardNav(sheet, selectableRows) {
  if (!sheet || !selectableRows || selectableRows.length === 0) return;

  let activeIndex = 0;

  function setActive(newIdx) {
    if (selectableRows.length === 0) return;
    activeIndex = (newIdx + selectableRows.length) % selectableRows.length;
    selectableRows.forEach((r, i) => {
      const isAct = i === activeIndex;
      r.classList.toggle('variant-option-row--active', isAct);
      if (isAct) {
        r.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        try { r.focus(); } catch (_) {}
      }
    });
  }

  // Initial highlight on first in-stock variant
  requestAnimationFrame(() => {
    setActive(0);
  });

  // Mouse hover synchronization
  selectableRows.forEach((row, i) => {
    row.addEventListener('mouseenter', () => {
      setActive(i);
    });
  });

  // Keyboard navigation on sheet (Arrows, Enter, Alt+1..5)
  sheet.addEventListener('keydown', (e) => {
    if (selectableRows.length === 0) return;

    // ArrowDown or ArrowRight: next option
    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      setActive(activeIndex + 1);
      return;
    }

    // ArrowUp or ArrowLeft: previous option
    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      setActive(activeIndex - 1);
      return;
    }

    // Enter or Space: choose active variant
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      if (selectableRows[activeIndex]) {
        selectableRows[activeIndex].click();
      }
      return;
    }

    // Alt + 1..5: direct quick pick
    if (e.altKey && e.key >= '1' && e.key <= '5') {
      const num = parseInt(e.key, 10);
      const target = selectableRows[num - 1];
      if (target) {
        e.preventDefault();
        e.stopPropagation();
        target.click();
        return;
      }
    }
  });
}

// ── Refresh grid + cart together ─────────────────────────────
function _refresh(container) {
  const q = container.querySelector('#product-search')?.value ?? '';
  _renderGrid(q);
  _renderCartRows();
}

// ── Render 2-column product grid ─────────────────────────────
function _renderGrid(query = '') {
  const grid = document.getElementById('product-grid');
  if (!grid) return;
  const q     = query.trim().toLowerCase();
  const items = q ? _inventory.filter(p => p.name.toLowerCase().includes(q) || (p.barcode && String(p.barcode).toLowerCase().includes(q))) : _inventory;

  // Populate filter dropdowns from all inventory items
  const typeEl   = document.getElementById('billing-type-filter');
  const brandEl = document.getElementById('billing-brand-filter');
  if (typeEl) {
    const types = [...new Set(_inventory.map(p => p.type || '').filter(Boolean))].sort();
    const cur = typeEl.value;
    typeEl.innerHTML = '<option value="">All Types</option>' +
      types.map(t => `<option value="${escapeHtml(t)}"${t === cur ? ' selected' : ''}>${escapeHtml(t)}</option>`).join('');
    if (!types.includes(cur)) { typeEl.value = ''; _billingTypeFilter = ''; }
    typeEl.classList.toggle('has-value', !!_billingTypeFilter);
  }
  if (brandEl) {
    const brands = [...new Set(_inventory.map(p => p.brand || '').filter(Boolean))].sort();
    const cur = brandEl.value;
    brandEl.innerHTML = '<option value="">All Brands</option>' +
      brands.map(b => `<option value="${escapeHtml(b)}"${b === cur ? ' selected' : ''}>${escapeHtml(b)}</option>`).join('');
    if (!brands.includes(cur)) { brandEl.value = ''; _billingbrandFilter = ''; }
    brandEl.classList.toggle('has-value', !!_billingbrandFilter);
  }

  // Apply type/brand filter
  let filteredItems = items;
  if (_billingTypeFilter)   filteredItems = filteredItems.filter(p => (p.type   ?? '') === _billingTypeFilter);
  if (_billingbrandFilter) filteredItems = filteredItems.filter(p => (p.brand ?? '') === _billingbrandFilter);

  _currentFilteredProducts = filteredItems;
  if (_activeProductIndex >= filteredItems.length) {
    _activeProductIndex = 0;
  }

  if (_inventory.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;padding-top:48px;">
        <div style="margin-bottom:12px;color:var(--text-muted);"><svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><polyline points="3.27 6.96 12 12.01 20.73 6.96"/><line x1="12" y1="22.08" x2="12" y2="12"/></svg></div>
        <p style="font-weight:600;color:var(--text-primary);margin-bottom:4px;">
          No products yet
        </p>
        <p style="font-size:0.8rem;">Add items in the Inventory tab (coming soon)</p>
      </div>`;
    return;
  }
  if (items.length === 0) {
    grid.innerHTML = `
      <div class="empty-state" style="grid-column:1/-1;padding-top:48px;">
        <div style="margin-bottom:12px;color:var(--text-muted);"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg></div>
        <p>No results for &ldquo;${escapeHtml(query)}&rdquo;</p>
      </div>`;
    return;
  }

  grid.innerHTML = filteredItems.map((item, idx) => {
    const inCartCheck = item.has_colors
      ? [..._cart.keys()].some(k => k.startsWith(item.id + '__'))
      : item.hasSizes
      ? [..._cart.keys()].some(k => k.startsWith(item.id + '::'))
      : _cart.has(item.id);
    const cartItem = inCartCheck
      ? ((item.has_colors || item.hasSizes)
          ? { qty: [..._cart.values()].filter(e => e.id === item.id).reduce((s, e) => s + e.qty, 0) }
          : _cart.get(item.id))
      : null;
    const inCart   = !!cartItem;
    const qty      = cartItem?.qty ?? 0;
    const stock    = (item.has_colors && item.variants)
      ? item.variants.reduce((s, v) => s + v.qty, 0)
      : (item.hasSizes && item.sizes)
        ? Object.values(item.sizes).reduce((s, v) => s + (v.stock ?? 0), 0)
        : Number(item.stock ?? 0);
    const lowStock = stock > 0 && stock <= 5;
    const noStock  = stock === 0;
    const stockBadge = noStock
      ? '<span class="badge badge-red">Out of stock</span>'
      : lowStock
        ? `<span class="badge badge-orange">${stock} left</span>`
        : '';
    const isActive = idx === _activeProductIndex;
    const keyBadge = idx < 5
      ? `<span class="product-card-keybadge" title="Press Alt+${idx + 1} to select">Alt+${idx + 1}</span>`
      : '';
    // NOTE: use <div role="button"> not <button> — nested buttons are invalid HTML
    //       and browsers eject inner buttons outside the parent card.
    return `
      <div class="product-card${inCart ? ' in-cart' : ''}${noStock ? ' disabled' : ''}${isActive ? ' product-card--active' : ''}"
        data-id="${escapeHtml(item.id)}"
        data-index="${idx}"
        role="button" tabindex="${noStock ? '-1' : '0'}"
        aria-label="${escapeHtml(item.name)}, ${CURRENCY}${Number(item.price)}"
        aria-disabled="${noStock}">
        ${keyBadge}
        <div class="product-card-name">${escapeHtml(item.name)}</div>
        ${item.barcode ? `<div style="font-size:0.7rem;color:var(--text-muted);font-family:monospace;margin-top:1px;">🏷️ ${escapeHtml(item.barcode)}</div>` : ''}
        ${stockBadge}
        ${(!item.has_colors && item.color) ? `<div style="margin-bottom:2px;"><span style="display:inline-block;font-size:0.7rem;background:var(--bg-surface);color:var(--text-secondary);border:1px solid var(--border);border-radius:4px;padding:1px 5px;">${escapeHtml(item.color)}</span></div>` : ''}
        <div class="product-card-footer">
          <div>
            <span class="product-card-price">${CURRENCY}${Number(item.price)}</span>
            <span class="product-card-stock">/${escapeHtml(item.unit || 'pc')}</span>
          </div>
          ${((item.has_colors || item.hasSizes) && inCart) ? `
            <span style="font-size:0.75rem;color:var(--primary);font-weight:600;">In cart ✓</span>` :
            inCart ? `
            <div class="card-qty-ctrl" role="group" aria-label="Quantity">
              <button class="card-qty-btn" data-step="dec" data-id="${escapeHtml(item.id)}" aria-label="Decrease">−</button>
              <span class="card-qty-num">${qty}</span>
              <button class="card-qty-btn" data-step="inc" data-id="${escapeHtml(item.id)}" aria-label="Increase"${qty >= stock ? ' disabled title="Maximum stock reached"' : ''}>+</button>
            </div>` : `
            <span class="product-card-add">+ Add</span>`}
        </div>
      </div>`;
  }).join('');
}

// ── Render cart item rows ─────────────────────────────────────
function _renderCartRows() {
  const rows     = document.getElementById('cart-rows');
  const emptyEl  = document.getElementById('cart-empty');
  if (!rows) return;

  if (_cart.size === 0) {
    rows.innerHTML = '';
    if (emptyEl) emptyEl.style.display = '';
    _updateMobileCartBar(0, 0);
    _updateTotals();
    return;
  }
  if (emptyEl) emptyEl.style.display = 'none';

  rows.innerHTML = [..._cart.values()].map(item => {
    const maxStock = _getAvailableStock(item);
    const atMax = item.qty >= maxStock;
    return `
    <div class="cart-item cart-item-enter">
      <div>
        <div class="cart-item-name">${escapeHtml(item.name)}</div>
        ${item.sizeLabel ? `<div style="font-size:0.75rem;color:var(--text-secondary);margin-top:2px;">${escapeHtml(item.sizeLabel)}</div>` : ''}
      </div>
      <div class="cart-qty-control">
        <button class="cart-qty-btn" data-cart="dec" data-id="${escapeHtml(item.cartKey || item.id)}" aria-label="Decrease">−</button>
        <span style="min-width:28px;text-align:center;font-size:0.875rem;font-weight:600;font-variant-numeric:tabular-nums;">${item.qty}</span>
        <button class="cart-qty-btn" data-cart="inc" data-id="${escapeHtml(item.cartKey || item.id)}" aria-label="Increase"${atMax ? ' disabled title="Maximum stock reached"' : ''}>+</button>
      </div>
      <span style="font-size:0.875rem;font-weight:600;color:var(--primary);font-variant-numeric:tabular-nums;white-space:nowrap;">${CURRENCY}${(item.price * item.qty).toFixed(2)}</span>
      <button class="cart-remove-btn" data-cart="remove" data-id="${escapeHtml(item.cartKey || item.id)}" aria-label="Remove ${escapeHtml(item.name)}">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
      </button>
    </div>`;
  }).join('');

  const subtotal = [..._cart.values()].reduce((s, i) => s + i.price * i.qty, 0);
  _updateMobileCartBar(_cart.size, subtotal);
  _updateTotals();
}

// ── Mobile cart bar ───────────────────────────────────────────
function _updateMobileCartBar(count, subtotal) {
  const bar     = document.getElementById('mobile-cart-bar');
  const countEl = document.getElementById('mcb-count');
  const totalEl = document.getElementById('mcb-total');
  if (!bar) return;
  if (count === 0) { bar.style.display = 'none'; return; }
  bar.style.display = '';
  if (countEl) countEl.textContent = `${count} item${count !== 1 ? 's' : ''}`;
  if (totalEl) totalEl.textContent = `${CURRENCY}${subtotal.toLocaleString(LOCALE, { minimumFractionDigits: 2 })}`;
}

// ── Update order totals + submit button ───────────────────────
function _updateTotals() {
  const subtotal = [..._cart.values()].reduce((s, i) => s + i.price * i.qty, 0);
  const discRaw  = parseFloat(document.getElementById('discount-val')?.value) || 0;
  const disc     = _discMode === 'pct'
    ? subtotal * Math.min(Math.max(discRaw, 0), 100) / 100
    : Math.min(Math.max(discRaw, 0), subtotal);
  const total    = Math.max(0, subtotal - disc);
  const fmt      = v => `${CURRENCY}${v.toLocaleString(LOCALE, { minimumFractionDigits: 2 })}`;
  const $        = id => document.getElementById(id);

  if ($('subtotal-val')) $('subtotal-val').textContent = fmt(subtotal);
  if ($('total-val'))    $('total-val').textContent    = fmt(total);
  const dl = $('disc-line');
  if (dl) {
    dl.style.display = disc > 0 ? 'flex' : 'none';
    if ($('disc-val')) $('disc-val').textContent = `−${fmt(disc)}`;
  }
  // Update split balance hint
  _updateSplitBalance(total);

  // If error banner was previously showing split mismatch, clear it once split matches
  const errEl = $('submit-err');
  if (errEl && errEl.textContent.includes('Split amounts')) {
    const cash = parseFloat($('split-cash')?.value) || 0;
    const upi  = parseFloat($('split-upi')?.value)  || 0;
    const card = parseFloat($('split-card')?.value) || 0;
    if (Math.abs((cash + upi + card) - total) < 0.01) {
      errEl.style.display = 'none';
    }
  }
}


// ── Live split balance hint ───────────────────────────────────
function _updateSplitBalance(total) {
  const balEl = document.getElementById('split-balance');
  if (!balEl) return;
  const cash = parseFloat(document.getElementById('split-cash')?.value) || 0;
  const upi  = parseFloat(document.getElementById('split-upi')?.value)  || 0;
  const card = parseFloat(document.getElementById('split-card')?.value) || 0;
  const entered   = +(cash + upi + card).toFixed(2);
  const remaining = +(total - entered).toFixed(2);

  if (entered === 0) {
    balEl.innerHTML = `<span>Total to split: <strong>${CURRENCY}${total.toFixed(2)}</strong></span>`;
    balEl.style.color = 'var(--text-secondary)';
    balEl.style.background = 'transparent';
  } else if (Math.abs(remaining) < 0.01) {
    balEl.innerHTML = `<span>✓ Split matches total</span>`;
    balEl.style.color = 'var(--success-text, #15803d)';
    balEl.style.background = 'var(--success-bg, #f0fdf4)';
  } else if (remaining > 0) {
    balEl.innerHTML = `<span>${CURRENCY}${remaining.toFixed(2)} still to allocate</span><button type="button" class="btn-split-quick-balance" style="background:none;border:none;color:var(--primary);cursor:pointer;font-size:0.8rem;font-weight:600;padding:2px 6px;border-radius:4px;text-decoration:underline;">Auto-fill</button>`;
    balEl.style.color = 'var(--warning-text, #b45309)';
    balEl.style.background = 'var(--warning-bg, #fffbeb)';
  } else {
    balEl.innerHTML = `<span>Over by ${CURRENCY}${Math.abs(remaining).toFixed(2)}</span>`;
    balEl.style.color = 'var(--danger-text, #b91c1c)';
    balEl.style.background = 'var(--danger-bg, #fef2f2)';
  }
}

// ── Color/size variant picker (Phase-27) ─────────────────────
function _showVariantPicker(container, inv) {
  const title = (inv.has_sizes ? 'Select Color & Size' : 'Select Color') + ' — ' + inv.name;
  const { sheet, close: _close } = createModalShell({ title, size: 'md' });
  const body = document.createElement('div');
  body.className = 'modal-body';
  const optionsList = document.createElement('div');

  const selectableRows = [];

  if (inv.has_sizes) {
    // Group by color, then show sizes under each
    const colorGroups = {};
    inv.variants.forEach(v => {
      if (!colorGroups[v.color]) colorGroups[v.color] = [];
      colorGroups[v.color].push(v);
    });
    Object.entries(colorGroups).forEach(([color, sizeVariants]) => {
      const colorHeader = document.createElement('div');
      colorHeader.style.cssText = 'font-size:0.85rem;font-weight:600;color:var(--text-secondary);margin:10px 0 6px;';
      colorHeader.textContent = color;
      optionsList.appendChild(colorHeader);
      sizeVariants.forEach(v => {
        const outOfStock = v.qty <= 0;
        const row = document.createElement('div');
        row.className = 'variant-option-row' + (outOfStock ? ' disabled' : '');
        row.setAttribute('role', 'button');
        row.setAttribute('tabindex', outOfStock ? '-1' : '0');
        row.setAttribute('aria-disabled', String(outOfStock));

        const sizeLabel = document.createElement('div');
        sizeLabel.style.cssText = 'font-weight:700;font-size:0.9rem;color:var(--text-primary);display:flex;align-items:center;';
        sizeLabel.textContent = v.size;

        const stockEl = document.createElement('div');
        stockEl.style.cssText = 'font-size:0.8rem;color:var(--text-secondary);display:flex;align-items:center;gap:6px;';
        stockEl.textContent = v.qty + ' in stock';

        if (!outOfStock) {
          const rowIdx = selectableRows.length;
          selectableRows.push(row);
          if (rowIdx < 5) {
            const badge = document.createElement('span');
            badge.className = 'variant-keybadge';
            badge.textContent = `Alt+${rowIdx + 1}`;
            stockEl.appendChild(badge);
          }
          row.addEventListener('click', () => {
            const cartKey = inv.id + '__' + v.color + '__' + v.size;
            if (_cart.has(cartKey)) {
              const item = _cart.get(cartKey);
              if (!_tryIncrementCartItem(item, v.qty)) return;
            } else {
              _cart.set(cartKey, { id: inv.id, cartKey, name: inv.name,
                price: Number(inv.price),
                purchase_price: Number(v.purchase_price || inv.purchase_price || 0),
                unit: inv.unit || 'pcs', qty: 1,
                sizeKey: v.color + '/' + v.size, sizeLabel: v.color + ' · ' + v.size });
            }
            _close(true);
            _refresh(container);
          });
        }
        row.appendChild(sizeLabel);
        row.appendChild(stockEl);
        optionsList.appendChild(row);
      });
    });
  } else {
    // Colors only
    inv.variants.forEach(v => {
      const outOfStock = v.qty <= 0;
      const row = document.createElement('div');
      row.className = 'variant-option-row' + (outOfStock ? ' disabled' : '');
      row.setAttribute('role', 'button');
      row.setAttribute('tabindex', outOfStock ? '-1' : '0');
      row.setAttribute('aria-disabled', String(outOfStock));

      const colorLbl = document.createElement('div');
      colorLbl.style.cssText = 'font-weight:700;font-size:0.95rem;color:var(--text-primary);display:flex;align-items:center;';
      colorLbl.textContent = v.color;

      const stockEl = document.createElement('div');
      stockEl.style.cssText = 'font-size:0.8rem;color:var(--text-secondary);white-space:nowrap;display:flex;align-items:center;gap:6px;';
      stockEl.textContent = v.qty + ' in stock';

      if (!outOfStock) {
        const rowIdx = selectableRows.length;
        selectableRows.push(row);
        if (rowIdx < 5) {
          const badge = document.createElement('span');
          badge.className = 'variant-keybadge';
          badge.textContent = `Alt+${rowIdx + 1}`;
          stockEl.appendChild(badge);
        }
        row.addEventListener('click', () => {
          const cartKey = inv.id + '__' + v.color;
          if (_cart.has(cartKey)) {
            const item = _cart.get(cartKey);
            if (!_tryIncrementCartItem(item, v.qty)) return;
          } else {
            _cart.set(cartKey, { id: inv.id, cartKey, name: inv.name,
              price: Number(inv.price),
              purchase_price: Number(v.purchase_price || inv.purchase_price || 0),
              unit: inv.unit || 'pcs', qty: 1,
              sizeKey: v.color, sizeLabel: v.color });
          }
          _close(true);
          _refresh(container);
        });
      }
      row.appendChild(colorLbl);
      row.appendChild(stockEl);
      optionsList.appendChild(row);
    });
  }

  _attachVariantKeyboardNav(sheet, selectableRows);

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.className = 'btn btn-secondary btn-full';
  cancelBtn.style.marginTop = '12px';
  cancelBtn.addEventListener('click', () => _close(true));

  body.appendChild(optionsList);
  body.appendChild(cancelBtn);
  sheet.appendChild(body);
}

// ── Size picker sheet for sized inventory items ────────────────────
function _showSizePicker(container, inv) {
  const { sheet, close: _close } = createModalShell({ title: 'Select Size — ' + inv.name, size: 'md' });
  const body = document.createElement('div');
  body.className = 'modal-body';
  const optionsList = document.createElement('div');
  optionsList.className = 'variant-options-list';

  const selectableRows = [];

  Object.entries(inv.sizes).forEach(([sizeKey, sizeData]) => {
    const outOfStock = sizeData.stock <= 0;
    const row = document.createElement('div');
    row.className = 'variant-option-row' + (outOfStock ? ' disabled' : '');
    row.setAttribute('role', 'button');
    row.setAttribute('tabindex', outOfStock ? '-1' : '0');
    row.setAttribute('aria-disabled', String(outOfStock));

    const info = document.createElement('div');
    const sizeLabelEl = document.createElement('div');
    sizeLabelEl.style.cssText = 'font-weight:700;font-size:0.95rem;color:var(--text-primary);';
    sizeLabelEl.textContent = sizeData.color ? sizeData.label + ' · ' + sizeData.color : sizeData.label;
    const meta = document.createElement('div');
    meta.style.cssText = 'font-size:0.78rem;color:var(--text-secondary);margin-top:2px;';
    const parts = [];
    if (sizeData.width) parts.push('W: ' + sizeData.width);
    if (sizeData.psi)   parts.push('PSI: ' + sizeData.psi);
    meta.textContent = parts.join(' · ');
    info.appendChild(sizeLabelEl);
    if (parts.length) info.appendChild(meta);

    const stockEl = document.createElement('div');
    stockEl.style.cssText = 'font-size:0.8rem;color:var(--text-secondary);white-space:nowrap;display:flex;align-items:center;gap:6px;';
    stockEl.textContent = sizeData.stock + ' in stock';

    if (!outOfStock) {
      const rowIdx = selectableRows.length;
      selectableRows.push(row);
      if (rowIdx < 5) {
        const badge = document.createElement('span');
        badge.className = 'variant-keybadge';
        badge.textContent = `Alt+${rowIdx + 1}`;
        stockEl.appendChild(badge);
      }
      row.addEventListener('click', () => {
        const cartKey = inv.id + '::' + sizeKey;
        const sizeLabel = sizeData.color ? sizeData.label + ' · ' + sizeData.color : sizeData.label;
        if (_cart.has(cartKey)) {
          const item = _cart.get(cartKey);
          if (!_tryIncrementCartItem(item, sizeData.stock)) return;
        } else {
          _cart.set(cartKey, { id: inv.id, cartKey, name: inv.name,
            price: Number(inv.price),
            purchase_price: Number(sizeData.purchase_price || inv.purchase_price || 0),
            unit: 'pcs', qty: 1,
            sizeKey, sizeLabel });
        }
        _close(true);
        _refresh(container);
      });
    }
    row.appendChild(info);
    row.appendChild(stockEl);
    optionsList.appendChild(row);
  });

  _attachVariantKeyboardNav(sheet, selectableRows);

  const cancelBtn = document.createElement('button');
  cancelBtn.textContent = 'Cancel';
  cancelBtn.className = 'btn btn-secondary btn-full';
  cancelBtn.style.marginTop = '12px';
  cancelBtn.addEventListener('click', () => _close(true));

  body.appendChild(optionsList);
  body.appendChild(cancelBtn);
  sheet.appendChild(body);
}


// ── Ad-hoc item entry bottom-sheet ───────────────────────────
function _showAdhocItemForm(container) {
  const { sheet, close: _close } = createModalShell({ title: 'Add Other Item', size: 'md' });
  const body = document.createElement('div');
  body.className = 'modal-body';

  // hint
  const hint = document.createElement('p');
  hint.className = 'bs-hint';
  hint.textContent = 'For items not in your inventory — e.g. labour, packing, misc.';

  // name field
  const nameGroup = document.createElement('div');
  nameGroup.className = 'form-group';
  const nameLabel = document.createElement('label');
  nameLabel.className = 'form-label';
  nameLabel.htmlFor = 'adhoc-name-input';
  nameLabel.textContent = 'Item Name';
  const nameInput = document.createElement('input');
  nameInput.id = 'adhoc-name-input';
  nameInput.type = 'text';
  nameInput.placeholder = 'e.g. Labour charge';
  nameInput.autocomplete = 'off';
  nameInput.className = 'form-input';
  nameGroup.appendChild(nameLabel);
  nameGroup.appendChild(nameInput);

  // price field
  const priceGroup = document.createElement('div');
  priceGroup.className = 'form-group';
  const priceLabel = document.createElement('label');
  priceLabel.className = 'form-label';
  priceLabel.htmlFor = 'adhoc-price-input';
  priceLabel.textContent = 'Price';
  const priceInput = document.createElement('input');
  priceInput.id = 'adhoc-price-input';
  priceInput.type = 'number';
  priceInput.inputMode = 'decimal';
  priceInput.min = '0.01';
  priceInput.step = '0.01';
  priceInput.placeholder = '0.00';
  priceInput.className = 'form-input';
  priceGroup.appendChild(priceLabel);
  priceGroup.appendChild(priceInput);

  // error
  const errEl = document.createElement('p');
  errEl.className = 'adhoc-error';
  errEl.setAttribute('role', 'alert');
  errEl.style.display = 'none';
  errEl.textContent = 'Enter a name and a price greater than 0.';

  // actions row: Cancel | Add to Cart
  const actions = document.createElement('div');
  actions.className = 'bs-actions';
  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.className = 'btn btn-secondary';
  cancelBtn.style.flex = '1';
  const addBtn = document.createElement('button');
  addBtn.type = 'button';
  addBtn.textContent = 'Add to Cart';
  addBtn.className = 'btn btn-primary';
  addBtn.style.flex = '2';
  actions.appendChild(cancelBtn);
  actions.appendChild(addBtn);

  body.appendChild(hint);
  body.appendChild(nameGroup);
  body.appendChild(priceGroup);
  body.appendChild(errEl);
  body.appendChild(actions);
  sheet.appendChild(body);

  addBtn.addEventListener('click', () => {
    const name  = nameInput.value.trim();
    const price = parseFloat(priceInput.value);
    if (!name || !(price > 0)) {
      errEl.style.display = '';
      nameInput.focus();
      return;
    }
    errEl.style.display = 'none';
    const cartKey = 'adhoc::' + Date.now().toString(36);
    _cart.set(cartKey, {
      id: null, cartKey, name, price,
      purchase_price: 0,
      unit: 'pc', qty: 1,
      adhoc: true, sizeKey: null, sizeLabel: null
    });
    _close(true);
    _refresh(container);
  });
  cancelBtn.addEventListener('click', _close);

  setTimeout(() => nameInput.focus(), 80);
}

// ── Save ad-hoc items to inventory prompt ────────────────────
function _promptSaveAdhocItems(container, items, onDone) {
  if (!items || items.length === 0 || !can(_rbac, 'inventory.edit')) { onDone(); return; }

  function _next(idx) {
    if (idx >= items.length) { onDone(); return; }
    const item = items[idx];
    let nextTriggered = false;
    const triggerNext = () => {
      if (nextTriggered) return;
      nextTriggered = true;
      _next(idx + 1);
    };

    const { sheet, close: _close } = createModalShell({
      title: 'Save to Inventory?',
      size: 'sm',
      onClose: triggerNext,
      confirmOnDiscard: false
    });

    const body = document.createElement('div');
    body.className = 'modal-body';

    const subtitle = document.createElement('p');
    subtitle.style.cssText = 'font-size:0.85rem;color:var(--text-secondary);margin:0 0 16px;';
    subtitle.textContent = `Add "${item.name}" to inventory for future use?`;

    const priceRow = document.createElement('div');
    priceRow.style.cssText = 'display:flex;justify-content:space-between;align-items:center;padding:10px 14px;background:var(--bg-surface);border-radius:10px;margin-bottom:14px;border:1px solid var(--border);';
    const priceRowLabel = document.createElement('span');
    priceRowLabel.style.cssText = 'font-size:0.85rem;color:var(--text-secondary);';
    priceRowLabel.textContent = 'Price per unit';
    const priceRowVal = document.createElement('span');
    priceRowVal.style.cssText = 'font-weight:700;color:var(--text-primary);';
    priceRowVal.textContent = `${CURRENCY}${item.price.toFixed(2)}`;
    priceRow.appendChild(priceRowLabel);
    priceRow.appendChild(priceRowVal);

    const stockLabel = document.createElement('label');
    stockLabel.style.cssText = 'display:block;font-size:0.85rem;font-weight:500;color:var(--text-secondary);margin-bottom:5px;';
    stockLabel.textContent = 'Starting stock (optional)';
    const stockInput = document.createElement('input');
    stockInput.type = 'number';
    stockInput.min = '0';
    stockInput.step = '1';
    stockInput.placeholder = '0';
    stockInput.className = 'form-input';
    stockInput.style.marginBottom = '16px';

    const saveBtn = document.createElement('button');
    saveBtn.type = 'button';
    saveBtn.textContent = 'Yes, Add to Inventory';
    saveBtn.className = 'btn btn-primary btn-full';
    const skipBtn = document.createElement('button');
    skipBtn.type = 'button';
    skipBtn.textContent = 'Skip';
    skipBtn.className = 'btn btn-secondary btn-full';
    skipBtn.style.marginTop = '8px';

    saveBtn.addEventListener('click', async () => {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Saving...';
      const stock = parseInt(stockInput.value, 10) || 0;
      try {
        await addDoc(collection(db, 'shops', SHOP_ID, 'inventory'), {
          name:      item.name,
          price:     item.price,
          unit:      'pc',
          stock,
          threshold: 5,
          unitType:  'other',
          hasSizes:  false
        });
      } catch (e) {
        console.warn('[Billing] save adhoc to inventory failed', e);
      }
      _close(true);
    });

    skipBtn.addEventListener('click', () => { _close(true); });

    body.appendChild(subtitle);
    body.appendChild(priceRow);
    body.appendChild(stockLabel);
    body.appendChild(stockInput);
    body.appendChild(saveBtn);
    body.appendChild(skipBtn);
    sheet.appendChild(body);
  }

  _next(0);
}

// ── Subscribe to inventory collection ────────────────────────
function _loadInventory(container) {
  const ref = collection(db, 'shops', SHOP_ID, 'inventory');
  _unsubInv = onSnapshot(ref, snap => {
    _inventory = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const q = container.querySelector('#product-search')?.value ?? '';
    _renderGrid(q);
  }, err => console.error('[Billing] inventory snapshot error', err));

  const batchQ = query(collection(db, 'shops', SHOP_ID, 'batches'), where('status', '==', 'open'));
  _unsubBatches = onSnapshot(batchQ, snap => {
    _openBatches = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  }, err => console.warn('[Billing] batches snapshot error', err));
}

// ── Sequential Sale ID via Firestore transaction ──────────────
async function _generateSaleId() {
  const counterRef = doc(db, 'shops', SHOP_ID, 'counters', 'sales_counter');
  return runTransaction(db, async tx => {
    const snap = await tx.get(counterRef);
    const next = snap.exists() ? snap.data().last_seq + 1 : 1;
    snap.exists()
      ? tx.update(counterRef, { last_seq: next })
      : tx.set(counterRef,    { last_seq: next });
    const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    return `${today}-${String(next).padStart(4, '0')}`;
  });
}

// ── Timestamp fallback Sale ID when offline ───────────────────
function _generateOfflineSaleId() {
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${date}-OFF-${Date.now().toString(36).toUpperCase()}`;
}

// ── Validate, generate ID, atomic batch write ─────────────────
async function _handleSubmit(container) {
  const errEl = document.getElementById('submit-err');
  const btn   = document.getElementById('submit-btn');

  // 1. Immediate Synchronous Validations (0ms response time, zero network delay)
  if (_cart.size === 0) {
    if (errEl) {
      errEl.textContent = 'Add at least one product to the cart.';
      errEl.style.display = 'block';
    }
    return;
  }

  const cartArr = [..._cart.values()].map(i => {
    const purchase_price = Number(i.purchase_price || 0);
    const line_total = +(i.price * i.qty).toFixed(2);
    const line_cost = +(purchase_price * i.qty).toFixed(2);
    const line_profit = +(line_total - line_cost).toFixed(2);
    return {
      item_id:        i.id,
      name:           i.name,
      price:          i.price,
      purchase_price: purchase_price,
      unit:           i.unit,
      qty:            i.qty,
      line_total:     line_total,
      line_cost:      line_cost,
      line_profit:    line_profit,
      size_key:       i.sizeKey   || null,
      size_label:     i.sizeLabel || null,
      adhoc:          i.adhoc     || false
    };
  });
  const subtotal   = +cartArr.reduce((s, i) => s + i.line_total, 0).toFixed(2);
  const discRaw    = parseFloat(document.getElementById('discount-val')?.value) || 0;
  const discAmount = +(_discMode === 'pct'
    ? subtotal * Math.min(discRaw, 100) / 100
    : Math.min(discRaw, subtotal)).toFixed(2);
  const total      = +(subtotal - discAmount).toFixed(2);
  const { cogs, gross_profit, profit_margin_pct } = calculateSaleFinancials(cartArr, total);
  const _rawPhone  = document.getElementById('customer-phone')?.value.trim() || '';
  const phone      = _rawPhone ? normalizeIndianPhone(_rawPhone) : null;
  if (phone === false) {
    if (errEl) {
      errEl.textContent = 'Customer phone must be 10 digits or +91XXXXXXXXXX.';
      errEl.style.display = 'block';
    }
    return;
  }

  const customerName = document.getElementById('customer-name')?.value.trim() || null;
  const payMode  = _paymentMode;
  const paySplit = payMode === 'split' ? {
    cash: +(parseFloat(document.getElementById('split-cash')?.value) || 0).toFixed(2),
    upi:  +(parseFloat(document.getElementById('split-upi')?.value)  || 0).toFixed(2),
    card: +(parseFloat(document.getElementById('split-card')?.value) || 0).toFixed(2),
  } : null;

  // Validate split amounts sum to total (after discount)
  if (payMode === 'split') {
    const splitSum = +((paySplit.cash + paySplit.upi + paySplit.card)).toFixed(2);
    if (Math.abs(splitSum - total) > 0.01) {
      if (errEl) {
        errEl.textContent = `Split amounts (${CURRENCY}${splitSum.toFixed(2)}) must equal the total (${CURRENCY}${total.toFixed(2)}).`;
        errEl.style.display = 'block';
      }
      return;
    }
  }

  // Validate stock availability for all inventory items
  for (const item of cartArr) {
    if (item.adhoc || !item.item_id) continue;
    const maxStock = _getAvailableStock(item);
    if (item.qty > maxStock) {
      if (errEl) {
        errEl.textContent = `Cannot complete sale: "${item.name}" quantity (${item.qty}) exceeds available stock (${maxStock}).`;
        errEl.style.display = 'block';
      }
      return;
    }
  }

  // 2. All validations passed — clear error banner & show spinner
  if (errEl) errEl.style.display = 'none';
  btn.disabled = true;
  btn.innerHTML = `<div class="spinner"
    style="width:22px;height:22px;margin:0 auto;border-width:2px;"></div>`;

  // Try sequential ID; fall back to offline ID if no network
  let saleId;
  try   { saleId = await _generateSaleId(); }
  catch { saleId = _generateOfflineSaleId(); }

  try {
    const batch      = writeBatch(db);
    const saleRef    = doc(db, 'shops', SHOP_ID, 'sales', saleId);

    // FIFO batch allocation for realized batch profit tracking
    const discountRatio = subtotal > 0 ? (total / subtotal) : 1;
    let workingBatches = _openBatches.map(b => ({
      ...b,
      items: Array.isArray(b.items) ? b.items.map(it => ({ ...it })) : []
    }));
    const dirtyBatches = new Map();

    for (const item of cartArr) {
      if (item.adhoc || !item.item_id || workingBatches.length === 0) continue;
      const effectiveUnitPrice = Number(item.price ?? item.unit_price ?? 0) * discountRatio;
      const { allocations, updatedBatches } = allocateSaleToBatches(
        workingBatches, item.item_id, item.size_key, item.qty, effectiveUnitPrice
      );
      if (allocations.length > 0) {
        item.batch_allocations = allocations;
        for (const [bId, bData] of updatedBatches.entries()) {
          dirtyBatches.set(bId, bData);
          workingBatches = workingBatches.map(wb => wb.id === bId ? bData : wb);
        }
      }
    }

    const matchedCustomer = phone ? findCustomerByPhone(_customers, phone) : null;

    // 1. Sale document
    batch.set(saleRef, {
      saleId, timestamp: serverTimestamp(),
      items: cartArr, subtotal, discount: discAmount, total,
      cogs, gross_profit, profit_margin_pct,
      customer_id: matchedCustomer?.id || null,
      customer_name: customerName,
      customer_phone: phone,
      payment_mode:  payMode,
      payment_split: paySplit,
      created_by: auth.currentUser?.email ?? null
    });

    // 2. Inventory stock decrement (per-size or total)
    for (const item of cartArr) {
      if (!item.item_id) continue;   // skip ad-hoc items (no inventory doc)
      const invRef = doc(db, 'shops', SHOP_ID, 'inventory', item.item_id);
      if (item.size_key) {
        batch.update(invRef, new FieldPath('sizes', item.size_key, 'stock'), increment(-item.qty));
      } else {
        batch.update(invRef, { stock: increment(-item.qty) });
      }
    }

    // 3. Batch realized profit & sold_qty updates
    for (const [bId, bData] of dirtyBatches.entries()) {
      batch.update(doc(db, 'shops', SHOP_ID, 'batches', bId), {
        items: bData.items,
        sold_qty: bData.sold_qty,
        realized_revenue: bData.realized_revenue,
        realized_cogs: bData.realized_cogs,
        realized_profit: bData.realized_profit,
        status: bData.status,
        updated_at: serverTimestamp()
      });
    }

    // 4. Daily summary — date-keyed, no stale counter problem
    const today = new Date().toISOString().slice(0, 10); // "YYYY-MM-DD"
    const dailyRef = doc(db, 'shops', SHOP_ID, 'daily_summary', today);
    batch.set(dailyRef, {
      date: today,
      count: increment(1),
      revenue: increment(total),
      gross_profit: increment(gross_profit),
      cogs: increment(cogs),
      last_updated: serverTimestamp()
    }, { merge: true });

    // 5. Monthly summary — month-keyed
    const month = today.slice(0, 7); // "YYYY-MM"
    const monthlyRef = doc(db, 'shops', SHOP_ID, 'monthly_summary', month);
    batch.set(monthlyRef, {
      month,
      count: increment(1),
      revenue: increment(total),
      gross_profit: increment(gross_profit),
      cogs: increment(cogs),
      last_updated: serverTimestamp()
    }, { merge: true });

    await batch.commit(); // returns immediately from IndexedDB when offline

    // Upsert customer contact (fire-and-forget, offline-safe)
    if (phone) {
      upsertCustomerOnSale({
        phone,
        name: customerName,
        total,
        knownCustomers: _customers
      }).then(saved => {
        if (!saved) return;
        const existing = findCustomerByPhone(_customers, phone);
        if (!existing) {
          _customers.push({ ...saved, salesCount: 1, totalBilled: total });
        } else {
          if (saved.name) existing.name = saved.name;
          existing.salesCount = (existing.salesCount || 0) + 1;
          existing.totalBilled = (existing.totalBilled || 0) + total;
        }
      }).catch(e => console.warn('[Billing] customer upsert failed', e));
    }

    // Collect unique ad-hoc items by name (deduplicate repeated ad-hoc entries)
    const adhocMap = new Map();
    for (const item of cartArr) {
      if (item.adhoc && !adhocMap.has(item.name)) {
        adhocMap.set(item.name, { name: item.name, price: item.price });
      }
    }
    const adhocItems = [...adhocMap.values()];

    _promptSaveAdhocItems(container, adhocItems, () => {
      _showConfirmation(container, { saleId, total, cartArr, payMode, paySplit });
    });
    toast.success('Sale recorded ✓');

  } catch (err) {
    console.error('[Billing] submit error', err);
    btn.disabled = false;
    btn.textContent = 'Submit Sale';
    errEl.textContent = 'Failed to save sale. Check your connection and try again.';
    errEl.style.display = 'block';
    toast.error('Failed to save sale. Check your connection and try again.');
  }
}

// ── Success screen with live sync badge ───────────────────────
function _showConfirmation(container, { saleId, total, cartArr, payMode, paySplit }) {
  const PAY_LABELS = { cash: 'Cash', upi: 'UPI', card: 'Card', split: 'Split' };
  let payBadgeText = PAY_LABELS[payMode] || payMode || '';
  if (payMode === 'split' && paySplit) {
    const parts = [];
    if (paySplit.cash > 0) parts.push(`${CURRENCY}${paySplit.cash.toFixed(2)} Cash`);
    if (paySplit.upi  > 0) parts.push(`${CURRENCY}${paySplit.upi.toFixed(2)} UPI`);
    if (paySplit.card > 0) parts.push(`${CURRENCY}${paySplit.card.toFixed(2)} Card`);
    if (parts.length) payBadgeText = parts.join(' + ');
  }

  _unsubInv?.(); // stop inventory listener — no longer needed
  _unsubBatches?.();
  const fmt = v => `${CURRENCY}${v.toLocaleString(LOCALE, { minimumFractionDigits: 2 })}`;

  container.innerHTML = `
    <div style="display:flex;flex-direction:column;align-items:center;
                padding:48px 16px 32px;text-align:center;gap:20px;
                min-height:70dvh;justify-content:center;">

      <!-- Animated success checkmark -->
      <div style="width:72px;height:72px;background:#f0fdf4;border-radius:50%;
                  display:flex;align-items:center;justify-content:center;
                  animation:scaleIn 0.25s ease-out;box-shadow:0 0 0 8px #dcfce7;">
        <svg width="34" height="34" viewBox="0 0 24 24" fill="none"
             stroke="#22c55e" stroke-width="2.5"
             stroke-linecap="round" stroke-linejoin="round">
          <path d="M20 6L9 17l-5-5"/>
        </svg>
      </div>

      <!-- Bill number -->
      <div>
        <p style="font-size:0.7rem;color:var(--text-secondary);
                  text-transform:uppercase;letter-spacing:0.1em;margin-bottom:6px;">
          Bill Number
        </p>
        <p style="font-size:1.5rem;font-weight:700;font-family:monospace;
                  letter-spacing:0.06em;color:var(--text-primary);">
          #${escapeHtml(saleId)}
        </p>
      </div>

      <!-- Total collected -->
      <div style="background:linear-gradient(135deg,#eff6ff,#dbeafe);
                  border:1px solid #bfdbfe;border-radius:16px;
                  padding:18px 48px;">
        <p style="font-size:0.7rem;color:#3b82f6;margin-bottom:4px;
                  text-transform:uppercase;letter-spacing:0.08em;">
          Total Collected
        </p>
        <p style="font-size:2.25rem;font-weight:800;color:#1e40af;
                  font-variant-numeric:tabular-nums;line-height:1.1;">
          ${fmt(total)}
        </p>
        <p style="font-size:0.8rem;color:#60a5fa;margin-top:4px;">
          ${cartArr.length} item${cartArr.length !== 1 ? 's' : ''}
        </p>
      </div>

      <!-- Payment mode badge -->
      <div style="font-size:0.8rem;color:var(--text-secondary);background:var(--bg-surface);
                  border:1px solid var(--border);border-radius:8px;padding:5px 14px;">
        Paid via: <strong style="color:var(--text-primary);">${escapeHtml(payBadgeText)}</strong>
      </div>

      <!-- Sync status badge -->
      <span id="sync-badge" class="sync-badge sync-badge--pending"
            style="font-size:0.8rem;padding:5px 14px;">
        ⏳ Syncing to server...
      </span>

      <!-- Action buttons -->
      <div style="display:flex;flex-direction:column;gap:10px;
                  width:100%;max-width:360px;margin-top:8px;">
        <button id="new-sale-after" class="btn btn-primary btn-full"
          style="height:52px;font-size:1rem;font-weight:700;border-radius:12px;
                 box-shadow:0 4px 12px rgba(37,99,235,0.25);">
          + New Sale
        </button>
        <button id="view-receipt"
          style="height:46px;width:100%;border-radius:10px;cursor:pointer;
                 background:transparent;border:1.5px solid var(--border);
                 color:var(--text-secondary);font:inherit;font-size:0.875rem;">
          View Receipt
        </button>
      </div>
    </div>`;

  container.querySelector('#new-sale-after')
    .addEventListener('click', () => render(container));
  container.querySelector('#view-receipt')
    .addEventListener('click', () => {
      window.location.hash = `#/receipt/${encodeURIComponent(saleId)}`;
    });

  // Live sync indicator — auto-unsubscribes after confirming server write
  const saleRef   = doc(db, 'shops', SHOP_ID, 'sales', saleId);
  const unsubSync = onSnapshot(
    saleRef,
    { includeMetadataChanges: true },
    snap => {
      if (!snap.metadata.hasPendingWrites) {
        const badge = document.getElementById('sync-badge');
        if (badge) {
          badge.className   = 'sync-badge sync-badge--synced';
          badge.textContent = '✓ Synced to server';
        }
        unsubSync(); // clean up — no longer needed
      }
    }
  );
}
