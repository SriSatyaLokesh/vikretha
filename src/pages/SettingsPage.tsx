import { useCallback, useEffect, useState } from 'react';
import { doc, setDoc } from 'firebase/firestore';
import { Navigate, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync, type ThemeId } from '@/lib/config';
import { getFirebaseDb } from '@/lib/firebase';
import {
  ROLE_META,
  can,
  getDefaultRoute,
  setCurrentRBACConfig,
  type AssignableRole,
  type PermissionKey,
  type RBACContext,
} from '@/lib/rbac';
import { useShopConfig, type ShopDocConfig } from '@/lib/shop-context';
import {
  SettingsWorkspace,
  type OwnerSettingsTab,
  type ViewerSettingsTab,
} from '@/components/settings/SettingsWorkspace';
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

const OWNER_TABS: readonly OwnerSettingsTab[] = ['shop', 'branding', 'staff', 'roles'];
const VIEWER_TABS: readonly ViewerSettingsTab[] = ['permissions', 'roster'];

export function SettingsPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const { tab } = useParams<{ tab?: string }>();
  const cfg = getShopConfigSync();
  const { shopName, shopDoc, setShopDoc, updateShopDocLocal } = useShopConfig();

  const isOwner = rbac.role === 'owner';
  const canViewSettings = isOwner || can(rbac, 'settings.view');
  const roleLabel = rbac.role ? ROLE_META[rbac.role].label : 'Staff';

  const [configDoc, setConfigDoc] = useState<ShopDocConfig>(shopDoc);
  const [staffProfiles, setStaffProfiles] = useState<Record<string, StaffProfileRecord>>({});
  const [pendingRequests, setPendingRequests] = useState<AccessRequestRecord[]>([]);

  const applyDocState = useCallback(
    (data: ShopDocConfig) => {
      setConfigDoc(data);
      setShopDoc(data);
      setCurrentRBACConfig(data, rbac.email || null);
    },
    [rbac.email, setShopDoc],
  );

  const loadSettingsData = useCallback(async () => {
    if (!canViewSettings) return;
    const bundle = await fetchSettingsBundle(cfg.SHOP_ID, isOwner);
    if (bundle.configDoc) {
      applyDocState(bundle.configDoc);
    }
    setStaffProfiles(bundle.staffProfiles);
    if (isOwner) {
      setPendingRequests(bundle.pendingRequests);
    }
  }, [applyDocState, canViewSettings, cfg.SHOP_ID, isOwner]);

  useEffect(() => {
    void loadSettingsData().catch(() => {
      toast.error('Could not load settings');
    });
  }, [loadSettingsData]);

  if (!canViewSettings) {
    return <Navigate to={`/${getDefaultRoute(rbac)}`} replace />;
  }

  const activeTab = isOwner
    ? tab && OWNER_TABS.includes(tab as OwnerSettingsTab)
      ? (tab as OwnerSettingsTab)
      : 'shop'
    : tab && VIEWER_TABS.includes(tab as ViewerSettingsTab)
      ? (tab as ViewerSettingsTab)
      : 'permissions';

  async function saveConfigPatch(patch: Partial<ShopDocConfig>, successMsg: string) {
    const db = getFirebaseDb();
    try {
      await setDoc(doc(db, 'shops', cfg.SHOP_ID, 'config', 'main'), patch, { merge: true });
      const nextDoc = { ...configDoc, ...patch };
      setConfigDoc(nextDoc);
      updateShopDocLocal(patch);
      setCurrentRBACConfig(nextDoc, rbac.email || null);
      toast.success(successMsg);
    } catch (err) {
      toast.error(`Could not save: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  async function handleSaveTheme(themeId: ThemeId) {
    if (!isOwner) return;
    try {
      await setDoc(doc(getFirebaseDb(), 'shops', cfg.SHOP_ID, 'config', 'main'), { theme: themeId }, { merge: true });
      const nextDoc = { ...configDoc, theme: themeId };
      setConfigDoc(nextDoc);
      updateShopDocLocal({ theme: themeId });
      toast.success('Shop theme updated');
    } catch {
      // Non-fatal: local override remains active
    }
  }

  async function runAction(action: () => Promise<void>, errorLabel: string) {
    try {
      await action();
    } catch (err) {
      toast.error(`${errorLabel}: ${err instanceof Error ? err.message : 'Unknown error'}`);
    }
  }

  return (
    <SettingsWorkspace
      shopName={shopName || cfg.SHOP_NAME}
      userEmail={rbac.email}
      userRole={roleLabel}
      isOwner={isOwner}
      rbac={rbac}
      activeTab={activeTab}
      onTabChange={(nextTab) => navigate(`/settings/${nextTab}`, { replace: true })}
      configDoc={configDoc}
      staffProfiles={staffProfiles}
      pendingRequests={pendingRequests}
      onOpenAdmin={isOwner ? () => navigate('/adminSettings') : undefined}
      onSaveTheme={handleSaveTheme}
      onSaveShopIdentity={
        isOwner ? (nextName) => saveConfigPatch({ shopName: nextName }, 'Shop name saved') : undefined
      }
      onSaveGstDefaults={
        isOwner
          ? (purchaseGstPct, sellingGstPct) =>
              saveConfigPatch({ purchaseGstPct, sellingGstPct }, 'GST defaults saved')
          : undefined
      }
      onSaveAccessMode={
        isOwner
          ? (accessMode) => saveConfigPatch({ accessMode }, 'Shop access mode saved')
          : undefined
      }
      onSaveKaathaSettings={
        isOwner
          ? (kaathaSettings) => saveConfigPatch(kaathaSettings, 'Kaatha settings saved')
          : undefined
      }
      onSaveReceiptBranding={
        isOwner
          ? (receiptLogoUrl, receiptFooter) =>
              saveConfigPatch({ receiptLogoUrl, receiptFooter }, 'Receipt branding saved')
          : undefined
      }
      onSaveLoginBranding={
        isOwner
          ? (loginTagline, loginDesc, loginFeatures) =>
              saveConfigPatch({ loginTagline, loginDesc, loginFeatures }, 'Login screen saved')
          : undefined
      }
      onAddStaff={
        isOwner
          ? (email, role) =>
              runAction(async () => {
                const norm = await addAuthorizedStaff(cfg.SHOP_ID, email, role);
                await loadSettingsData();
                toast.success(`Added ${norm} as ${ROLE_META[role]?.shortLabel || role}`);
              }, 'Could not add staff')
          : undefined
      }
      onRemoveStaff={
        isOwner
          ? (email) =>
              runAction(async () => {
                await removeAuthorizedStaff(cfg.SHOP_ID, email);
                await loadSettingsData();
                toast.success(`Removed ${email}`);
              }, 'Could not remove staff')
          : undefined
      }
      onChangeRole={
        isOwner
          ? (email, role) =>
              runAction(async () => {
                await updateAuthorizedStaffRole(cfg.SHOP_ID, email, role);
                await loadSettingsData();
                toast.success(`Updated ${email} to ${ROLE_META[role]?.label || role}`);
              }, 'Could not update role')
          : undefined
      }
      onToggleRolePermission={
        isOwner
          ? (role: AssignableRole, key: PermissionKey, value: boolean) =>
              runAction(async () => {
                const existing = configDoc.role_permissions || {};
                const nextRoleMap = { ...(existing[role] || {}), [key]: value };
                await saveRolePermissionMap(cfg.SHOP_ID, role, nextRoleMap);
                applyDocState({ ...configDoc, role_permissions: { ...existing, [role]: nextRoleMap } });
                toast.success(`Saved permissions for ${ROLE_META[role]?.label || role}`);
              }, 'Could not save permission')
          : undefined
      }
      onResetRoleDefaults={
        isOwner
          ? (role: AssignableRole) =>
              runAction(async () => {
                await resetRolePermissionsToDefaults(cfg.SHOP_ID, role);
                const nextRolePerms = { ...(configDoc.role_permissions || {}) };
                delete nextRolePerms[role];
                applyDocState({ ...configDoc, role_permissions: nextRolePerms });
                toast.success(`Reset ${ROLE_META[role]?.label || role} to defaults`);
              }, 'Could not reset defaults')
          : undefined
      }
      onSaveUserOverrides={
        isOwner
          ? (email, overrides) =>
              runAction(async () => {
                const norm = await saveUserPermissionOverrides(cfg.SHOP_ID, email, overrides);
                await loadSettingsData();
                toast.success(`Saved custom permissions for ${norm}`);
              }, 'Could not save overrides')
          : undefined
      }
      onClearUserOverrides={
        isOwner
          ? (email) =>
              runAction(async () => {
                const norm = await clearUserPermissionOverrides(cfg.SHOP_ID, email);
                await loadSettingsData();
                toast.success(`Cleared custom overrides for ${norm}`);
              }, 'Could not clear overrides')
          : undefined
      }
      onApproveRequest={
        isOwner
          ? (email, role) =>
              runAction(async () => {
                const norm = await addAuthorizedStaff(cfg.SHOP_ID, email, role);
                await loadSettingsData();
                toast.success(`Approved ${norm} as ${ROLE_META[role]?.shortLabel || role}`);
              }, 'Could not approve')
          : undefined
      }
      onDismissRequest={
        isOwner
          ? (email) =>
              runAction(async () => {
                const norm = await dismissAccessRequest(cfg.SHOP_ID, email);
                await loadSettingsData();
                toast.success(`Dismissed request from ${norm}`);
              }, 'Could not dismiss')
          : undefined
      }
    />
  );
}
