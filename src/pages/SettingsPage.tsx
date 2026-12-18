import { doc, setDoc } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync, type ThemeId } from '@/lib/config';
import { getFirebaseDb } from '@/lib/firebase';
import { ROLE_META, type RBACContext } from '@/lib/rbac';
import { useShopConfig } from '@/lib/shop-context';
import { SettingsWorkspace } from '@/components/settings/SettingsWorkspace';

export function SettingsPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const { shopName, updateShopDocLocal } = useShopConfig();
  const roleLabel = rbac.role ? ROLE_META[rbac.role].label : 'Staff';

  async function handleSaveTheme(themeId: ThemeId) {
    if (rbac.role !== 'owner') return;
    try {
      await setDoc(doc(getFirebaseDb(), 'shops', cfg.SHOP_ID, 'config', 'main'), { theme: themeId }, { merge: true });
      updateShopDocLocal({ theme: themeId });
      toast.success('Shop theme updated');
    } catch {
      // Non-fatal: local override remains active
    }
  }

  return (
    <SettingsWorkspace
      shopName={shopName || cfg.SHOP_NAME}
      userEmail={rbac.email}
      userRole={roleLabel}
      onOpenAdmin={rbac.role === 'owner' ? () => navigate('/adminSettings') : undefined}
      onSaveTheme={handleSaveTheme}
    />
  );
}
