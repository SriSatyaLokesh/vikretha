import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseAuth } from '@/lib/firebase';
import {
  ROLE_META,
  normalizeEmail,
  setCurrentRBACConfig,
  type AssignableRole,
  type PermissionKey,
} from '@/lib/rbac';
import { useShopConfig, type ShopDocConfig } from '@/lib/shop-context';
import { AdminSettingsWorkspace } from '@/components/settings/AdminSettingsWorkspace';
import type { AccessRequestRecord, StaffProfileRecord } from '@/components/settings/StaffAndRbacSection';
import {
  addAuthorizedStaff,
  clearUserPermissionOverrides,
  dismissAccessRequest,
  fetchSettingsBundle,
  removeAuthorizedStaff,
  resetRolePermissionsToDefaults,
  saveRolePermissionMap,
  saveUserPermissionOverrides,
  updateAuthorizedStaffRole,
} from '@/components/settings/settings-firestore';

export function AdminSettingsPage() {
  const cfg = getShopConfigSync();
  const { setShopDoc } = useShopConfig();
  const currentUserEmail = normalizeEmail(getFirebaseAuth().currentUser?.email);

  const [configDoc, setConfigDoc] = useState<ShopDocConfig>({});
  const [authorizedEmails, setAuthorizedEmails] = useState<string[]>([]);
  const [staffRoles, setStaffRoles] = useState<Record<string, string>>({});
  const [rolePermissions, setRolePermissions] = useState<Record<string, Partial<Record<PermissionKey, boolean>>>>({});
  const [userPermissions, setUserPermissions] = useState<Record<string, Partial<Record<PermissionKey, boolean>>>>({});
  const [staffProfiles, setStaffProfiles] = useState<Record<string, StaffProfileRecord>>({});
  const [pendingRequests, setPendingRequests] = useState<AccessRequestRecord[]>([]);

  const applyDocState = useCallback(
    (data: ShopDocConfig) => {
      setConfigDoc(data);
      setAuthorizedEmails(Array.isArray(data.authorized_emails) ? data.authorized_emails : []);
      setStaffRoles(data.staff_roles || {});
      setRolePermissions(data.role_permissions || {});
      setUserPermissions(data.user_permissions || {});
      setShopDoc(data);
      setCurrentRBACConfig(data, currentUserEmail || null);
    },
    [currentUserEmail, setShopDoc],
  );

  const loadAll = useCallback(async () => {
    const bundle = await fetchSettingsBundle(cfg.SHOP_ID, true);
    if (bundle.configDoc) {
      applyDocState(bundle.configDoc);
    }
    setStaffProfiles(bundle.staffProfiles);
    setPendingRequests(bundle.pendingRequests);
  }, [applyDocState, cfg.SHOP_ID]);

  useEffect(() => {
    void loadAll().catch(() => {
      toast.error('Failed to load staff & permission settings');
    });
  }, [loadAll]);

  const accessMode = configDoc.accessMode === 'request_access' ? 'request_access' : 'invite_only';

  return (
    <AdminSettingsWorkspace
      authorizedEmails={authorizedEmails}
      staffRoles={staffRoles}
      rolePermissions={rolePermissions}
      userPermissions={userPermissions}
      staffProfiles={staffProfiles}
      pendingRequests={pendingRequests}
      accessMode={accessMode}
      currentUserEmail={currentUserEmail}
      onAddStaff={async (email, role) => {
        try {
          const norm = await addAuthorizedStaff(cfg.SHOP_ID, email, role);
          await loadAll();
          toast.success(`Added ${norm} as ${ROLE_META[role]?.shortLabel || role}`);
        } catch {
          toast.error('Failed to add staff member');
        }
      }}
      onRemoveStaff={async (email) => {
        try {
          await removeAuthorizedStaff(cfg.SHOP_ID, email);
          await loadAll();
          toast.success(`Removed ${email}`);
        } catch {
          toast.error('Failed to remove staff member');
        }
      }}
      onChangeRole={async (email, role) => {
        try {
          await updateAuthorizedStaffRole(cfg.SHOP_ID, email, role);
          await loadAll();
          toast.success(`Updated ${email} to ${ROLE_META[role]?.label || role}`);
        } catch {
          toast.error('Failed to update role');
        }
      }}
      onToggleRolePermission={async (role: AssignableRole, key: PermissionKey, value: boolean) => {
        const nextRoleMap = { ...(rolePermissions[role] || {}), [key]: value };
        try {
          await saveRolePermissionMap(cfg.SHOP_ID, role, nextRoleMap);
          applyDocState({ ...configDoc, role_permissions: { ...rolePermissions, [role]: nextRoleMap } });
          toast.success('Permission updated');
        } catch {
          toast.error('Failed to update permission');
        }
      }}
      onResetRoleDefaults={async (role: AssignableRole) => {
        try {
          await resetRolePermissionsToDefaults(cfg.SHOP_ID, role);
          const nextRolePerms = { ...rolePermissions };
          delete nextRolePerms[role];
          applyDocState({ ...configDoc, role_permissions: nextRolePerms });
          toast.success(`Reset ${ROLE_META[role]?.label || role} to defaults`);
        } catch {
          toast.error('Failed to reset defaults');
        }
      }}
      onSaveUserOverrides={async (email, overrides) => {
        try {
          const norm = await saveUserPermissionOverrides(cfg.SHOP_ID, email, overrides);
          await loadAll();
          toast.success(`Saved custom permissions for ${norm}`);
        } catch {
          toast.error('Failed to save user overrides');
        }
      }}
      onClearUserOverrides={async (email) => {
        try {
          const norm = await clearUserPermissionOverrides(cfg.SHOP_ID, email);
          await loadAll();
          toast.success(`Cleared custom overrides for ${norm}`);
        } catch {
          toast.error('Failed to clear overrides');
        }
      }}
      onApproveRequest={async (email, role) => {
        try {
          const norm = await addAuthorizedStaff(cfg.SHOP_ID, email, role);
          await loadAll();
          toast.success(`Approved ${norm} as ${ROLE_META[role]?.shortLabel || role}`);
        } catch {
          toast.error('Failed to approve access request');
        }
      }}
      onDismissRequest={async (email) => {
        try {
          const norm = await dismissAccessRequest(cfg.SHOP_ID, email);
          await loadAll();
          toast.success(`Dismissed request from ${norm}`);
        } catch {
          toast.error('Failed to dismiss access request');
        }
      }}
    />
  );
}
