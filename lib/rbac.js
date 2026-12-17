/**
 * lib/rbac.js — Role-Based Access Control (RBAC) & Sensitive Data Gating
 *
 * Implements Role Presets + Per-User Permission Overrides for both small shops
 * (one all-rounder Admin/Manager) and commercial shops (specialized roles).
 *
 * Resolution precedence for a permission `perm`:
 *   1. role === 'owner'                           -> always true
 *   2. cfg.user_permissions[email][perm]          -> explicit boolean override
 *   3. cfg.role_permissions[role][perm]           -> shop-wide role customization
 *   4. ROLE_DEFAULTS[role][perm]                  -> built-in universal preset
 */

import { auth, db } from './firebase-init.js';
import { doc, getDoc } from 'https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js';
import { SHOP_ID } from '../shop.config.js';

export const ASSIGNABLE_ROLES = ['cashier', 'inventory_manager', 'admin', 'accountant'];
export const ALL_ROLES = ['owner', ...ASSIGNABLE_ROLES];

export const ROLE_META = {
  owner: {
    label: 'Owner',
    shortLabel: 'Owner',
    desc: 'Full control over shop, staff, roles, billing, inventory, and profit data.'
  },
  admin: {
    label: 'Admin / Manager',
    shortLabel: 'Admin',
    desc: 'All-in-one operations (Billing, Inventory, Batches, Reports) for small shops & managers.'
  },
  inventory_manager: {
    label: 'Inventory Manager',
    shortLabel: 'Inventory Mgr',
    desc: 'Dedicated stock, item catalog, and purchase batch management.'
  },
  cashier: {
    label: 'Cashier',
    shortLabel: 'Cashier',
    desc: 'Front-desk POS billing and receipt generation.'
  },
  accountant: {
    label: 'Accountant',
    shortLabel: 'Accountant',
    desc: 'Read-only access to dashboard, sales reports, and Excel exports.'
  }
};

export const PERMISSIONS = [
  // Dashboard
  {
    key: 'dashboard.view',
    label: 'View Dashboard & Revenue',
    desc: 'Access daily/weekly/monthly revenue KPIs and trend charts.',
    category: 'Dashboard & Reports',
    sensitive: true
  },
  {
    key: 'reports.view',
    label: 'View Sales Reports',
    desc: 'Browse store-wide sales history, payment breakdowns, and receipts.',
    category: 'Dashboard & Reports',
    sensitive: true
  },
  {
    key: 'exports.run',
    label: 'Export Data to Excel',
    desc: 'Download Excel/CSV reports for sales and inventory.',
    category: 'Dashboard & Reports',
    sensitive: true
  },

  // Sensitive Financial & Customer Data (Disabled by default for non-owners)
  {
    key: 'cost_price.view',
    label: 'View Purchase Price, Cost & Profit',
    desc: 'Show purchase costs, margins %, batch costs, COGS, and profit across Dashboard, Inventory, Reports, and Exports.',
    category: 'Sensitive Data',
    sensitive: true
  },
  {
    key: 'exports.include_pii',
    label: 'Include Customer Phone in Exports',
    desc: 'Include customer phone numbers when exporting sales to Excel.',
    category: 'Sensitive Data',
    sensitive: true
  },
  {
    key: 'customers.view',
    label: 'View Customer Directory & History',
    desc: 'Browse customer phonebook, purchase history, and billing phone autocomplete.',
    category: 'Sensitive Data',
    sensitive: true
  },

  // Billing / POS
  {
    key: 'billing.create',
    label: 'Create Sales (POS)',
    desc: 'Use the billing screen, apply checkout, and generate receipts.',
    category: 'Billing & Sales',
    sensitive: false
  },
  {
    key: 'sales.amend',
    label: 'Edit Past Bills (Audit)',
    desc: 'Amend submitted sales with audit trail logging.',
    category: 'Billing & Sales',
    sensitive: true
  },

  // Inventory & Batches
  {
    key: 'inventory.view',
    label: 'View Inventory Screen',
    desc: 'Open the Inventory tab to inspect items, variants, and stock counts.',
    category: 'Inventory & Batches',
    sensitive: false
  },
  {
    key: 'inventory.edit',
    label: 'Add & Edit Items / Stock',
    desc: 'Create new inventory items, update selling prices, and adjust stock.',
    category: 'Inventory & Batches',
    sensitive: false
  },
  {
    key: 'inventory.delete',
    label: 'Delete Inventory Items',
    desc: 'Permanently delete items from the inventory catalog.',
    category: 'Inventory & Batches',
    sensitive: true
  },
  {
    key: 'batches.manage',
    label: 'Manage Purchase Batches',
    desc: 'Create purchase batches, tag items to batches, and view the Batches tab.',
    category: 'Inventory & Batches',
    sensitive: false
  },

  // Settings
  {
    key: 'settings.view',
    label: 'View Settings & Staff Roster',
    desc: 'Access the Settings screen (read-only overview for non-owners).',
    category: 'Administration',
    sensitive: false
  }
];

export const PERMISSION_KEYS = PERMISSIONS.map(p => p.key);

/**
 * Default permission matrix for each role.
 * Sensitive data (`cost_price.view`, `exports.include_pii`, `sales.amend`)
 * is disabled by default for all non-owner roles.
 */
export const ROLE_DEFAULTS = {
  owner: Object.fromEntries(PERMISSION_KEYS.map(k => [k, true])),
  admin: {
    'dashboard.view': true,
    'reports.view': true,
    'exports.run': true,
    'cost_price.view': false,
    'exports.include_pii': false,
    'customers.view': true,
    'billing.create': true,
    'sales.amend': false,
    'inventory.view': true,
    'inventory.edit': true,
    'inventory.delete': true,
    'batches.manage': true,
    'settings.view': true
  },
  inventory_manager: {
    'dashboard.view': false,
    'reports.view': false,
    'exports.run': false,
    'cost_price.view': false,
    'exports.include_pii': false,
    'customers.view': false,
    'billing.create': false,
    'sales.amend': false,
    'inventory.view': true,
    'inventory.edit': true,
    'inventory.delete': false,
    'batches.manage': true,
    'settings.view': false
  },
  cashier: {
    'dashboard.view': false,
    'reports.view': false,
    'exports.run': false,
    'cost_price.view': false,
    'exports.include_pii': false,
    'customers.view': false,
    'billing.create': true,
    'sales.amend': false,
    'inventory.view': false,
    'inventory.edit': false,
    'inventory.delete': false,
    'batches.manage': false,
    'settings.view': false
  },
  accountant: {
    'dashboard.view': true,
    'reports.view': true,
    'exports.run': true,
    'cost_price.view': false,
    'exports.include_pii': false,
    'customers.view': false,
    'billing.create': false,
    'sales.amend': false,
    'inventory.view': true,
    'inventory.edit': false,
    'inventory.delete': false,
    'batches.manage': false,
    'settings.view': false
  }
};

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

function _lookupEmailEntry(mapObj, email) {
  if (!mapObj || typeof mapObj !== 'object') return undefined;
  const raw = String(email || '').trim();
  const norm = normalizeEmail(raw);
  if (raw && Object.prototype.hasOwnProperty.call(mapObj, raw)) return mapObj[raw];
  if (norm && Object.prototype.hasOwnProperty.call(mapObj, norm)) return mapObj[norm];
  for (const [k, v] of Object.entries(mapObj)) {
    if (normalizeEmail(k) === norm) return v;
  }
  return undefined;
}

/**
 * Resolve the user's effective role key from config/main.
 * Maps legacy 'member' to 'cashier' and unknown roles to 'cashier' for authorized emails.
 */
export function resolveRole(cfg, email) {
  const norm = normalizeEmail(email);
  if (!norm || !cfg) return null;

  const authEmails = Array.isArray(cfg.authorized_emails)
    ? cfg.authorized_emails.map(normalizeEmail)
    : [];
  if (!authEmails.includes(norm)) return null;

  const rawRole = _lookupEmailEntry(cfg.staff_roles, email);
  if (!rawRole) return 'cashier';
  const r = String(rawRole).trim().toLowerCase();
  if (r === 'member') return 'cashier';
  return ALL_ROLES.includes(r) ? r : 'cashier';
}

/**
 * Resolve effective permissions for a given email & shop config.
 */
export function resolvePermissions(cfg, email) {
  const role = resolveRole(cfg, email);
  if (!role) {
    return {
      email: normalizeEmail(email),
      role: null,
      permissions: Object.fromEntries(PERMISSION_KEYS.map(k => [k, false])),
      userOverrides: {},
      roleOverrides: {}
    };
  }

  if (role === 'owner') {
    return {
      email: normalizeEmail(email),
      role: 'owner',
      permissions: Object.fromEntries(PERMISSION_KEYS.map(k => [k, true])),
      userOverrides: {},
      roleOverrides: {}
    };
  }

  const roleDefaults = ROLE_DEFAULTS[role] || ROLE_DEFAULTS.cashier;
  const roleOverrides = (cfg?.role_permissions && typeof cfg.role_permissions[role] === 'object')
    ? cfg.role_permissions[role]
    : {};
  const userOverrides = _lookupEmailEntry(cfg?.user_permissions, email) || {};

  const permissions = {};
  for (const key of PERMISSION_KEYS) {
    if (typeof userOverrides[key] === 'boolean') {
      permissions[key] = userOverrides[key];
    } else if (typeof roleOverrides[key] === 'boolean') {
      permissions[key] = roleOverrides[key];
    } else {
      permissions[key] = Boolean(roleDefaults[key]);
    }
  }

  return {
    email: normalizeEmail(email),
    role,
    permissions,
    userOverrides,
    roleOverrides
  };
}

export function can(rbacCtx, permKey) {
  if (!rbacCtx || !rbacCtx.role) return false;
  if (rbacCtx.role === 'owner') return true;
  return Boolean(rbacCtx.permissions?.[permKey]);
}

export function getDefaultRoute(rbacCtx) {
  if (can(rbacCtx, 'dashboard.view')) return 'dashboard';
  if (can(rbacCtx, 'billing.create')) return 'billing';
  if (can(rbacCtx, 'inventory.view')) return 'inventory';
  if (can(rbacCtx, 'reports.view')) return 'reports';
  if (can(rbacCtx, 'customers.view')) return 'customers';
  if (can(rbacCtx, 'batches.manage')) return 'reports/batches';
  if (rbacCtx.role === 'owner' || can(rbacCtx, 'settings.view')) return 'settings';
  return 'billing';
}

export function canAccessRoute(rbacCtx, route, routeParam = null) {
  if (!rbacCtx || !rbacCtx.role) return false;
  if (rbacCtx.role === 'owner') return true;

  switch (route) {
    case 'dashboard':
      return can(rbacCtx, 'dashboard.view');
    case 'billing':
      return can(rbacCtx, 'billing.create');
    case 'receipt':
      return can(rbacCtx, 'billing.create') || can(rbacCtx, 'reports.view') || can(rbacCtx, 'customers.view');
    case 'inventory':
      if (routeParam === 'batches') {
        return can(rbacCtx, 'inventory.view') && can(rbacCtx, 'batches.manage');
      }
      return can(rbacCtx, 'inventory.view');
    case 'customers':
      return can(rbacCtx, 'customers.view');
    case 'reports':
      if (routeParam === 'batches') {
        return can(rbacCtx, 'batches.manage');
      }
      if (routeParam && routeParam.startsWith('customers')) {
        return can(rbacCtx, 'customers.view');
      }
      return can(rbacCtx, 'reports.view') || can(rbacCtx, 'customers.view') || can(rbacCtx, 'batches.manage');
    case 'settings':
    case 'adminSettings':
      return can(rbacCtx, 'settings.view');
    default:
      return false;
  }
}

// ── Session Cache ─────────────────────────────────────────────────────────────
let _cachedCfg = null;
let _cachedCtx = null;

export function setCurrentRBACConfig(cfg, email = null) {
  _cachedCfg = cfg || {};
  const targetEmail = email || auth.currentUser?.email || '';
  _cachedCtx = resolvePermissions(_cachedCfg, targetEmail);
  return _cachedCtx;
}

export function clearRBACCache() {
  _cachedCfg = null;
  _cachedCtx = null;
}

export async function getCurrentRBAC(forceRefresh = false) {
  const email = normalizeEmail(auth.currentUser?.email);
  if (!email) {
    return resolvePermissions(null, '');
  }
  if (!forceRefresh && _cachedCtx && _cachedCtx.email === email) {
    return _cachedCtx;
  }
  try {
    const snap = await getDoc(doc(db, 'shops', SHOP_ID, 'config', 'main'));
    const cfg = snap.exists() ? snap.data() : {};
    return setCurrentRBACConfig(cfg, email);
  } catch (err) {
    console.warn('[RBAC] Could not load config/main:', err);
    return _cachedCtx || resolvePermissions(null, email);
  }
}
