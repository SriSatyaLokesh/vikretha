/**
 * app.js — Vikretha Application Entry Point
 * Hash router + Firebase auth guard + lazy module loader
 */
import { auth } from './lib/firebase-init.js';
import { onAuthStateChanged } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js';
import { SHOP_NAME, LOGO_URL, SHOP_ID } from './shop.config.js';
import { hasOpenModals, closeTopModal } from './lib/modal.js';
import {
  setCurrentRBACConfig,
  clearRBACCache,
  getCurrentRBAC,
  can,
  canAccessRoute,
  getDefaultRoute,
  ROLE_META
} from './lib/rbac.js';

// ----- App Shell -----
// ── SVG icons for nav ───────────────────────────────────────────────────────
const NAV_ICONS = {
  dashboard: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
    <rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>`,
  billing: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="9"/><path d="M12 8v8M8 12h8"/></svg>`,
  inventory: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/></svg>`,
  customers: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
  reports: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>`,
  settings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round">
    <circle cx="12" cy="12" r="3"/>
    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`,
  adminSettings: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`,
};

const NAV_ITEMS = [
  { route: 'dashboard', label: 'Dashboard' },
  { route: 'billing', label: 'Sale' },
  { route: 'inventory', label: 'Inventory' },
  { route: 'customers', label: 'Customers' },
  { route: 'reports', label: 'Reports' },
  { route: 'settings', label: 'Settings' },
];

const MOBILE_PRIMARY_ROUTES = ['dashboard', 'billing', 'inventory', 'reports', 'settings'];

const SHOP_ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4Z"/><path d="M3 6h18"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>`;

function _getAuthorizedNavItems(rbac) {
  if (!rbac || !rbac.role) return [];
  const items = [];
  if (can(rbac, 'dashboard.view')) items.push({ route: 'dashboard', href: '#/dashboard', label: 'Dashboard' });
  if (can(rbac, 'billing.create')) items.push({ route: 'billing', href: '#/billing', label: 'Sale' });
  if (can(rbac, 'inventory.view')) items.push({ route: 'inventory', href: '#/inventory', label: 'Inventory' });
  if (can(rbac, 'customers.view')) items.push({ route: 'customers', href: '#/customers', label: 'Customers' });

  const canSales = can(rbac, 'reports.view');
  const canCust = can(rbac, 'customers.view');
  const canBatches = can(rbac, 'batches.manage');
  if (canSales || canCust || canBatches) {
    const reportsHref = canSales ? '#/reports' : (canCust ? '#/reports/customers' : '#/reports/batches');
    items.push({ route: 'reports', href: reportsHref, label: 'Reports' });
  }

  if (rbac.role === 'owner' || can(rbac, 'settings.view')) {
    items.push({ route: 'settings', href: '#/settings', label: 'Settings' });
  }
  return items;
}

function buildNavItem(r, forSidebar) {
  const icon = NAV_ICONS[r.route] || '';
  const href = r.href || `#/${r.route}`;
  if (forSidebar) {
    return `<a href="${href}" data-route="${r.route}" class="sidebar-nav-item" aria-label="${r.label}">${icon}${r.label}</a>`;
  }
  return `<a href="${href}" data-route="${r.route}" aria-label="${r.label}">${icon}${r.label}</a>`;
}

function _partitionMobileNav(navItems) {
  if (navItems.length <= 5) {
    return { primary: navItems, overflow: [] };
  }
  const primary = [];
  const overflow = [];
  for (const item of navItems) {
    if (MOBILE_PRIMARY_ROUTES.includes(item.route) && primary.length < 5) {
      primary.push(item);
    } else {
      overflow.push(item);
    }
  }
  return { primary, overflow };
}

function _renderMobileOverflowMenu(overflow) {
  const wrap = document.getElementById('mobile-more-wrap');
  const menu = document.getElementById('mobile-more-menu');
  if (!wrap || !menu) return;
  if (!overflow || overflow.length === 0) {
    wrap.style.display = 'none';
    menu.innerHTML = '';
    return;
  }
  wrap.style.display = '';
  menu.innerHTML = overflow.map(r => {
    const icon = NAV_ICONS[r.route] || '';
    const href = r.href || `#/${r.route}`;
    return `<a href="${href}" data-route="${r.route}" class="mobile-more-item" role="menuitem">${icon}<span>${r.label}</span></a>`;
  }).join('');
}

function _applyRoleNav(rbac) {
  const navItems = _getAuthorizedNavItems(rbac);
  const sidebarNav = document.getElementById('sidebar-nav-list');
  if (sidebarNav) {
    sidebarNav.innerHTML = navItems.map(r => buildNavItem(r, true)).join('');
  }
  const { primary, overflow } = _partitionMobileNav(navItems);
  const mobileNav = document.getElementById('app-nav');
  if (mobileNav) {
    mobileNav.innerHTML = primary.map(r => buildNavItem(r, false)).join('');
  }
  _renderMobileOverflowMenu(overflow);
  const roleEl = document.getElementById('sidebar-role');
  if (roleEl && rbac?.role) {
    const meta = ROLE_META[rbac.role];
    roleEl.textContent = meta ? meta.shortLabel : rbac.role;
    roleEl.className = `staff-role-badge role-${rbac.role}`;
    roleEl.style.display = 'inline-block';
  }
}

function mountAppShell(rbac = null) {
  const root = document.getElementById('app');
  if (root.querySelector('.app-shell')) {
    if (rbac) _applyRoleNav(rbac);
    return; // already mounted
  }

  const navItems = _getAuthorizedNavItems(rbac);

  root.innerHTML = `
    <div class="app-shell">

      <!-- Desktop sidebar -->
      <aside class="app-sidebar" id="app-sidebar">
        <div class="sidebar-brand">
          ${LOGO_URL?.trim()
      ? `<img src="${LOGO_URL}" class="sidebar-brand-logo" alt="${SHOP_NAME}">`
      : `<span class="sidebar-brand-wordmark">${SHOP_NAME}</span>`}
        </div>
        <nav class="sidebar-nav" id="sidebar-nav-list">
          ${navItems.map(r => buildNavItem(r, true)).join('')}
        </nav>
        <div class="sidebar-footer">
          <div class="sidebar-user">
            <div class="sidebar-user-avatar" id="sidebar-avatar">?</div>
            <div style="min-width:0;flex:1;">
              <span class="sidebar-user-email" id="sidebar-email" style="display:block;"></span>
              <span id="sidebar-role" class="staff-role-badge" style="display:none;margin-top:3px;"></span>
            </div>
          </div>
        </div>
      </aside>

      <!-- Main content area -->
      <div class="app-main">
        <header class="app-header">
          <div class="page-title" id="page-title" aria-label="Shop name">
            ${LOGO_URL?.trim()
      ? `<img src="${LOGO_URL}" class="header-brand-logo" alt="${SHOP_NAME}">`
      : `<span class="header-brand-wordmark">${SHOP_NAME}</span>`}
          </div>
          <div id="header-actions">
          <div id="mobile-more-wrap" class="mobile-more-wrap" style="display:none;">
            <button id="mobile-more-btn" class="header-icon-btn" aria-label="More navigation" aria-haspopup="true" aria-expanded="false" title="More pages">
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
                <circle cx="12" cy="12" r="1"/><circle cx="12" cy="5" r="1"/><circle cx="12" cy="19" r="1"/>
              </svg>
            </button>
            <div id="mobile-more-menu" class="mobile-more-menu" role="menu" style="display:none;"></div>
          </div>
          <button id="dark-mode-header-btn" class="header-icon-btn" aria-label="Toggle dark mode" title="Toggle dark mode">
            <svg id="dark-mode-icon" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>
            </svg>
          </button>
          <button id="sign-out-header-btn" class="header-icon-btn" aria-label="Sign out" title="Sign out">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/>
              <polyline points="16 17 21 12 16 7"/>
              <line x1="21" y1="12" x2="9" y2="12"/>
            </svg>
          </button>
        </div>
        </header>
        <main class="app-content" id="app-content"></main>
      </div>

      <!-- Mobile bottom nav -->
      <nav class="app-nav" id="app-nav">
        ${navItems.map(r => buildNavItem(r, false)).join('')}
      </nav>

    </div>
  `;

  // Show current user email & role in sidebar
  const user = auth.currentUser;
  if (user?.email) {
    const emailEl = document.getElementById('sidebar-email');
    const avatarEl = document.getElementById('sidebar-avatar');
    if (emailEl) emailEl.textContent = user.email;
    if (avatarEl) avatarEl.textContent = user.email[0].toUpperCase();
  }
  if (rbac) _applyRoleNav(rbac);
}

// ----- Setup Config Checks -----
function _showSetupBanner(msg) {
  const banner = document.createElement('div');
  banner.id = 'setup-banner';
  banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:9999;background:#fef3c7;color:#92400e;padding:12px 20px;font-size:.875rem;font-family:system-ui,sans-serif;display:flex;align-items:center;gap:8px;box-shadow:0 2px 8px rgba(0,0,0,.08)';
  banner.innerHTML = `<span>⚠️</span><span>${msg} — edit <code style="background:#fde68a;border-radius:3px;padding:1px 4px">shop.config.js</code> and redeploy.</span>`;
  document.body.prepend(banner);
}

// ── Config sanity checks ──────────────────────────────────────────────
if (!SHOP_ID || SHOP_ID.trim() === '') {
  _showSetupBanner('SHOP_ID is not configured');
} else if (!SHOP_NAME || SHOP_NAME.trim() === '') {
  _showSetupBanner('SHOP_NAME is not configured');
}


// ── Header dark mode toggle ──────────────────────────────────────────────────
function _initHeaderControls() {
  const darkBtn = document.getElementById('dark-mode-header-btn');
  if (!darkBtn) return;

  function _updateDarkIcon() {
    const isDark = document.documentElement.dataset.dark === 'true';
    const icon = document.getElementById('dark-mode-icon');
    if (!icon) return;
    icon.innerHTML = isDark
      ? `<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>`
      : `<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>`;
  }

  _updateDarkIcon();

  darkBtn.addEventListener('click', () => {
    const isDark = document.documentElement.dataset.dark === 'true';
    const newDark = !isDark;
    const theme = document.documentElement.dataset.theme || 'orange';
    import('./lib/firebase-init.js').then(({ applyTheme }) => {
      applyTheme(theme, newDark);
      localStorage.setItem('vk_dark', String(newDark));
      _updateDarkIcon();
    });
  });

  const signOutBtn = document.getElementById('sign-out-header-btn');
  if (signOutBtn) {
    signOutBtn.addEventListener('click', async () => {
      signOutBtn.disabled = true;
      try {
        const { auth } = await import('./lib/firebase-init.js');
        const { signOut } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
        clearRBACCache();
        await signOut(auth);
        window.location.hash = '';
      } catch (err) {
        console.error('[Vikretha] Sign out failed:', err);
        signOutBtn.disabled = false;
      }
    });
  }

  const moreBtn = document.getElementById('mobile-more-btn');
  const moreMenu = document.getElementById('mobile-more-menu');
  const moreWrap = document.getElementById('mobile-more-wrap');
  if (moreBtn && moreMenu && moreWrap) {
    const _closeMoreMenu = () => {
      moreMenu.style.display = 'none';
      moreBtn.setAttribute('aria-expanded', 'false');
    };
    moreBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = moreMenu.style.display === 'none';
      moreMenu.style.display = open ? 'block' : 'none';
      moreBtn.setAttribute('aria-expanded', String(open));
    });
    moreMenu.addEventListener('click', () => _closeMoreMenu());
    document.addEventListener('click', (e) => {
      if (!moreWrap.contains(e.target)) _closeMoreMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && moreMenu.style.display !== 'none') {
        _closeMoreMenu();
        moreBtn.focus();
      }
    });
  }
}


// ── Update sidebar brand from Firestore (shopName + receiptLogoUrl) ──────────
async function _updateSidebarBrand() {
  try {
    const { getShopConfig } = await import('./lib/firebase-init.js');
    const cfg = await getShopConfig();
    const logoUrl = (cfg.receiptLogoUrl || '').trim();
    const shopName = (cfg.shopName || '').trim();

    // Desktop sidebar
    const brandEl = document.querySelector('.sidebar-brand');
    if (brandEl) {
      if (logoUrl) {
        brandEl.innerHTML = `<img src="${logoUrl}" class="sidebar-brand-logo" alt="${shopName || 'Shop logo'}">`;
      } else if (shopName) {
        brandEl.innerHTML = `<span class="sidebar-brand-wordmark">${shopName}</span>`;
      }
      // if neither set, keep the static default rendered by mountAppShell
    }

    // Mobile header
    const pageTitleEl = document.getElementById('page-title');
    if (pageTitleEl) {
      if (logoUrl) {
        pageTitleEl.innerHTML = `<img src="${logoUrl}" class="header-brand-logo" alt="${shopName || 'Shop logo'}">`;
      } else if (shopName) {
        pageTitleEl.innerHTML = `<span class="header-brand-wordmark">${shopName}</span>`;
      }
      // if neither set, keep the static default rendered by mountAppShell
    }

    // Update browser tab title to use actual shop name (not the hardcoded default)
    if (shopName) {
      const route = window.location.hash.replace('#/', '').split('/')[0] || 'dashboard';
      const _routeTitles = { dashboard: 'Dashboard', billing: 'New Sale', inventory: 'Inventory', customers: 'Customers', reports: 'Reports', settings: 'Settings', receipt: 'Receipt', adminSettings: 'Admin Settings' };
      document.title = (_routeTitles[route] ? _routeTitles[route] + ' \u2014 ' : '') + shopName;
    }
  } catch (err) {
    console.warn('[Vikretha] Could not update sidebar brand:', err);
  }
}

// ── Role-based nav refresh helper (exported for settings.js) ────────────────
export function refreshShellNav(rbac) {
  _applyRoleNav(rbac);
}

// ----- Auth Guard + Router -----
let currentUser = null;
let isAuthorizedUser = false;
let currentRBAC = null;

function _escapeHtml(str) {
  return String(str || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

async function _fetchShopConfigWithBootstrapRetry(db, docFn, getDocFn) {
  const configRef = docFn(db, 'shops', SHOP_ID, 'config', 'main');
  let snap = await getDocFn(configRef);
  if (!snap.exists()) {
    // Allow first-time Create Account bootstrapShopConfig() to finish writing
    await new Promise(r => setTimeout(r, 700));
    snap = await getDocFn(configRef);
  }
  return snap;
}

async function _renderUnauthorizedScreen(user, cfg, db, firestoreFns) {
  const { doc, getDoc, setDoc, serverTimestamp } = firestoreFns;
  const { signOut } = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js');
  const root = document.getElementById('app');
  const email = (user.email || '').trim().toLowerCase();
  const accessMode = cfg.accessMode === 'request_access' ? 'request_access' : 'invite_only';
  const shopDisplay = cfg.shopName || SHOP_NAME;

  let alreadyRequested = false;
  if (accessMode === 'request_access' && email) {
    try {
      const reqSnap = await getDoc(doc(db, 'shops', SHOP_ID, 'access_requests', email));
      alreadyRequested = reqSnap.exists();
    } catch (_) { }
  }

  const messageHtml = accessMode === 'request_access'
    ? (alreadyRequested
      ? 'Your access request has been sent. Please wait for the shop owner to approve it.'
      : 'Your email does not have access to this shop yet. You can send an access request to the owner.')
    : 'Please check with owner/supervisor to grant permission to your email.';

  const actionBtnHtml = (accessMode === 'request_access' && !alreadyRequested)
    ? `<button id="request-access-btn" class="btn btn-primary btn-full" style="margin-bottom:10px;">Request Access</button>`
    : '';

  root.innerHTML = `
    <div class="auth-screen">
      <div class="auth-brand-panel">
        <div class="auth-brand-tagline">${_escapeHtml(shopDisplay)}</div>
        <p class="auth-brand-desc">Shop access is managed by the owner.</p>
      </div>
      <div class="auth-form-panel">
        <div class="auth-card">
          <div class="auth-logo">${SHOP_ICON_SVG}</div>
          <h1 class="auth-title">Access Required</h1>
          <p class="auth-subtitle">Signed in as <strong>${_escapeHtml(user.email || '')}</strong></p>
          <div id="unauth-status-msg" class="alert ${alreadyRequested ? 'alert-success' : 'alert-error'}" style="margin-bottom:16px;font-size:0.875rem;line-height:1.5;">
            ${messageHtml}
          </div>
          ${actionBtnHtml}
          <button id="unauth-signout-btn" class="btn btn-full settings-signout-btn">Sign Out</button>
        </div>
      </div>
    </div>
  `;

  const reqBtn = document.getElementById('request-access-btn');
  if (reqBtn) {
    reqBtn.addEventListener('click', async () => {
      reqBtn.disabled = true;
      reqBtn.textContent = 'Sending request...';
      try {
        await setDoc(doc(db, 'shops', SHOP_ID, 'access_requests', email), {
          email,
          uid: user.uid,
          requestedAt: serverTimestamp()
        });
        const msgEl = document.getElementById('unauth-status-msg');
        if (msgEl) {
          msgEl.className = 'alert alert-success';
          msgEl.textContent = 'Your access request has been sent. Please wait for the shop owner to approve it.';
        }
        reqBtn.remove();
      } catch (err) {
        reqBtn.disabled = false;
        reqBtn.textContent = 'Request Access';
        const msgEl = document.getElementById('unauth-status-msg');
        if (msgEl) msgEl.textContent = 'Could not send request: ' + (err.message || 'Permission denied');
      }
    });
  }

  document.getElementById('unauth-signout-btn')?.addEventListener('click', async () => {
    await signOut(auth);
  });
}

onAuthStateChanged(auth, async (user) => {
  currentUser = user;
  isAuthorizedUser = false;
  currentRBAC = null;

  if (!user) {
    clearRBACCache();
    // Unauthenticated — render auth screen fullscreen (no app shell)
    const root = document.getElementById('app');
    root.innerHTML = '';
    import('./modules/auth.js').then(m => m.render(root)).catch(console.error);
    return;
  }

  try {
    const { db, loadThemeFromFirestore } = await import('./lib/firebase-init.js');
    const firestoreFns = await import('https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js');
    const { doc, getDoc, setDoc, serverTimestamp } = firestoreFns;

    const snap = await _fetchShopConfigWithBootstrapRetry(db, doc, getDoc);
    const cfg = snap.exists() ? snap.data() : null;
    const normalizedEmail = (user.email || '').trim().toLowerCase();
    const authorizedEmails = (cfg?.authorized_emails || []).map(e => String(e).trim().toLowerCase());
    const authorized = Boolean(cfg && normalizedEmail && authorizedEmails.includes(normalizedEmail));

    if (!authorized) {
      clearRBACCache();
      await _renderUnauthorizedScreen(user, cfg || {}, db, firestoreFns);
      return;
    }

    isAuthorizedUser = true;
    currentRBAC = setCurrentRBACConfig(cfg, normalizedEmail);

    // Non-blocking: record active sign-in status for Settings staff list
    setDoc(doc(db, 'shops', SHOP_ID, 'staff_profiles', normalizedEmail), {
      uid: user.uid,
      email: normalizedEmail,
      status: 'active',
      lastLoginAt: serverTimestamp()
    }, { merge: true }).catch(() => { });

    // Authorized — mount shell with RBAC nav, then route
    mountAppShell(currentRBAC);
    _initHeaderControls();
    _initDesktopKeyboardShortcuts();
    _updateSidebarBrand();
    // Load theme from Firestore (overrides static COLOR_THEME default)
    loadThemeFromFirestore().catch(() => { });

    const defaultRoute = getDefaultRoute(currentRBAC);
    const route = (window.location.hash.replace('#/', '') || '').split('/')[0];
    if (!route || route === 'login') {
      window.location.hash = `#/${defaultRoute}`;
    } else {
      handleRoute();
    }
  } catch (err) {
    console.error('[Vikretha] Auth authorization check failed:', err);
    const root = document.getElementById('app');
    root.innerHTML = `<div class="admin-denied" style="padding:32px;text-align:center;"><p>Could not verify shop access. Please refresh and try again.</p></div>`;
  }
});

// ----- Route Handler -----
const PROTECTED_ROUTES = ['dashboard', 'billing', 'inventory', 'customers', 'reports', 'settings', 'receipt', 'adminSettings'];

async function handleRoute() {
  const hash = window.location.hash;
  const routeParts = (hash.replace('#/', '') || '').split('/');
  const route = routeParts[0] || '';
  const routeParam = routeParts.length > 1
    ? decodeURIComponent(routeParts.slice(1).join('/'))
    : null;

  // If unauthenticated or unauthorized and trying to access protected route → block
  if ((!currentUser || !isAuthorizedUser) && PROTECTED_ROUTES.includes(route)) {
    if (!currentUser) {
      const root = document.getElementById('app');
      root.innerHTML = '';
      import('./modules/auth.js').then(m => m.render(root)).catch(console.error);
    }
    return;
  }

  const rbac = currentRBAC || await getCurrentRBAC();
  currentRBAC = rbac;
  const fallbackRoute = getDefaultRoute(rbac);

  // Logged-in user visiting / or login → default authorized route
  if (currentUser && (!route || route === 'login')) {
    window.location.hash = `#/${fallbackRoute}`;
    return;
  }

  // RBAC route guard
  if (PROTECTED_ROUTES.includes(route) && !canAccessRoute(rbac, route, routeParam)) {
    if (window.location.hash !== `#/${fallbackRoute}`) {
      import('./lib/toast.js').then(({ toast }) => {
        toast.warn('You do not have permission to access that page.');
      }).catch(() => { });
      window.location.hash = `#/${fallbackRoute}`;
    }
    return;
  }

  // Update active nav links (both bottom nav, sidebar, and mobile overflow menu)
  document.querySelectorAll('[data-route]').forEach(link => {
    link.classList.toggle('active', link.dataset.route === route);
  });
  const moreBtn = document.getElementById('mobile-more-btn');
  const moreMenu = document.getElementById('mobile-more-menu');
  if (moreBtn && moreMenu) {
    const hasActiveOverflow = Boolean(moreMenu.querySelector(`[data-route="${route}"]`));
    moreBtn.classList.toggle('active', hasActiveOverflow);
  }

  // Update browser tab title per route (header always shows shop name/logo)
  const _routeTitles = { dashboard: 'Dashboard', billing: 'New Sale', inventory: 'Inventory', customers: 'Customers', reports: 'Reports', settings: 'Settings', receipt: 'Receipt', adminSettings: 'Admin Settings' };
  document.title = (_routeTitles[route] ? _routeTitles[route] + ' — ' : '') + SHOP_NAME;

  // Lazy load and render the route module
  const content = document.getElementById('app-content');
  if (!content) return;
  content.innerHTML = '<div style="padding:32px;text-align:center;"><div class="spinner" style="margin:0 auto;"></div></div>';

  try {
    const module = await import(`./modules/${route}.js`);
    module.render(content, routeParam);
    // Page enter transition
    content.classList.remove('page-enter');
    void content.offsetWidth; // force reflow to restart animation
    content.classList.add('page-enter');
  } catch (err) {
    const isNotFound = err?.message?.includes('Failed to fetch') ||
      err?.message?.includes('dynamically imported') ||
      err?.name === 'TypeError';
    content.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:center;min-height:60vh;padding:24px;">
        <div style="
          background:var(--bg-surface);
          border:1px solid var(--border);
          border-radius:16px;
          padding:40px 32px;
          max-width:360px;
          width:100%;
          text-align:center;
          box-shadow:var(--shadow-md);
        ">
          <div style="
            width:64px;height:64px;
            background:var(--danger-bg);
            border-radius:50%;
            display:flex;align-items:center;justify-content:center;
            margin:0 auto 20px;
            font-size:1.75rem;
          ">⚠️</div>
          <h2 style="
            font-size:1.125rem;
            font-weight:700;
            color:var(--text-primary);
            margin:0 0 8px;
          ">Unable to load page</h2>
          <p style="
            font-size:0.875rem;
            color:var(--text-secondary);
            margin:0 0 24px;
            line-height:1.5;
          ">${isNotFound
        ? 'The server did not respond. Check your internet connection and try again.'
        : 'Something went wrong while loading this page.'}
          </p>
          <button
            onclick="window.location.reload()"
            style="
              display:inline-flex;align-items:center;gap:8px;
              padding:10px 20px;
              background:var(--primary);
              color:var(--primary-text);
              border:none;
              border-radius:8px;
              font:600 0.875rem/1 inherit;
              cursor:pointer;
              transition:background 0.15s;
            "
            onmouseover="this.style.background='var(--primary-hover)'"
            onmouseout="this.style.background='var(--primary)'"
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <path d="M21 2v6h-6"/><path d="M3 12a9 9 0 0 1 15-6.7L21 8M3 22v-6h6"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/>
            </svg>
            Retry
          </button>
        </div>
      </div>
    `;
  }
}

// Listen for hash changes
window.addEventListener('hashchange', () => {
  if (!currentUser || !isAuthorizedUser) return;
  const route = (window.location.hash.replace('#/', '') || '').split('/')[0];
  if (!route || route === 'login') {
    const fallbackRoute = getDefaultRoute(currentRBAC);
    window.location.hash = `#/${fallbackRoute}`;
    return;
  }
  handleRoute();
});

// ----- Desktop POS Keyboard Shortcuts -----
let _shortcutsInitialized = false;

function _initDesktopKeyboardShortcuts() {
  if (_shortcutsInitialized) return;
  _shortcutsInitialized = true;

  window.addEventListener('keydown', (e) => {
    const isInputFocused = ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) ||
      Boolean(document.activeElement?.isContentEditable);

    // 1. ESCAPE: handled by lib/modal.js if modal is open; otherwise clear/blur search
    if (e.key === 'Escape') {
      if (!hasOpenModals()) {
        const active = document.activeElement;
        if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA')) {
          if (active.type === 'search' || active.id?.includes('search')) {
            if (active.value) {
              active.value = '';
              active.dispatchEvent(new Event('input', { bubbles: true }));
            }
          }
          active.blur();
        }
      }
      return;
    }

    // 2. PRIMARY ACTION: Ctrl+Enter or Cmd+Enter
    if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
      // If modal is open, trigger its primary action (Save / Add) and never submit background sale
      const activeModal = document.querySelector('.modal-overlay.modal-open, .modal-overlay--open');
      if (activeModal) {
        const primaryBtn = activeModal.querySelector('.modal-sheet button.btn-primary:not([disabled]), .bs-sheet button.btn-primary:not([disabled])');
        if (primaryBtn) {
          e.preventDefault();
          primaryBtn.click();
        }
        return;
      }

      // If on customer edit screen, trigger save
      const custSaveBtn = document.getElementById('cust-edit-save-btn');
      if (custSaveBtn && !custSaveBtn.disabled && custSaveBtn.offsetParent !== null) {
        e.preventDefault();
        custSaveBtn.click();
        return;
      }

      // If on billing screen and no modal open, trigger submit/pay
      const submitBtn = document.getElementById('submit-btn');
      if (submitBtn && !submitBtn.disabled && submitBtn.offsetParent !== null) {
        e.preventDefault();
        submitBtn.click();
        return;
      }
      return;
    }

    // 3. ADD ITEM / CUSTOMER: Alt+N or Alt+A
    if (e.altKey && (e.key.toLowerCase() === 'n' || e.key.toLowerCase() === 'a')) {
      const addCustBtn = document.getElementById('cust-add-btn');
      if (addCustBtn && addCustBtn.offsetParent !== null) {
        e.preventDefault();
        addCustBtn.click();
        return;
      }
      const addInvBtn = document.getElementById('inv-add-fab');
      if (addInvBtn && addInvBtn.offsetParent !== null) {
        e.preventDefault();
        addInvBtn.click();
        return;
      }
      const adhocBtn = document.querySelector('.adhoc-item-btn, #adhoc-item-btn');
      if (adhocBtn && adhocBtn.offsetParent !== null) {
        e.preventDefault();
        adhocBtn.click();
        return;
      }
    }

    // 3b. QUICK NAV CUSTOMERS: Alt+C
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c') {
      if (!hasOpenModals() && can(currentRBAC, 'customers.view')) {
        e.preventDefault();
        window.location.hash = '#/customers';
        return;
      }
    }

    // 4. FOCUS SEARCH: / or F2 (Only when NOT already typing inside an input)
    if ((e.key === '/' || e.key === 'F2') && !isInputFocused && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const searchInput = document.querySelector('#product-search, #inv-search, #rpt-search, #cust-search, #rpt-cust-phone');
      if (searchInput && searchInput.offsetParent !== null) {
        e.preventDefault();
        searchInput.focus();
        if (typeof searchInput.select === 'function') searchInput.select();
      }
      return;
    }

    // 5. QUICK SELECT PRODUCT: Alt+1 to Alt+5 on billing screen
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key >= '1' && e.key <= '5') {
      if (!hasOpenModals() && window.location.hash.includes('billing')) {
        const targetIdx = parseInt(e.key, 10) - 1;
        const targetCard = document.querySelector(`.product-card[data-index="${targetIdx}"]`);
        if (targetCard && targetCard.getAttribute('aria-disabled') !== 'true') {
          e.preventDefault();
          targetCard.click();
          return;
        }
      }
    }

    // 6. SHORTCUTS HELP: ? (Shift + /) when not in an input
    if (e.key === '?' && !isInputFocused && !e.ctrlKey && !e.metaKey && !e.altKey) {
      import('./lib/toast.js').then(({ toast }) => {
        toast.info('⌨️ Hotkeys: [/] Search · [Enter] Auto-add · [↓/↑] Select · [Alt+1..5] Pick · [Ctrl+Enter] Pay · [Esc] Close', 4500);
      }).catch(() => { });
    }
  });
}

// ----- Navigation Helper -----
export function navigateTo(route) {
  window.location.hash = `#/${route}`;
}

// ----- Service Worker Registration -----
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').then(() => {
      console.log('[Vikretha] Service worker registered');
    }).catch(err => {
      console.warn('[Vikretha] Service worker registration failed:', err);
    });
  });
}
