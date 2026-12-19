import { describe, expect, it } from 'vitest';
import {
  PERMISSION_KEYS,
  can,
  canAccessRoute,
  getDefaultRoute,
  normalizeEmail,
  resolvePermissions,
  resolveRole,
} from '@/lib/rbac';

const sampleCfg = {
  authorized_emails: ['owner@shop.com', 'cashier@shop.com', 'legacy@shop.com', 'admin@shop.com'],
  staff_roles: {
    'Owner@Shop.com': 'owner',
    'cashier@shop.com': 'cashier',
    'legacy@shop.com': 'member',
    'admin@shop.com': 'admin',
  },
  role_permissions: {
    cashier: {
      'inventory.view': true,
    },
  },
  user_permissions: {
    'cashier@shop.com': {
      'customers.view': true,
      'inventory.view': false,
    },
  },
};

describe('Task 2: RBAC resolution & route guards', () => {
  it('normalizes email case and whitespace', () => {
    expect(normalizeEmail('  Owner@Shop.COM ')).toBe('owner@shop.com');
  });

  it('maps legacy member role to cashier and rejects unauthorized emails', () => {
    expect(resolveRole(sampleCfg, 'legacy@shop.com')).toBe('cashier');
    expect(resolveRole(sampleCfg, 'stranger@shop.com')).toBeNull();
  });

  it('applies owner > user_permissions > role_permissions > ROLE_DEFAULTS precedence', () => {
    const ownerCtx = resolvePermissions(sampleCfg, 'owner@shop.com');
    for (const k of PERMISSION_KEYS) {
      expect(can(ownerCtx, k)).toBe(true);
    }

    const cashierCtx = resolvePermissions(sampleCfg, 'cashier@shop.com');
    expect(can(cashierCtx, 'billing.create')).toBe(true);
    expect(can(cashierCtx, 'customers.view')).toBe(true);
    expect(can(cashierCtx, 'inventory.view')).toBe(false);
    expect(can(cashierCtx, 'cost_price.view')).toBe(false);

    const adminCtx = resolvePermissions(sampleCfg, 'admin@shop.com');
    expect(can(adminCtx, 'cost_price.view')).toBe(false);
    expect(can(adminCtx, 'exports.include_pii')).toBe(false);
  });

  it('enforces route access and default route selection', () => {
    const cashierCtx = resolvePermissions(sampleCfg, 'cashier@shop.com');
    expect(getDefaultRoute(cashierCtx)).toBe('billing');
    expect(canAccessRoute(cashierCtx, 'billing')).toBe(true);
    expect(canAccessRoute(cashierCtx, 'customers')).toBe(true);
    expect(canAccessRoute(cashierCtx, 'settings')).toBe(false);
    expect(canAccessRoute(cashierCtx, 'inventory', 'batches')).toBe(false);
  });
});
