import { doc, setDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync, type ThemeId } from '@/lib/config';
import { getFirebaseDb } from '@/lib/firebase';
import { can, ROLE_META, type RBACContext } from '@/lib/rbac';
import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';

export function SettingsPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const roleLabel = rbac.role ? ROLE_META[rbac.role].label : 'Staff';

  async function handleSaveTheme(themeId: ThemeId) {
    if (rbac.role !== 'owner') return;
    try {
      await setDoc(doc(getFirebaseDb(), 'shops', cfg.SHOP_ID, 'config', 'main'), { theme: themeId }, { merge: true });
      toast.success('Shop theme updated');
    } catch {
      // Non-fatal: local override remains active
    }
  }

  return (
    <SettingsWorkspace
      shopName={cfg.SHOP_NAME}
      userEmail={rbac.email}
      userRole={roleLabel}
      onOpenAdmin={rbac.role === 'owner' || can(rbac, 'settings.view') ? () => navigate('/adminSettings') : undefined}
      onSaveTheme={handleSaveTheme}
    />
  );
}
