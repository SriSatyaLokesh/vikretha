import { useEffect, useState } from 'react';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseDb } from '@/lib/firebase';
import type { AssignableRole, PermissionKey, ShopRBACConfig } from '@/lib/rbac';
import { AdminSettingsWorkspace } from '@/components/settings/AdminSettingsWorkspace';

export function AdminSettingsPage() {
  const cfg = getShopConfigSync();
  const [authorizedEmails, setAuthorizedEmails] = useState<string[]>([]);
  const [staffRoles, setStaffRoles] = useState<Record<string, string>>({});
  const [rolePermissions, setRolePermissions] = useState<Record<string, Partial<Record<PermissionKey, boolean>>>>({});

  useEffect(() => {
    const db = getFirebaseDb();
    getDoc(doc(db, 'shops', cfg.SHOP_ID, 'config', 'main'))
      .then((snap) => {
        if (!snap.exists()) return;
        const data = snap.data() as ShopRBACConfig;
        setAuthorizedEmails(Array.isArray(data.authorized_emails) ? data.authorized_emails : []);
        setStaffRoles(data.staff_roles || {});
        setRolePermissions(data.role_permissions || {});
      })
      .catch(() => {
        toast.error('Failed to load staff & permission settings');
      });
  }, [cfg.SHOP_ID]);

  async function savePatch(patch: Partial<ShopRBACConfig>) {
    const db = getFirebaseDb();
    await setDoc(doc(db, 'shops', cfg.SHOP_ID, 'config', 'main'), patch, { merge: true });
  }

  return (
    <AdminSettingsWorkspace
      authorizedEmails={authorizedEmails}
      staffRoles={staffRoles}
      rolePermissions={rolePermissions}
      onAddStaff={async (email, role) => {
        const nextEmails = Array.from(new Set([...authorizedEmails, email]));
        const nextRoles = { ...staffRoles, [email]: role };
        try {
          await savePatch({ authorized_emails: nextEmails, staff_roles: nextRoles });
          setAuthorizedEmails(nextEmails);
          setStaffRoles(nextRoles);
          toast.success(`Added ${email}`);
        } catch {
          toast.error('Failed to add staff member');
        }
      }}
      onRemoveStaff={async (email) => {
        const nextEmails = authorizedEmails.filter((e) => e !== email);
        const nextRoles = { ...staffRoles };
        delete nextRoles[email];
        try {
          await savePatch({ authorized_emails: nextEmails, staff_roles: nextRoles });
          setAuthorizedEmails(nextEmails);
          setStaffRoles(nextRoles);
          toast.success(`Removed ${email}`);
        } catch {
          toast.error('Failed to remove staff member');
        }
      }}
      onChangeRole={async (email, role) => {
        const nextRoles = { ...staffRoles, [email]: role };
        try {
          await savePatch({ staff_roles: nextRoles });
          setStaffRoles(nextRoles);
          toast.success(`Updated role for ${email}`);
        } catch {
          toast.error('Failed to update role');
        }
      }}
      onToggleRolePermission={async (role: AssignableRole, key: PermissionKey, value: boolean) => {
        const nextRolePerms = {
          ...rolePermissions,
          [role]: { ...(rolePermissions[role] || {}), [key]: value },
        };
        try {
          await savePatch({ role_permissions: nextRolePerms });
          setRolePermissions(nextRolePerms);
          toast.success('Permission updated');
        } catch {
          toast.error('Failed to update permission');
        }
      }}
    />
  );
}
