import { doc, getDoc } from 'firebase/firestore';
import { getShopConfigSync } from './config';
import { getFirebaseAuth, getFirebaseDb } from './firebase';

export const ASSIGNABLE_ROLES = ['cashier', 'inventory_manager', 'admin', 'accountant'] as const;
export const ALL_ROLES = ['owner', ...ASSIGNABLE_ROLES] as const;

export type AssignableRole = (typeof ASSIGNABLE_ROLES)[number];
export type RoleKey = (typeof ALL_ROLES)[number];

export type PermissionKey =
  | 'dashboard.view'
  | 'reports.view'
  | 'exports.run'
  | 'cost_price.view'
  | 'exports.include_pii'
  | 'customers.view'
  | 'billing.create'
  | 'sales.amend'
  | 'inventory.view'
  | 'inventory.edit'
  | 'inventory.delete'
  | 'batches.manage'
  | 'settings.view';

export interface RoleMetaItem {
  label: string;
  shortLabel: string;
  desc: string;
}

export const ROLE_META: Record<RoleKey, RoleMetaItem> = {
  owner: {
    label: 'Owner',
    shortLabel: 'Owner',
    desc: 'Full control over shop, staff, roles, billing, inventory, and profit data.',
  },
  admin: {
    label: 'Admin / Manager',
    shortLabel: 'Admin',
    desc: 'All-in-one operations (Billing, Inventory, Batches, Reports) for small shops & managers.',
  },
  inventory_manager: {
    label: 'Inventory Manager',
    shortLabel: 'Inventory Mgr',
    desc: 'Dedicated stock, item catalog, and purchase batch management.',
  },
  cashier: {
    label: 'Cashier',
    shortLabel: 'Cashier',
    desc: 'Front-desk POS billing and receipt generation.',
  },
  accountant: {
    label: 'Accountant',
    shortLabel: 'Accountant',
    desc: 'Read-only access to dashboard, sales reports, and Excel exports.',
  },
};

export interface PermissionDefinition {
  key: PermissionKey;
  label: string;
  desc: string;
  category: 'Dashboard & Reports' | 'Sensitive Data' | 'Billing & Sales' | 'Inventory & Batches' | 'Administration';
  sensitive: boolean;
}

export const PERMISSIONS: PermissionDefinition[] = [
  {
    key: 'dashboard.view',
    label: 'View Dashboard & Revenue',
    desc: 'Access daily/weekly/monthly revenue KPIs and trend charts.',
    category: 'Dashboard & Reports',
    sensitive: true,
  },
  {
    key: 'reports.view',
    label: 'View Sales Reports',
    desc: 'Browse store-wide sales history, payment breakdowns, and receipts.',
    category: 'Dashboard & Reports',
    sensitive: true,
  },
  {
    key: 'exports.run',
    label: 'Export Data to Excel',
    desc: 'Download Excel/CSV reports for sales and inventory.',
    category: 'Dashboard & Reports',
    sensitive: true,
  },
  {
    key: 'cost_price.view',
    label: 'View Purchase Price, Cost & Profit',
    desc: 'Show purchase costs, margins %, batch costs, COGS, and profit across Dashboard, Inventory, Reports, and Exports.',
    category: 'Sensitive Data',
    sensitive: true,
  },
  {
    key: 'exports.include_pii',
    label: 'Include Customer Phone in Exports',
    desc: 'Include customer phone numbers when exporting sales to Excel.',
    category: 'Sensitive Data',
    sensitive: true,
  },
  {
    key: 'customers.view',
    label: 'View Customer Directory & History',
    desc: 'Browse customer phonebook, purchase history, and billing phone autocomplete.',
    category: 'Sensitive Data',
    sensitive: true,
  },
  {
    key: 'billing.create',
    label: 'Create Sales (POS)',
    desc: 'Use the billing screen, apply checkout, and generate receipts.',
    category: 'Billing & Sales',
    sensitive: false,
  },
  {
    key: 'sales.amend',
    label: 'Edit Past Bills (Audit)',
    desc: 'Amend submitted sales with audit trail logging.',
    category: 'Billing & Sales',
    sensitive: true,
  },
  {
    key: 'inventory.view',
    label: 'View Inventory Screen',
    desc: 'Open the Inventory tab to inspect items, variants, and stock counts.',
    category: 'Inventory & Batches',
    sensitive: false,
  },
  {
    key: 'inventory.edit',
    label: 'Add & Edit Items / Stock',
    desc: 'Create new inventory items, update selling prices, and adjust stock.',
    category: 'Inventory & Batches',
    sensitive: false,
  },
  {
    key: 'inventory.delete',
    label: 'Delete Inventory Items',
    desc: 'Permanently delete items from the inventory catalog.',
    category: 'Inventory & Batches',
    sensitive: true,
  },
  {
    key: 'batches.manage',
    label: 'Manage Purchase Batches',
    desc: 'Create purchase batches, tag items to batches, and view the Batches tab.',
    category: 'Inventory & Batches',
    sensitive: false,
  },
  {
    key: 'settings.view',
    label: 'View Settings & Staff Roster',
    desc: 'Access the Settings screen (read-only overview for non-owners).',
    category: 'Administration',
    sensitive: false,
  },
];

export const PERMISSION_KEYS: PermissionKey[] = PERMISSIONS.map((p) => p.key);

export type PermissionMap = Record<PermissionKey, boolean>;

export const ROLE_DEFAULTS: Record<RoleKey, PermissionMap> = {
  owner: Object.fromEntries(PERMISSION_KEYS.map((k) => [k, true])) as PermissionMap,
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
    'settings.view': true,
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
    'settings.view': false,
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
    'settings.view': false,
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
    'settings.view': false,
  },
};

export interface ShopRBACConfig {
  authorized_emails?: string[];
  staff_roles?: Record<string, string>;
  role_permissions?: Record<string, Partial<Record<PermissionKey, boolean>>>;
  user_permissions?: Record<string, Partial<Record<PermissionKey, boolean>>>;
  [key: string]: unknown;
}

export interface RBACContext {
  email: string;
  role: RoleKey | null;
  permissions: PermissionMap;
  userOverrides: Partial<Record<PermissionKey, boolean>>;
  roleOverrides: Partial<Record<PermissionKey, boolean>>;
}

export function normalizeEmail(email: string | null | undefined): string {
  return String(email || '').trim().toLowerCase();
}

function lookupEmailEntry<T>(mapObj: Record<string, T> | undefined, email: string): T | undefined {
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

export function resolveRole(cfg: ShopRBACConfig | null | undefined, email: string): RoleKey | null {
  const norm = normalizeEmail(email);
  if (!norm || !cfg) return null;

  const authEmails = Array.isArray(cfg.authorized_emails)
    ? cfg.authorized_emails.map((e) => normalizeEmail(e))
    : [];
  if (!authEmails.includes(norm)) return null;

  const rawRole = lookupEmailEntry(cfg.staff_roles, email);
  if (!rawRole) return 'cashier';
  const r = String(rawRole).trim().toLowerCase();
  if (r === 'member') return 'cashier';
  return (ALL_ROLES as readonly string[]).includes(r) ? (r as RoleKey) : 'cashier';
}

export function resolvePermissions(cfg: ShopRBACConfig | null | undefined, email: string): RBACContext {
  const role = resolveRole(cfg, email);
  if (!role) {
    return {
      email: normalizeEmail(email),
      role: null,
      permissions: Object.fromEntries(PERMISSION_KEYS.map((k) => [k, false])) as PermissionMap,
      userOverrides: {},
      roleOverrides: {},
    };
  }

  if (role === 'owner') {
    return {
      email: normalizeEmail(email),
      role: 'owner',
      permissions: Object.fromEntries(PERMISSION_KEYS.map((k) => [k, true])) as PermissionMap,
      userOverrides: {},
      roleOverrides: {},
    };
  }

  const roleDefaults = ROLE_DEFAULTS[role] || ROLE_DEFAULTS.cashier;
  const roleOverrides =
    cfg?.role_permissions && typeof cfg.role_permissions[role] === 'object'
      ? cfg.role_permissions[role]
      : {};
  const userOverrides = lookupEmailEntry(cfg?.user_permissions, email) || {};

  const permissions = {} as PermissionMap;
  for (const key of PERMISSION_KEYS) {
    if (typeof userOverrides[key] === 'boolean') {
      permissions[key] = Boolean(userOverrides[key]);
    } else if (typeof roleOverrides[key] === 'boolean') {
      permissions[key] = Boolean(roleOverrides[key]);
    } else {
      permissions[key] = Boolean(roleDefaults[key]);
    }
  }

  return {
    email: normalizeEmail(email),
    role,
    permissions,
    userOverrides,
    roleOverrides,
  };
}

export function can(rbacCtx: RBACContext | null | undefined, permKey: PermissionKey): boolean {
  if (!rbacCtx || !rbacCtx.role) return false;
  if (rbacCtx.role === 'owner') return true;
  return Boolean(rbacCtx.permissions?.[permKey]);
}

export function getDefaultRoute(rbacCtx: RBACContext | null | undefined): string {
  if (can(rbacCtx, 'dashboard.view')) return 'dashboard';
  if (can(rbacCtx, 'billing.create')) return 'billing';
  if (can(rbacCtx, 'inventory.view')) return 'inventory';
  if (can(rbacCtx, 'reports.view')) return 'reports';
  if (can(rbacCtx, 'customers.view')) return 'customers';
  if (can(rbacCtx, 'batches.manage')) return 'reports/batches';
  if (rbacCtx?.role === 'owner' || can(rbacCtx, 'settings.view')) return 'settings';
  return 'no-access';
}

export function canAccessRoute(
  rbacCtx: RBACContext | null | undefined,
  route: string,
  routeParam: string | null = null,
): boolean {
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
      return can(rbacCtx, 'settings.view');
    case 'adminSettings':
      return false;
    default:
      return false;
  }
}

let _cachedCfg: ShopRBACConfig | null = null;
let _cachedCtx: RBACContext | null = null;

export function setCurrentRBACConfig(cfg: ShopRBACConfig | null, email: string | null = null): RBACContext {
  _cachedCfg = cfg || {};
  const targetEmail = email || getFirebaseAuth().currentUser?.email || '';
  _cachedCtx = resolvePermissions(_cachedCfg, targetEmail);
  return _cachedCtx;
}

export function clearRBACCache(): void {
  _cachedCfg = null;
  _cachedCtx = null;
}

export async function getCurrentRBAC(forceRefresh = false): Promise<RBACContext> {
  const email = normalizeEmail(getFirebaseAuth().currentUser?.email);
  if (!email) {
    return resolvePermissions(null, '');
  }
  if (!forceRefresh && _cachedCtx && _cachedCtx.email === email) {
    return _cachedCtx;
  }
  try {
    const db = getFirebaseDb();
    const shopId = getShopConfigSync().SHOP_ID;
    const snap = await getDoc(doc(db, 'shops', shopId, 'config', 'main'));
    const cfg = snap.exists() ? (snap.data() as ShopRBACConfig) : {};
    return setCurrentRBACConfig(cfg, email);
  } catch (err) {
    console.warn('[RBAC] Could not load config/main:', err);
    return _cachedCtx || resolvePermissions(null, email);
  }
}
