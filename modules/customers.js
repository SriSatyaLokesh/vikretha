/**
 * modules/customers.js — Customer Directory & Profile Management
 *
 * Routes:
 *   #/customers       — Searchable, sortable customer list + Add Customer modal
 *   #/customers/:id   — Customer profile editor (name, phone, email, gstin, note)
 *                       + read-only sales summary & past bills
 */
import { CURRENCY, LOCALE } from '../shop.config.js';
import { createModalShell } from '../lib/modal.js';
import { toast } from '../lib/toast.js';
import { getCurrentRBAC, can } from '../lib/rbac.js';
import {
  listCustomers,
  getCustomerById,
  createCustomer,
  updateCustomer,
  deleteCustomer,
  getCustomerBills,
  syncCustomerStatsFromBills,
  ensureAllCustomersBackfilled,
  validateCustomerInput,
  normalizePhoneDigits
} from '../lib/customers.js';

let _rbac = null;
let _customers = [];
let _search = '';
let _sort = 'recent';

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function _fmt(n) {
  return `${CURRENCY}${Number(n || 0).toLocaleString(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function _fmtDate(ts) {
  if (!ts) return '—';
  const d = ts.toDate ? ts.toDate() : new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(LOCALE, { dateStyle: 'short' });
}

function _filterAndSort(list) {
  const q = _search.trim().toLowerCase();
  const qDigits = _search.replace(/\D/g, '');

  let out = list;
  if (q) {
    out = list.filter(c => {
      const nameMatch = (c.name || '').toLowerCase().includes(q);
      const emailMatch = (c.email || '').toLowerCase().includes(q);
      const gstinMatch = (c.gstin || '').toLowerCase().includes(q);
      const phoneMatch = qDigits && normalizePhoneDigits(c.phone || c.id).includes(qDigits);
      return nameMatch || emailMatch || gstinMatch || phoneMatch;
    });
  }

  return out.slice().sort((a, b) => {
    if (_sort === 'billed_desc') return (b.totalBilled || 0) - (a.totalBilled || 0);
    if (_sort === 'sales_desc') return (b.salesCount || 0) - (a.salesCount || 0);
    if (_sort === 'name_asc') return (a.name || a.phone || '').localeCompare(b.name || b.phone || '');
    // default: recent
    const ta = a.lastSaleAt?.seconds ?? a.updatedAt?.seconds ?? 0;
    const tb = b.lastSaleAt?.seconds ?? b.updatedAt?.seconds ?? 0;
    return tb - ta;
  });
}

function _renderListRows(container) {
  const listEl = container.querySelector('#cust-list');
  const countEl = container.querySelector('#cust-count');
  if (!listEl) return;

  const filtered = _filterAndSort(_customers);
  if (countEl) {
    countEl.textContent = `${filtered.length} of ${_customers.length}`;
  }

  if (filtered.length === 0) {
    listEl.innerHTML = `<div class="cust-empty">
      ${_customers.length === 0 ? 'No customers yet. Click "+ Add Customer" or add a customer during checkout.' : 'No customers match your search.'}
    </div>`;
    return;
  }

  listEl.innerHTML = `
    <div class="cust-table-wrap">
      <table class="cust-table">
        <thead>
          <tr>
            <th>Customer</th>
            <th>Phone</th>
            <th class="cust-col-num">Sales</th>
            <th class="cust-col-num">Total Billed</th>
            <th class="cust-col-date">Last Sale</th>
          </tr>
        </thead>
        <tbody>
          ${filtered.map(c => {
            const subMeta = [c.email, c.gstin].filter(Boolean).map(escapeHtml).join(' · ');
            return `<tr class="cust-row" data-cust-id="${escapeHtml(c.id)}" tabindex="0" role="button" aria-label="Edit ${escapeHtml(c.name || c.phone || c.id)}">
              <td>
                <div class="cust-cell-name">${escapeHtml(c.name || '—')}</div>
                ${subMeta ? `<div class="cust-cell-sub">${subMeta}</div>` : ''}
              </td>
              <td class="cust-cell-phone">${escapeHtml(c.phone || '—')}</td>
              <td class="cust-col-num">${escapeHtml(String(c.salesCount || 0))}</td>
              <td class="cust-col-num cust-cell-billed">${escapeHtml(_fmt(c.totalBilled || 0))}</td>
              <td class="cust-col-date">${escapeHtml(_fmtDate(c.lastSaleAt))}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function _openAddCustomerModal(container) {
  let isSaved = false;
  const { overlay, sheet, close } = createModalShell({
    title: 'Add Customer',
    confirmOnDiscard: true,
    isDirty: () => {
      if (isSaved) return false;
      const name = sheet.querySelector('#cust-add-name')?.value.trim() || '';
      const phone = sheet.querySelector('#cust-add-phone')?.value.trim() || '';
      const email = sheet.querySelector('#cust-add-email')?.value.trim() || '';
      const gstin = sheet.querySelector('#cust-add-gstin')?.value.trim() || '';
      const note = sheet.querySelector('#cust-add-note')?.value.trim() || '';
      return Boolean(name || phone || email || gstin || note);
    },
    bodyHtml: `
      <form id="cust-add-form" class="cust-form" novalidate>
        <div class="cust-form-grid">
          <div class="cust-field">
            <label for="cust-add-name">Customer Name</label>
            <input id="cust-add-name" type="text" placeholder="e.g. Rajesh Kumar" autocomplete="name">
          </div>
          <div class="cust-field">
            <label for="cust-add-phone">Phone Number <span class="cust-req">*</span></label>
            <input id="cust-add-phone" type="tel" placeholder="10-digit mobile or +91..." autocomplete="tel" required>
          </div>
          <div class="cust-field">
            <label for="cust-add-email">Email</label>
            <input id="cust-add-email" type="email" placeholder="customer@example.com" autocomplete="email">
          </div>
          <div class="cust-field">
            <label for="cust-add-gstin">GSTIN</label>
            <input id="cust-add-gstin" type="text" placeholder="15-character GSTIN" maxlength="15" style="text-transform:uppercase;">
          </div>
        </div>
        <div class="cust-field" style="margin-top:10px;">
          <label for="cust-add-note">Note</label>
          <textarea id="cust-add-note" rows="2" placeholder="Optional preferences, delivery notes, etc."></textarea>
        </div>
        <div id="cust-add-error" class="cust-form-error" style="display:none;"></div>
        <div class="cust-form-actions">
          <button type="button" id="cust-add-cancel" class="btn btn-ghost">Cancel</button>
          <button type="submit" id="cust-add-submit" class="btn btn-primary">Save Customer</button>
        </div>
      </form>
    `
  });

  setTimeout(() => sheet.querySelector('#cust-add-name')?.focus(), 50);

  sheet.querySelector('#cust-add-cancel')?.addEventListener('click', () => close(false));

  sheet.querySelector('#cust-add-form')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = sheet.querySelector('#cust-add-error');
    const submitBtn = sheet.querySelector('#cust-add-submit');

    const raw = {
      name: sheet.querySelector('#cust-add-name')?.value || '',
      phone: sheet.querySelector('#cust-add-phone')?.value || '',
      email: sheet.querySelector('#cust-add-email')?.value || '',
      gstin: sheet.querySelector('#cust-add-gstin')?.value || '',
      note: sheet.querySelector('#cust-add-note')?.value || ''
    };

    const { valid, error, cleaned } = validateCustomerInput(raw, { requirePhone: true });
    if (!valid) {
      if (errEl) { errEl.textContent = error; errEl.style.display = 'block'; }
      return;
    }

    if (errEl) errEl.style.display = 'none';
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Saving...'; }

    try {
      const created = await createCustomer(cleaned);
      _customers.unshift(created);
      isSaved = true;
      close(true);
      _renderListRows(container);
      toast.success('Customer added.');
    } catch (err) {
      console.error('[Customers] Create failed:', err);
      if (errEl) { errEl.textContent = err.message || 'Could not save customer.'; errEl.style.display = 'block'; }
      if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Save Customer'; }
    }
  });

  // Allow Ctrl+Enter / Cmd+Enter inside modal form
  overlay.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      e.preventDefault();
      sheet.querySelector('#cust-add-form')?.requestSubmit();
    }
  });
}

async function _renderListScreen(container) {
  container.innerHTML = `
    <div class="customers-screen">
      <div class="cust-header">
        <div class="cust-header-left">
          <h1 class="cust-title">Customers</h1>
          <span id="cust-count" class="cust-count-badge"></span>
        </div>
        <button type="button" id="cust-add-btn" class="btn btn-primary btn-sm">+ Add Customer</button>
      </div>

      <div class="cust-toolbar">
        <input type="search" id="cust-search" class="cust-search-input"
               placeholder="Search by name, phone, email, or GSTIN..."
               value="${escapeHtml(_search)}"
               aria-label="Search customers">
        <select id="cust-sort" class="cust-sort-select" aria-label="Sort customers">
          <option value="recent"${_sort === 'recent' ? ' selected' : ''}>Most Recent</option>
          <option value="billed_desc"${_sort === 'billed_desc' ? ' selected' : ''}>Highest Billed</option>
          <option value="sales_desc"${_sort === 'sales_desc' ? ' selected' : ''}>Most Sales</option>
          <option value="name_asc"${_sort === 'name_asc' ? ' selected' : ''}>Name A–Z</option>
        </select>
      </div>

      <div id="cust-list" class="cust-list-container">
        <div class="cust-loading"><div class="spinner" style="margin:0 auto;"></div></div>
      </div>
    </div>
  `;

  const searchEl = container.querySelector('#cust-search');
  const sortEl = container.querySelector('#cust-sort');
  const addBtn = container.querySelector('#cust-add-btn');
  const listEl = container.querySelector('#cust-list');

  searchEl?.addEventListener('input', (e) => {
    _search = e.target.value;
    _renderListRows(container);
  });

  sortEl?.addEventListener('change', (e) => {
    _sort = e.target.value;
    _renderListRows(container);
  });

  addBtn?.addEventListener('click', () => _openAddCustomerModal(container));

  listEl?.addEventListener('click', (e) => {
    const row = e.target.closest('[data-cust-id]');
    if (row) window.location.hash = `#/customers/${encodeURIComponent(row.dataset.custId)}`;
  });

  listEl?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      const row = e.target.closest('[data-cust-id]');
      if (row) {
        e.preventDefault();
        window.location.hash = `#/customers/${encodeURIComponent(row.dataset.custId)}`;
      }
    }
  });

  try {
    _customers = await listCustomers();
    _renderListRows(container);
    // TODO(remove-future-release): Temporary legacy backfill — remove once migrated
    ensureAllCustomersBackfilled(_customers).then(updated => {
      if (updated) _renderListRows(container);
    });
  } catch (err) {
    console.error('[Customers] Failed to load list:', err);
    if (listEl) listEl.innerHTML = '<div class="cust-empty cust-error">Failed to load customers.</div>';
  }
}

async function _renderDetailScreen(container, customerId) {
  container.innerHTML = `
    <div class="customers-screen">
      <div class="cust-detail-topbar">
        <button type="button" id="cust-back-btn" class="btn btn-ghost btn-sm">&#x2190; All Customers</button>
      </div>
      <div id="cust-detail-body" class="cust-loading"><div class="spinner" style="margin:0 auto;"></div></div>
    </div>
  `;

  container.querySelector('#cust-back-btn')?.addEventListener('click', () => {
    window.location.hash = '#/customers';
  });

  const bodyEl = container.querySelector('#cust-detail-body');
  if (!bodyEl) return;

  let cust = null;
  try {
    cust = await getCustomerById(customerId);
  } catch (err) {
    console.error('[Customers] Failed to fetch customer:', err);
    bodyEl.innerHTML = '<div class="cust-empty cust-error">Failed to load customer details.</div>';
    return;
  }

  if (!cust) {
    bodyEl.innerHTML = '<div class="cust-empty">Customer not found.</div>';
    return;
  }

  const isOwner = _rbac?.role === 'owner';
  const avgBill = cust.salesCount > 0 ? cust.totalBilled / cust.salesCount : 0;

  bodyEl.className = 'cust-detail-layout';
  bodyEl.innerHTML = `
    <div class="cust-stats-grid">
      <div class="cust-stat-card">
        <span class="cust-stat-label">Total Sales</span>
        <strong id="cust-det-sales" class="cust-stat-val">${escapeHtml(String(cust.salesCount || 0))}</strong>
      </div>
      <div class="cust-stat-card">
        <span class="cust-stat-label">Total Billed</span>
        <strong id="cust-det-billed" class="cust-stat-val">${escapeHtml(_fmt(cust.totalBilled || 0))}</strong>
      </div>
      <div class="cust-stat-card">
        <span class="cust-stat-label">Avg Bill</span>
        <strong id="cust-det-avg" class="cust-stat-val">${escapeHtml(_fmt(avgBill))}</strong>
      </div>
      <div class="cust-stat-card">
        <span class="cust-stat-label">Last Sale</span>
        <strong class="cust-stat-val">${escapeHtml(_fmtDate(cust.lastSaleAt))}</strong>
      </div>
    </div>

    <div class="cust-card">
      <div class="cust-card-head">
        <h2 class="cust-card-title">Customer Information</h2>
        <span class="cust-id-chip" title="Unique Customer ID">ID: ${escapeHtml(cust.id)}</span>
      </div>
      <form id="cust-edit-form" class="cust-form" novalidate>
        <div class="cust-form-grid">
          <div class="cust-field">
            <label for="cust-edit-name">Customer Name</label>
            <input id="cust-edit-name" type="text" value="${escapeHtml(cust.name)}" placeholder="Customer name" autocomplete="name">
          </div>
          <div class="cust-field">
            <label for="cust-edit-phone">Phone Number <span class="cust-req">*</span></label>
            <input id="cust-edit-phone" type="tel" value="${escapeHtml(cust.phone)}" placeholder="10-digit mobile or +91..." autocomplete="tel" required>
          </div>
          <div class="cust-field">
            <label for="cust-edit-email">Email</label>
            <input id="cust-edit-email" type="email" value="${escapeHtml(cust.email)}" placeholder="customer@example.com" autocomplete="email">
          </div>
          <div class="cust-field">
            <label for="cust-edit-gstin">GSTIN</label>
            <input id="cust-edit-gstin" type="text" value="${escapeHtml(cust.gstin)}" placeholder="15-character GSTIN" maxlength="15" style="text-transform:uppercase;">
          </div>
        </div>
        <div class="cust-field" style="margin-top:12px;">
          <label for="cust-edit-note">Note</label>
          <textarea id="cust-edit-note" rows="3" placeholder="Optional customer notes...">${escapeHtml(cust.note)}</textarea>
        </div>
        <div id="cust-edit-error" class="cust-form-error" style="display:none;"></div>
        <div class="cust-form-actions cust-form-actions--split">
          ${isOwner ? '<button type="button" id="cust-delete-btn" class="btn btn-danger btn-sm">Delete Customer</button>' : '<span></span>'}
          <button type="submit" id="cust-edit-save-btn" class="btn btn-primary">Save Changes</button>
        </div>
      </form>
    </div>

    <div class="cust-card">
      <div class="cust-card-head">
        <h2 class="cust-card-title">Past Bills</h2>
      </div>
      <div id="cust-bills-list" class="cust-bills-list">
        <div class="cust-loading">Loading bills...</div>
      </div>
    </div>
  `;

  setTimeout(() => bodyEl.querySelector('#cust-edit-name')?.focus(), 50);

  const form = bodyEl.querySelector('#cust-edit-form');
  form?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const errEl = bodyEl.querySelector('#cust-edit-error');
    const saveBtn = bodyEl.querySelector('#cust-edit-save-btn');

    const raw = {
      name: bodyEl.querySelector('#cust-edit-name')?.value || '',
      phone: bodyEl.querySelector('#cust-edit-phone')?.value || '',
      email: bodyEl.querySelector('#cust-edit-email')?.value || '',
      gstin: bodyEl.querySelector('#cust-edit-gstin')?.value || '',
      note: bodyEl.querySelector('#cust-edit-note')?.value || ''
    };

    const { valid, error, cleaned } = validateCustomerInput(raw, { requirePhone: true });
    if (!valid) {
      if (errEl) { errEl.textContent = error; errEl.style.display = 'block'; }
      return;
    }

    if (errEl) errEl.style.display = 'none';
    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = 'Saving...'; }

    try {
      await updateCustomer(cust.id, cleaned, cust.phone);
      cust = { ...cust, ...cleaned };
      toast.success('Customer updated.');
    } catch (err) {
      console.error('[Customers] Update failed:', err);
      if (errEl) { errEl.textContent = err.message || 'Could not update customer.'; errEl.style.display = 'block'; }
    } finally {
      if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = 'Save Changes'; }
    }
  });

  if (isOwner) {
    bodyEl.querySelector('#cust-delete-btn')?.addEventListener('click', async () => {
      const label = cust.name || cust.phone || cust.id;
      if (!window.confirm(`Delete customer "${label}"? Past sales will remain in Reports.`)) return;
      try {
        await deleteCustomer(cust.id, cust.phone);
        toast.success('Customer deleted.');
        window.location.hash = '#/customers';
      } catch (err) {
        console.error('[Customers] Delete failed:', err);
        toast.error(err.message || 'Failed to delete customer.');
      }
    });
  }

  // Load past bills
  const billsEl = bodyEl.querySelector('#cust-bills-list');
  try {
    const bills = await getCustomerBills(cust);
    if (!billsEl) return;
    if (bills.length === 0) {
      billsEl.innerHTML = '<div class="cust-empty">No bills recorded for this customer yet.</div>';
    } else {
      // Backfill display stats & lazily persist if customer doc had 0/missing counters
      if (!cust.salesCount && bills.length > 0) {
        const sum = bills.reduce((s, d) => s + Number(d.data().total || 0), 0);
        const sEl = bodyEl.querySelector('#cust-det-sales');
        const bEl = bodyEl.querySelector('#cust-det-billed');
        const aEl = bodyEl.querySelector('#cust-det-avg');
        if (sEl) sEl.textContent = String(bills.length);
        if (bEl) bEl.textContent = _fmt(sum);
        if (aEl) aEl.textContent = _fmt(sum / bills.length);
        syncCustomerStatsFromBills(cust, bills).catch(err =>
          console.warn('[Customers] Lazy stats sync failed:', err)
        );
      }

      billsEl.innerHTML = bills.map(d => {
        const b = d.data();
        const dateStr = b.timestamp?.toDate
          ? new Date(b.timestamp.toDate()).toLocaleString(LOCALE, { dateStyle: 'short', timeStyle: 'short' })
          : '—';
        return `<div class="cust-bill-row" data-sale-id="${escapeHtml(d.id)}" role="button" tabindex="0">
          <span class="cust-bill-date">${escapeHtml(dateStr)}</span>
          <span class="cust-bill-id">${escapeHtml(b.saleId || d.id)}</span>
          <span class="cust-bill-total">${escapeHtml(_fmt(b.total))}</span>
        </div>`;
      }).join('');

      billsEl.addEventListener('click', (e) => {
        const row = e.target.closest('[data-sale-id]');
        if (row) window.location.hash = `#/receipt/${encodeURIComponent(row.dataset.saleId)}`;
      });
      billsEl.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          const row = e.target.closest('[data-sale-id]');
          if (row) {
            e.preventDefault();
            window.location.hash = `#/receipt/${encodeURIComponent(row.dataset.saleId)}`;
          }
        }
      });
    }
  } catch (err) {
    console.error('[Customers] Bills load failed:', err);
    if (billsEl) billsEl.innerHTML = '<div class="cust-empty cust-error">Could not load bills.</div>';
  }
}

export async function render(container, routeParam = null) {
  _rbac = await getCurrentRBAC();
  if (!can(_rbac, 'customers.view')) {
    container.innerHTML = '<div class="cust-empty">You do not have permission to view customers.</div>';
    return;
  }

  if (routeParam) {
    await _renderDetailScreen(container, routeParam);
  } else {
    await _renderListScreen(container);
  }
}
