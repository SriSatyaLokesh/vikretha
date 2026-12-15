/**
 * modules/settings.js — Combined Settings Screen (RBAC + Shop Config)
 *
 * Role-aware rendering:
 *   owner         → Full shop settings + Role Permissions + Staff Access + Per-User Overrides
 *   settings.view → Read-only view of own permissions & staff roster
 *   others        → Redirect to default authorized route
 */
import { auth, db, applyTheme } from '../lib/firebase-init.js';
import {
  doc, getDoc, setDoc, updateDoc, deleteDoc, collection, getDocs,
  arrayUnion, arrayRemove, FieldPath, deleteField
} from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID, SHOP_NAME, LOGO_URL, RECEIPT_FOOTER, THEME_PALETTES } from '../shop.config.js';
import { toast } from '../lib/toast.js';
import { createModalShell } from '../lib/modal.js';
import {
  ASSIGNABLE_ROLES, ROLE_META, PERMISSIONS, ROLE_DEFAULTS,
  resolvePermissions, setCurrentRBACConfig, can, getDefaultRoute, normalizeEmail
} from '../lib/rbac.js';

function escapeHtml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;');
}

function _isValidEmail(email) {
  return Boolean(email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim()));
}

function _roleOptionsHTML(selectedRole = 'cashier') {
  return ASSIGNABLE_ROLES.map(r => {
    const label = ROLE_META[r]?.label || r;
    return `<option value="${r}"${r === selectedRole ? ' selected' : ''}>${escapeHtml(label)}</option>`;
  }).join('');
}

function _groupPermissionsByCategory() {
  const groups = new Map();
  // Put Sensitive Data first so cost/profit & export PII controls are immediately visible
  const order = ['Sensitive Data', 'Dashboard & Reports', 'Billing & Sales', 'Inventory & Batches', 'Administration'];
  for (const cat of order) groups.set(cat, []);
  for (const p of PERMISSIONS) {
    if (!groups.has(p.category)) groups.set(p.category, []);
    groups.get(p.category).push(p);
  }
  return [...groups.entries()].filter(([, list]) => list.length > 0);
}

// ── Entry point ───────────────────────────────────────────────────────────────
export async function render(container, routeParam = null) {
  const user = auth.currentUser;
  if (!user?.email) return;

  const currentEmail = normalizeEmail(user.email);
  container.innerHTML = `<div style="padding:32px;text-align:center;"><div class="spinner" style="margin:0 auto;"></div></div>`;

  let cfg = {};
  try {
    const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
    const snap = await getDoc(configRef);
    cfg = snap.exists() ? snap.data() : {};
  } catch (err) {
    container.innerHTML = `<div class="admin-denied"><p>Could not load settings: ${escapeHtml(err.message)}</p></div>`;
    return;
  }

  const rbac = setCurrentRBACConfig(cfg, currentEmail);

  if (rbac.role === 'owner') {
    _renderOwnerSettings(container, cfg, currentEmail, routeParam);
  } else if (can(rbac, 'settings.view')) {
    _renderViewerSettings(container, cfg, rbac, routeParam);
  } else {
    window.location.hash = `#/${getDefaultRoute(rbac)}`;
  }
}

function _bindSettingsTabs(container, validTabs, defaultTab, routeParam) {
  const initial = validTabs.includes(routeParam) ? routeParam : defaultTab;

  function _activate(tabId, updateUrl = false) {
    container.querySelectorAll('.settings-tab').forEach(btn => {
      const isActive = btn.dataset.tab === tabId;
      btn.classList.toggle('settings-tab--active', isActive);
      btn.setAttribute('aria-selected', String(isActive));
    });
    container.querySelectorAll('.settings-pane').forEach(pane => {
      pane.hidden = pane.dataset.pane !== tabId;
    });
    if (updateUrl && window.history?.replaceState) {
      window.history.replaceState(null, '', `#/settings/${tabId}`);
    }
  }

  _activate(initial, false);

  container.querySelector('.settings-tabs')?.addEventListener('click', (e) => {
    const btn = e.target.closest('.settings-tab');
    if (!btn) return;
    _activate(btn.dataset.tab, true);
  });
}

// ── Owner: segregated tabbed config + RBAC + staff ────────────────────────────
function _renderOwnerSettings(container, cfg, currentEmail, routeParam = null) {
  const currentShopName = cfg.shopName || SHOP_NAME;
  const currentLogoUrl = cfg.receiptLogoUrl || LOGO_URL || '';
  const currentFooter = cfg.receiptFooter || RECEIPT_FOOTER || '';
  const currentTagline = cfg.loginTagline || '';
  const currentLoginDesc = cfg.loginDesc || '';
  const currentLoginFeats = cfg.loginFeatures || '';
  const currentPurchaseGst = cfg.purchaseGstPct ?? 5;
  const currentSellingGst = cfg.sellingGstPct ?? 5;
  const currentAccessMode = cfg.accessMode === 'request_access' ? 'request_access' : 'invite_only';

  container.innerHTML = `
    <div class="admin-settings-wrap">
      <div class="settings-tabs" role="tablist" aria-label="Settings sections">
        <button type="button" class="settings-tab" data-tab="shop" role="tab">Shop &amp; Tax</button>
        <button type="button" class="settings-tab" data-tab="branding" role="tab">Branding &amp; Theme</button>
        <button type="button" class="settings-tab" data-tab="staff" role="tab">
          Staff &amp; Access
          <span id="settings-req-badge" class="settings-tab-badge" style="display:none;">0</span>
        </button>
        <button type="button" class="settings-tab" data-tab="roles" role="tab">Roles &amp; Permissions</button>
      </div>

      <!-- Tab 1: Shop & Tax -->
      <div class="settings-pane" data-pane="shop">
        <div class="card settings-card">
          <p class="settings-section-label">Shop Identity</p>
          <p class="settings-section-hint">Displayed in the sidebar, header, and on receipts.</p>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-shop-name">Shop Name</label>
            <input id="admin-shop-name" type="text" class="admin-input"
                   value="${escapeHtml(currentShopName)}"
                   placeholder="My Kirana Store" maxlength="60" autocomplete="off" />
          </div>
          <button id="save-shop-identity" class="btn btn-primary admin-save-btn">Save</button>
        </div>

        <div class="card settings-card">
          <p class="settings-section-label">GST Defaults</p>
          <p class="settings-section-hint">Default GST percentages applied when GST is ticked on inventory purchase or selling prices.</p>
          <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;">
            <div class="admin-field-group">
              <label class="admin-field-label" for="admin-purchase-gst">Default Purchase GST (%)</label>
              <input id="admin-purchase-gst" type="number" min="0" max="100" step="0.01" class="admin-input"
                     value="${escapeHtml(currentPurchaseGst)}" placeholder="5" autocomplete="off" />
            </div>
            <div class="admin-field-group">
              <label class="admin-field-label" for="admin-selling-gst">Default Selling GST (%)</label>
              <input id="admin-selling-gst" type="number" min="0" max="100" step="0.01" class="admin-input"
                     value="${escapeHtml(currentSellingGst)}" placeholder="5" autocomplete="off" />
            </div>
          </div>
          <button id="save-gst-defaults" class="btn btn-primary admin-save-btn">Save</button>
        </div>
      </div>

      <!-- Tab 2: Branding & Theme -->
      <div class="settings-pane" data-pane="branding" hidden>
        <div class="card settings-card">
          <p class="settings-section-label">Theme</p>
          <p class="settings-section-hint">Changes app-wide colour palette for all users.</p>
          <div class="theme-swatch-grid" id="settings-theme-grid" role="radiogroup" aria-label="Color theme">
            ${THEME_PALETTES.map(p => `
              <button class="theme-swatch" data-theme-id="${p.id}" role="radio"
                      aria-label="${p.label}" title="${p.label}"
                      style="--swatch-light:${p.lightBg};--swatch-dark:${p.darkBg};--swatch-accent:${p.primary}">
                <span class="theme-swatch-chip">
                  <span class="theme-swatch-half theme-swatch-light"></span>
                  <span class="theme-swatch-half theme-swatch-dark"></span>
                  <span class="theme-swatch-accent-dot"></span>
                </span>
                <span class="theme-swatch-label">${p.label}</span>
              </button>
            `).join('')}
          </div>
        </div>

        <div class="card settings-card">
          <p class="settings-section-label">Receipt Branding</p>
          <p class="settings-section-hint">Logo and footer text printed on every receipt.</p>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-logo-url">Logo URL</label>
            <input id="admin-logo-url" type="url" class="admin-input"
                   value="${escapeHtml(currentLogoUrl)}"
                   placeholder="https://example.com/logo.png" autocomplete="off" />
            <p class="admin-field-hint">Leave empty to use shop name as wordmark on receipts.</p>
          </div>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-receipt-footer">Receipt Footer</label>
            <textarea id="admin-receipt-footer" class="admin-textarea" rows="2"
                      placeholder="Thank you for shopping with us!" maxlength="120">${escapeHtml(currentFooter)}</textarea>
            <p class="admin-field-hint">Leave empty for the default "THANK YOU FOR SHOPPING!"</p>
          </div>
          <button id="save-receipt-branding" class="btn btn-primary admin-save-btn">Save</button>
        </div>

        <div class="card settings-card">
          <p class="settings-section-label">Login Screen</p>
          <p class="settings-section-hint">Customise what users see on the sign-in page. Leave fields empty to use the defaults.</p>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-login-tagline">Tagline</label>
            <input id="admin-login-tagline" type="text" class="admin-input"
                   value="${escapeHtml(currentTagline)}"
                   placeholder="Run your shop for free." maxlength="80" autocomplete="off" />
            <p class="admin-field-hint">Bold headline shown on the left panel.</p>
          </div>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-login-desc">Description</label>
            <textarea id="admin-login-desc" class="admin-textarea" rows="2"
                      placeholder="Everything your shop needs…" maxlength="200">${escapeHtml(currentLoginDesc)}</textarea>
            <p class="admin-field-hint">Short description below the tagline.</p>
          </div>
          <div class="admin-field-group">
            <label class="admin-field-label" for="admin-login-features">Feature Bullets</label>
            <textarea id="admin-login-features" class="admin-textarea" rows="4"
                      placeholder="Instant billing&#10;Inventory tracking&#10;Sales reports" maxlength="400">${escapeHtml(currentLoginFeats)}</textarea>
            <p class="admin-field-hint">One bullet point per line. Leave empty for defaults.</p>
          </div>
          <button id="save-login-branding" class="btn btn-primary admin-save-btn">Save</button>
        </div>
      </div>

      <!-- Tab 3: Staff & Access -->
      <div class="settings-pane" data-pane="staff" hidden>
        <div class="card settings-card">
          <p class="settings-section-label">Shop Access Mode</p>
          <p class="settings-section-hint">Choose what happens when an uninvited user signs in or creates an account.</p>
          <div class="access-mode-options" role="radiogroup" aria-label="Shop access mode">
            <label class="access-mode-option">
              <input type="radio" name="access-mode" value="invite_only" ${currentAccessMode === 'invite_only' ? 'checked' : ''} />
              <div>
                <div class="access-mode-title">Strict Invite-Only (Recommended)</div>
                <div class="access-mode-desc">Only pre-added emails can enter. Others see "Please check with owner/supervisor to grant permission to your email."</div>
              </div>
            </label>
            <label class="access-mode-option">
              <input type="radio" name="access-mode" value="request_access" ${currentAccessMode === 'request_access' ? 'checked' : ''} />
              <div>
                <div class="access-mode-title">Allow Access Requests</div>
                <div class="access-mode-desc">Uninvited users can send an access request to appear below for your approval.</div>
              </div>
            </label>
          </div>
          <button id="save-access-mode" class="btn btn-primary admin-save-btn">Save</button>
        </div>

        ${_staffSectionHTML(true)}
      </div>

      <!-- Tab 4: Roles & Permissions -->
      <div class="settings-pane" data-pane="roles" hidden>
        <div class="card settings-card" id="settings-rbac-card">
          <p class="settings-section-label">Roles &amp; Sensitive Data Permissions</p>
          <p class="settings-section-hint">
            Configure defaults for each role. Sensitive data (purchase cost, profit, customer phone exports) is <strong>disabled by default</strong> for all non-owner roles.
            In small shops, assign your all-rounder staff member <strong>Admin / Manager</strong> and customize individual users in <strong>Staff &amp; Access</strong>.
          </p>
          <div class="rbac-role-tabs" id="rbac-role-tabs" role="tablist">
            ${ASSIGNABLE_ROLES.map((r, idx) => `
              <button type="button" class="rbac-role-tab${idx === 0 ? ' active' : ''}" data-role="${r}" role="tab">
                ${escapeHtml(ROLE_META[r]?.label || r)}
              </button>
            `).join('')}
          </div>
          <div id="rbac-role-editor"></div>
        </div>
      </div>

    </div>
  `;

  _bindSettingsTabs(container, ['shop', 'branding', 'staff', 'roles'], 'shop', routeParam);
  _bindOwnerHandlers(container);
  _bindRolePermissionsEditor(container, cfg);
  _bindStaffHandlers(container, currentEmail, true, cfg);
}

// ── Non-Owner (settings.view): segregated permissions & staff roster ──────────
function _renderViewerSettings(container, cfg, rbac, routeParam = null) {
  const roleLabel = ROLE_META[rbac.role]?.label || rbac.role;
  const roleDesc = ROLE_META[rbac.role]?.desc || '';

  const enabledPerms = PERMISSIONS.filter(p => can(rbac, p.key));
  const blockedPerms = PERMISSIONS.filter(p => !can(rbac, p.key));

  container.innerHTML = `
    <div class="admin-settings-wrap">
      <div class="settings-tabs" role="tablist" aria-label="Settings sections">
        <button type="button" class="settings-tab" data-tab="permissions" role="tab">My Permissions</button>
        <button type="button" class="settings-tab" data-tab="roster" role="tab">Staff Roster</button>
      </div>

      <div class="settings-pane" data-pane="permissions">
        <div class="card settings-card">
          <p class="settings-section-label">My Role &amp; Permissions</p>
          <p class="settings-section-hint">
            Signed in as <strong>${escapeHtml(rbac.email)}</strong>
            &nbsp;<span class="staff-role-badge role-${escapeHtml(rbac.role)}">${escapeHtml(roleLabel)}</span>
          </p>
          ${roleDesc ? `<p class="rbac-role-desc">${escapeHtml(roleDesc)}</p>` : ''}
          <div class="rbac-perm-category">
            <div class="rbac-perm-cat-title">Enabled (${enabledPerms.length})</div>
            <div class="rbac-perm-list">
              ${enabledPerms.map(p => `
                <div class="rbac-perm-row">
                  <div class="rbac-perm-info">
                    <div class="rbac-perm-title">${escapeHtml(p.label)}</div>
                    <div class="rbac-perm-desc">${escapeHtml(p.desc)}</div>
                  </div>
                  <span class="staff-status-badge status-active">Allowed</span>
                </div>
              `).join('')}
            </div>
          </div>
          ${blockedPerms.length ? `
          <div class="rbac-perm-category">
            <div class="rbac-perm-cat-title">Restricted (${blockedPerms.length})</div>
            <div class="rbac-perm-list">
              ${blockedPerms.map(p => `
                <div class="rbac-perm-row">
                  <div class="rbac-perm-info">
                    <div class="rbac-perm-title">${escapeHtml(p.label)}</div>
                    <div class="rbac-perm-desc">${escapeHtml(p.desc)}</div>
                  </div>
                  <span class="staff-status-badge status-pending">Disabled</span>
                </div>
              `).join('')}
            </div>
          </div>` : ''}
        </div>
      </div>

      <div class="settings-pane" data-pane="roster" hidden>
        ${_staffSectionHTML(false)}
      </div>
    </div>
  `;

  _bindSettingsTabs(container, ['permissions', 'roster'], 'permissions', routeParam);
  _bindStaffHandlers(container, rbac.email, false, cfg);
}

// ── Shared staff section HTML ─────────────────────────────────────────────────
function _staffSectionHTML(isOwner = false) {
  return `
    <div class="card settings-card" id="settings-staff-card">
      <p class="settings-section-label">Staff Access${isOwner ? '' : ' (Read-Only)'}</p>
      <p class="settings-section-hint">
        ${isOwner
      ? 'Manage staff emails, roles, and per-user permission overrides.'
      : 'Staff directory for this shop. Only the shop owner can add, remove, or change staff roles.'}
      </p>
      <div id="staff-list" class="staff-email-list">
        <p class="settings-loading">Loading…</p>
      </div>
      ${isOwner ? `
      <form id="add-email-form" class="settings-add-form" novalidate>
        <input id="add-email-input" type="email" class="settings-add-input"
               aria-label="Staff email address"
               placeholder="staff@example.com" autocomplete="off" />
        <select id="add-role-select" class="settings-role-select" aria-label="Staff role">
          ${_roleOptionsHTML('cashier')}
        </select>
        <button type="submit" class="settings-add-btn">Add</button>
      </form>
      <p id="add-email-error" class="settings-error" style="display:none;"></p>
      <div id="pending-requests-wrap" class="pending-requests-wrap" style="display:none;">
        <p class="settings-section-label" style="margin-top:16px;">Pending Access Requests</p>
        <div id="pending-requests-list" class="staff-email-list"></div>
      </div>` : ''}
    </div>`;
}

// ── Owner-only: Role Permission Defaults Editor ───────────────────────────────
function _bindRolePermissionsEditor(container, initialCfg) {
  let liveCfg = initialCfg || {};
  let activeRole = ASSIGNABLE_ROLES[0]; // 'cashier'

  const tabsWrap = container.querySelector('#rbac-role-tabs');
  const editorEl = container.querySelector('#rbac-role-editor');
  if (!tabsWrap || !editorEl) return;

  function _renderEditor() {
    const meta = ROLE_META[activeRole] || {};
    const defaults = ROLE_DEFAULTS[activeRole] || {};
    const savedOverrides = (liveCfg.role_permissions && liveCfg.role_permissions[activeRole]) || {};
    const grouped = _groupPermissionsByCategory();

    const groupsHtml = grouped.map(([cat, perms]) => `
      <div class="rbac-perm-category">
        <div class="rbac-perm-cat-title">${escapeHtml(cat)}</div>
        <div class="rbac-perm-list">
          ${perms.map(p => {
      const effective = typeof savedOverrides[p.key] === 'boolean'
        ? savedOverrides[p.key]
        : Boolean(defaults[p.key]);
      return `
              <label class="rbac-perm-row${p.sensitive ? ' rbac-perm-row--sensitive' : ''}">
                <div class="rbac-perm-info">
                  <div class="rbac-perm-title">
                    <span>${escapeHtml(p.label)}</span>
                    ${p.sensitive ? '<span class="rbac-sensitive-badge">Sensitive</span>' : ''}
                  </div>
                  <div class="rbac-perm-desc">${escapeHtml(p.desc)}</div>
                </div>
                <input type="checkbox" class="rbac-perm-toggle" data-perm="${escapeHtml(p.key)}" ${effective ? 'checked' : ''} />
              </label>
            `;
    }).join('')}
        </div>
      </div>
    `).join('');

    editorEl.innerHTML = `
      <p class="rbac-role-desc">${escapeHtml(meta.desc || '')}</p>
      ${groupsHtml}
      <div class="rbac-actions-row">
        <button type="button" id="rbac-save-role-btn" class="btn btn-primary">Save ${escapeHtml(meta.shortLabel || activeRole)} Permissions</button>
        <button type="button" id="rbac-reset-role-btn" class="btn btn-secondary">Reset to Defaults</button>
      </div>
    `;

    editorEl.querySelector('#rbac-save-role-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      const newMap = {};
      editorEl.querySelectorAll('.rbac-perm-toggle').forEach(cb => {
        newMap[cb.dataset.perm] = Boolean(cb.checked);
      });
      btn.disabled = true;
      btn.textContent = 'Saving…';
      try {
        const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
        await setDoc(configRef, { role_permissions: { [activeRole]: newMap } }, { merge: true });
        liveCfg = {
          ...liveCfg,
          role_permissions: { ...(liveCfg.role_permissions || {}), [activeRole]: newMap }
        };
        setCurrentRBACConfig(liveCfg);
        toast.success(`Saved permissions for ${meta.label || activeRole}`);
      } catch (err) {
        toast.error('Could not save role permissions: ' + err.message);
      } finally {
        btn.disabled = false;
        btn.textContent = `Save ${meta.shortLabel || activeRole} Permissions`;
      }
    });

    editorEl.querySelector('#rbac-reset-role-btn').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      btn.disabled = true;
      try {
        const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
        await updateDoc(configRef, new FieldPath('role_permissions', activeRole), deleteField());
        if (liveCfg.role_permissions) delete liveCfg.role_permissions[activeRole];
        setCurrentRBACConfig(liveCfg);
        _renderEditor();
        toast.success(`Reset ${meta.label || activeRole} to defaults`);
      } catch (err) {
        toast.error('Could not reset defaults: ' + err.message);
        btn.disabled = false;
      }
    });
  }

  tabsWrap.addEventListener('click', (e) => {
    const tab = e.target.closest('.rbac-role-tab');
    if (!tab) return;
    activeRole = tab.dataset.role;
    tabsWrap.querySelectorAll('.rbac-role-tab').forEach(t => t.classList.toggle('active', t.dataset.role === activeRole));
    _renderEditor();
  });

  _renderEditor();
}

// ── Owner-only: config section handlers ───────────────────────────────────────
function _bindOwnerHandlers(container) {
  // Theme picker active state
  function _renderThemePicker() {
    const active = document.documentElement.dataset.theme || 'orange';
    container.querySelectorAll('.theme-swatch').forEach(btn => {
      const isActive = btn.dataset.themeId === active;
      btn.classList.toggle('theme-swatch--active', isActive);
      btn.setAttribute('aria-checked', String(isActive));
    });
  }
  _renderThemePicker();

  container.querySelector('#settings-theme-grid').addEventListener('click', async (e) => {
    const btn = e.target.closest('.theme-swatch');
    if (!btn) return;
    const themeId = btn.dataset.themeId;
    const isDark = document.documentElement.dataset.dark === 'true';
    applyTheme(themeId, isDark);
    _renderThemePicker();
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { theme: themeId }, { merge: true });
    } catch (err) {
      console.error('[Vikretha] Could not save theme:', err);
    }
  });

  // Shop Identity save
  container.querySelector('#save-shop-identity').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const nameVal = container.querySelector('#admin-shop-name').value.trim();
    if (!nameVal) { toast.error('Shop name cannot be empty'); return; }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { shopName: nameVal }, { merge: true });
      const brandEl = document.querySelector('.sidebar-brand-wordmark, .sidebar-brand-name');
      if (brandEl) brandEl.textContent = nameVal;
      const headerWordmark = document.querySelector('.header-brand-wordmark');
      if (headerWordmark) headerWordmark.textContent = nameVal;
      toast.success('Shop name saved');
    } catch (err) {
      toast.error('Could not save: ' + err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Save';
    }
  });

  // Receipt Branding save
  container.querySelector('#save-receipt-branding').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const logoUrl = container.querySelector('#admin-logo-url').value.trim();
    const footer = container.querySelector('#admin-receipt-footer').value.trim();
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { receiptLogoUrl: logoUrl, receiptFooter: footer }, { merge: true });
      const shopNameEl = document.querySelector('.sidebar-brand-wordmark, .sidebar-brand-name, .header-brand-wordmark');
      const liveShopName = shopNameEl ? shopNameEl.textContent.trim() : '';

      const brandEl = document.querySelector('.sidebar-brand');
      if (brandEl) {
        if (logoUrl) {
          brandEl.innerHTML = `<img src="${logoUrl}" class="sidebar-brand-logo" alt="${liveShopName || 'Shop logo'}">`;
        } else {
          brandEl.innerHTML = `<span class="sidebar-brand-wordmark">${liveShopName || document.title}</span>`;
        }
      }

      const pageTitleEl = document.getElementById('page-title');
      if (pageTitleEl) {
        if (logoUrl) {
          pageTitleEl.innerHTML = `<img src="${logoUrl}" class="header-brand-logo" alt="${liveShopName || 'Shop logo'}">`;
        } else {
          pageTitleEl.innerHTML = `<span class="header-brand-wordmark">${liveShopName || document.title}</span>`;
        }
      }
      toast.success('Receipt branding saved');
    } catch (err) {
      toast.error('Could not save: ' + err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Save';
    }
  });

  // Login Screen branding save
  container.querySelector('#save-login-branding').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const tagline = container.querySelector('#admin-login-tagline').value.trim();
    const desc = container.querySelector('#admin-login-desc').value.trim();
    const features = container.querySelector('#admin-login-features').value.trim();
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { loginTagline: tagline, loginDesc: desc, loginFeatures: features }, { merge: true });
      toast.success('Login screen saved');
    } catch (err) {
      toast.error('Could not save: ' + err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Save';
    }
  });

  // GST Defaults save
  container.querySelector('#save-gst-defaults').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const purchaseGstPct = parseFloat(container.querySelector('#admin-purchase-gst').value);
    const sellingGstPct = parseFloat(container.querySelector('#admin-selling-gst').value);
    if (isNaN(purchaseGstPct) || purchaseGstPct < 0 || purchaseGstPct > 100) {
      toast.error('Purchase GST must be between 0 and 100');
      return;
    }
    if (isNaN(sellingGstPct) || sellingGstPct < 0 || sellingGstPct > 100) {
      toast.error('Selling GST must be between 0 and 100');
      return;
    }
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { purchaseGstPct, sellingGstPct }, { merge: true });
      toast.success('GST defaults saved');
    } catch (err) {
      toast.error('Could not save: ' + err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Save';
    }
  });

  // Access Mode save
  container.querySelector('#save-access-mode').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const selected = container.querySelector('input[name="access-mode"]:checked')?.value || 'invite_only';
    btn.disabled = true; btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { accessMode: selected }, { merge: true });
      toast.success('Shop access mode saved');
      if (typeof container._reloadPendingRequests === 'function') {
        await container._reloadPendingRequests(selected);
      }
    } catch (err) {
      toast.error('Could not save: ' + err.message);
    } finally {
      btn.disabled = false; btn.textContent = 'Save';
    }
  });
}

// ── Per-User Permission Overrides Modal (Owner only) ──────────────────────────
function _openUserOverridesModal(email, cfg, onSaved) {
  const normEmail = normalizeEmail(email);
  const resolved = resolvePermissions(cfg, normEmail);
  const roleLabel = ROLE_META[resolved.role]?.label || resolved.role;
  const roleDefaults = {
    ...(ROLE_DEFAULTS[resolved.role] || ROLE_DEFAULTS.cashier),
    ...((cfg.role_permissions && cfg.role_permissions[resolved.role]) || {})
  };
  const currentOverrides = resolved.userOverrides || {};

  const { sheet, close: _close } = createModalShell({
    title: `Permissions: ${normEmail}`,
    size: 'lg'
  });

  const body = document.createElement('div');
  body.className = 'modal-body';

  const grouped = _groupPermissionsByCategory();
  const groupsHtml = grouped.map(([cat, perms]) => `
    <div class="rbac-perm-category">
      <div class="rbac-perm-cat-title">${escapeHtml(cat)}</div>
      <div class="rbac-perm-list">
        ${perms.map(p => {
    const roleDefault = Boolean(roleDefaults[p.key]);
    const ov = currentOverrides[p.key];
    const val = ov === true ? 'allow' : (ov === false ? 'deny' : 'inherit');
    return `
            <div class="rbac-perm-row${p.sensitive ? ' rbac-perm-row--sensitive' : ''}">
              <div class="rbac-perm-info">
                <div class="rbac-perm-title">
                  <span>${escapeHtml(p.label)}</span>
                  ${p.sensitive ? '<span class="rbac-sensitive-badge">Sensitive</span>' : ''}
                </div>
                <div class="rbac-perm-desc">${escapeHtml(p.desc)}</div>
              </div>
              <select class="rbac-override-select" data-perm="${escapeHtml(p.key)}" aria-label="Override ${escapeHtml(p.label)}">
                <option value="inherit"${val === 'inherit' ? ' selected' : ''}>Default (${roleDefault ? 'On' : 'Off'})</option>
                <option value="allow"${val === 'allow' ? ' selected' : ''}>Allow</option>
                <option value="deny"${val === 'deny' ? ' selected' : ''}>Deny</option>
              </select>
            </div>
          `;
  }).join('')}
      </div>
    </div>
  `).join('');

  body.innerHTML = `
    <p class="rbac-role-desc" style="margin-bottom:14px;">
      Base Role: <strong>${escapeHtml(roleLabel)}</strong>. Override specific permissions just for <strong>${escapeHtml(normEmail)}</strong> (e.g., allow a trusted manager to view cost &amp; profit, or give a cashier inventory access).
    </p>
    ${groupsHtml}
    <div class="rbac-actions-row">
      <button type="button" id="user-ov-save" class="btn btn-primary">Save Overrides</button>
      <button type="button" id="user-ov-clear" class="btn btn-secondary">Clear All Overrides</button>
    </div>
  `;

  sheet.appendChild(body);

  body.querySelector('#user-ov-save').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    const overrides = {};
    body.querySelectorAll('.rbac-override-select').forEach(sel => {
      if (sel.value === 'allow') overrides[sel.dataset.perm] = true;
      else if (sel.value === 'deny') overrides[sel.dataset.perm] = false;
    });
    btn.disabled = true;
    btn.textContent = 'Saving…';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      if (Object.keys(overrides).length === 0) {
        await updateDoc(configRef, new FieldPath('user_permissions', normEmail), deleteField());
      } else {
        await updateDoc(configRef, new FieldPath('user_permissions', normEmail), overrides);
      }
      toast.success(`Saved custom permissions for ${normEmail}`);
      _close(true);
      await onSaved?.();
    } catch (err) {
      toast.error('Could not save overrides: ' + err.message);
      btn.disabled = false;
      btn.textContent = 'Save Overrides';
    }
  });

  body.querySelector('#user-ov-clear').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await updateDoc(configRef, new FieldPath('user_permissions', normEmail), deleteField());
      toast.success(`Cleared custom overrides for ${normEmail}`);
      _close(true);
      await onSaved?.();
    } catch (err) {
      toast.error('Could not clear overrides: ' + err.message);
      btn.disabled = false;
    }
  });
}

// ── Shared: staff section handlers ───────────────────────────────────────────
function _bindStaffHandlers(container, currentEmail, isOwner = false, initialCfg = {}) {
  let latestCfg = initialCfg;

  async function _loadPendingRequests(overrideAccessMode = null) {
    if (!isOwner) return;
    const wrap = container.querySelector('#pending-requests-wrap');
    const list = container.querySelector('#pending-requests-list');
    if (!wrap || !list) return;

    try {
      let accessMode = overrideAccessMode;
      if (!accessMode) {
        const cfgSnap = await getDoc(doc(db, 'shops', SHOP_ID, 'config', 'main'));
        accessMode = cfgSnap.exists() ? (cfgSnap.data().accessMode || 'invite_only') : 'invite_only';
      }
      const reqSnap = await getDocs(collection(db, 'shops', SHOP_ID, 'access_requests'));
      const requests = reqSnap.docs.map(d => ({ id: d.id, ...d.data() }));

      const reqBadge = container.querySelector('#settings-req-badge');
      if (reqBadge) {
        reqBadge.textContent = String(requests.length);
        reqBadge.style.display = requests.length > 0 ? 'inline-flex' : 'none';
      }

      if (accessMode !== 'request_access' && requests.length === 0) {
        wrap.style.display = 'none';
        return;
      }

      wrap.style.display = 'block';
      if (requests.length === 0) {
        list.innerHTML = '<p class="settings-empty">No pending access requests.</p>';
        return;
      }

      list.innerHTML = requests.map(req => {
        const email = (req.email || req.id || '').toLowerCase();
        return `
          <div class="staff-email-item" data-req-email="${escapeHtml(email)}">
            <div class="staff-email-info">
              <span class="staff-email-text">${escapeHtml(email)}</span>
              <span class="staff-status-badge status-pending">Requested</span>
            </div>
            <div class="req-actions">
              <select class="settings-role-select req-role-select" aria-label="Role for ${escapeHtml(email)}">
                ${_roleOptionsHTML('cashier')}
              </select>
              <button type="button" class="req-approve-btn" data-email="${escapeHtml(email)}">Approve</button>
              <button type="button" class="staff-remove-btn req-dismiss-btn" data-email="${escapeHtml(email)}">Dismiss</button>
            </div>
          </div>`;
      }).join('');
    } catch (err) {
      console.warn('[Vikretha] Could not load access requests:', err);
    }
  }

  container._reloadPendingRequests = _loadPendingRequests;

  async function _loadStaff() {
    const staffList = container.querySelector('#staff-list');
    staffList.innerHTML = '<p class="settings-loading">Loading…</p>';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      const [snap, profilesSnap] = await Promise.all([
        getDoc(configRef),
        getDocs(collection(db, 'shops', SHOP_ID, 'staff_profiles')).catch(() => ({ docs: [] }))
      ]);
      latestCfg = snap.exists() ? snap.data() : {};
      const emails = latestCfg.authorized_emails || [];
      const roles = latestCfg.staff_roles || {};
      const userOv = latestCfg.user_permissions || {};
      const profiles = {};
      (profilesSnap.docs || []).forEach(d => {
        profiles[d.id.toLowerCase()] = d.data();
      });

      if (emails.length === 0) {
        staffList.innerHTML = '<p class="settings-empty">No staff added yet.</p>';
        return;
      }

      staffList.innerHTML = emails.map(email => {
        const norm = email.toLowerCase();
        const rawRole = roles[email] || roles[norm] || 'cashier';
        const role = rawRole === 'member' ? 'cashier' : rawRole;
        const roleLabel = ROLE_META[role]?.shortLabel || role;
        const isSelf = norm === currentEmail.toLowerCase();
        const isActive = Boolean(profiles[norm]?.status === 'active');
        const statusBadge = isActive
          ? '<span class="staff-status-badge status-active">Active</span>'
          : '<span class="staff-status-badge status-pending">Pending Sign-in</span>';

        const ovObj = userOv[email] || userOv[norm] || {};
        const ovCount = Object.keys(ovObj).length;
        const customBadge = ovCount > 0
          ? `<span class="staff-custom-badge">${ovCount} custom</span>`
          : '';

        const ownerActions = (isOwner && role !== 'owner' && !isSelf) ? `
          <div class="staff-row-actions">
            <select class="settings-role-select staff-inline-role" data-email="${escapeHtml(email)}" aria-label="Role for ${escapeHtml(email)}">
              ${_roleOptionsHTML(role)}
            </select>
            <button type="button" class="staff-perms-btn" data-email="${escapeHtml(email)}">Perms</button>
            <button type="button" class="staff-remove-btn" data-email="${escapeHtml(email)}" data-role="${escapeHtml(role)}">Remove</button>
          </div>` : (isOwner ? `
          <button type="button" class="staff-remove-btn"
            data-email="${escapeHtml(email)}"
            data-role="${escapeHtml(role)}"
            ${isSelf ? 'disabled title="Cannot remove your own account"' : ''}>
            Remove
          </button>` : '');

        return `
          <div class="staff-email-item">
            <div class="staff-email-info">
              <span class="staff-email-text">${escapeHtml(email)}</span>
              <span class="staff-role-badge role-${escapeHtml(role)}">${escapeHtml(roleLabel)}</span>
              ${statusBadge}
              ${customBadge}
            </div>
            ${ownerActions}
          </div>`;
      }).join('');
    } catch (err) {
      console.error('[Vikretha] Could not load staff list:', err);
      container.querySelector('#staff-list').innerHTML =
        '<p class="settings-error">Could not load staff list.</p>';
    }
  }

  _loadStaff();
  _loadPendingRequests();

  if (!isOwner) return;

  // Approve / Dismiss pending requests (owner only)
  const reqListEl = container.querySelector('#pending-requests-list');
  if (reqListEl) {
    reqListEl.addEventListener('click', async (e) => {
      const approveBtn = e.target.closest('.req-approve-btn');
      const dismissBtn = e.target.closest('.req-dismiss-btn');
      if (!approveBtn && !dismissBtn) return;

      const row = e.target.closest('.staff-email-item');
      const email = (approveBtn || dismissBtn).dataset.email;
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      const reqRef = doc(db, 'shops', SHOP_ID, 'access_requests', email);

      if (approveBtn) {
        const role = row?.querySelector('.req-role-select')?.value || 'cashier';
        approveBtn.disabled = true;
        approveBtn.textContent = '...';
        try {
          await setDoc(configRef, { authorized_emails: arrayUnion(email) }, { merge: true });
          await updateDoc(configRef, new FieldPath('staff_roles', email), role);
          await deleteDoc(reqRef).catch(() => { });
          toast.success(`Approved ${email} as ${ROLE_META[role]?.shortLabel || role}`);
          await Promise.all([_loadStaff(), _loadPendingRequests()]);
        } catch (err) {
          approveBtn.disabled = false;
          approveBtn.textContent = 'Approve';
          toast.error('Could not approve: ' + err.message);
        }
      } else if (dismissBtn) {
        dismissBtn.disabled = true;
        dismissBtn.textContent = '...';
        try {
          await deleteDoc(reqRef);
          toast.success(`Dismissed request from ${email}`);
          await _loadPendingRequests();
        } catch (err) {
          dismissBtn.disabled = false;
          dismissBtn.textContent = 'Dismiss';
          toast.error('Could not dismiss: ' + err.message);
        }
      }
    });
  }

  // Inline role change
  const staffListEl = container.querySelector('#staff-list');
  staffListEl.addEventListener('change', async (e) => {
    const sel = e.target.closest('.staff-inline-role');
    if (!sel) return;
    const targetEmail = sel.dataset.email;
    const newRole = sel.value;
    sel.disabled = true;
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await updateDoc(configRef, new FieldPath('staff_roles', targetEmail), newRole);
      toast.success(`Updated ${targetEmail} to ${ROLE_META[newRole]?.label || newRole}`);
      await _loadStaff();
    } catch (err) {
      toast.error('Could not update role: ' + err.message);
      sel.disabled = false;
    }
  });

  // Per-user overrides & Remove email
  staffListEl.addEventListener('click', async (e) => {
    const permsBtn = e.target.closest('.staff-perms-btn');
    if (permsBtn) {
      _openUserOverridesModal(permsBtn.dataset.email, latestCfg, _loadStaff);
      return;
    }

    const btn = e.target.closest('.staff-remove-btn');
    if (!btn || btn.disabled) return;
    const emailToRemove = btn.dataset.email;
    toast.confirm('Remove access for ' + emailToRemove + '?', async () => {
      btn.disabled = true;
      btn.textContent = '...';
      try {
        const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
        await updateDoc(configRef,
          'authorized_emails', arrayRemove(emailToRemove),
          new FieldPath('staff_roles', emailToRemove), deleteField(),
          new FieldPath('user_permissions', emailToRemove.toLowerCase()), deleteField()
        );
        await deleteDoc(doc(db, 'shops', SHOP_ID, 'staff_profiles', emailToRemove.toLowerCase())).catch(() => { });
        await _loadStaff();
      } catch (err) {
        console.error('[Vikretha] Could not remove email:', err);
        btn.disabled = false;
        btn.textContent = 'Remove';
        toast.error('Could not remove: ' + err.message);
      }
    });
  });

  // Add email
  container.querySelector('#add-email-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const input = container.querySelector('#add-email-input');
    const roleSelect = container.querySelector('#add-role-select');
    const errorEl = container.querySelector('#add-email-error');
    const submitBtn = container.querySelector('.settings-add-btn');
    const email = input.value.trim().toLowerCase();
    const role = roleSelect.value;

    errorEl.style.display = 'none';

    if (!_isValidEmail(email)) {
      errorEl.textContent = 'Please enter a valid email address.';
      errorEl.style.display = 'block';
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Adding...';
    try {
      const configRef = doc(db, 'shops', SHOP_ID, 'config', 'main');
      await setDoc(configRef, { authorized_emails: arrayUnion(email) }, { merge: true });
      await updateDoc(configRef, new FieldPath('staff_roles', email), role);
      await deleteDoc(doc(db, 'shops', SHOP_ID, 'access_requests', email)).catch(() => { });
      input.value = '';
      roleSelect.value = 'cashier';
      toast.success(`Added ${email} as ${ROLE_META[role]?.shortLabel || role}`);
      await Promise.all([_loadStaff(), _loadPendingRequests()]);
    } catch (err) {
      console.error('[Vikretha] Could not add email:', err);
      errorEl.textContent = 'Could not add: ' + err.message;
      errorEl.style.display = 'block';
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Add';
    }
  });
}
