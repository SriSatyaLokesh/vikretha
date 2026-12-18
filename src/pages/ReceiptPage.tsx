import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseDb, getShopDocConfig } from '@/lib/firebase';
import { getCurrentRBAC, getDefaultRoute, type RBACContext } from '@/lib/rbac';
import type { ReceiptSaleRecord } from '@/lib/receipt-canvas';
import { useShopConfig } from '@/lib/shop-context';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { ReceiptView } from '@/components/receipt/ReceiptView';

export function ReceiptPage({ rbac }: { rbac?: RBACContext }) {
  const { saleId } = useParams<{ saleId: string }>();
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const { shopName: liveShopName, logoUrl: liveLogoUrl, receiptFooter: liveFooter } = useShopConfig();
  const [sale, setSale] = useState<ReceiptSaleRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [shopDoc, setShopDoc] = useState<Record<string, unknown>>({});
  const [resolvedRbac, setResolvedRbac] = useState<RBACContext | null>(rbac ?? null);

  useEffect(() => {
    if (rbac) {
      setResolvedRbac(rbac);
      return;
    }
    getCurrentRBAC().then(setResolvedRbac).catch(() => {});
  }, [rbac]);

  useEffect(() => {
    let active = true;
    async function load() {
      if (!saleId) {
        setLoading(false);
        return;
      }
      try {
        const decodedId = decodeURIComponent(saleId);
        const [snap, remoteCfg] = await Promise.all([
          getDoc(doc(getFirebaseDb(), 'shops', cfg.SHOP_ID, 'sales', decodedId)),
          getShopDocConfig(),
        ]);
        if (!active) return;
        setShopDoc(remoteCfg);
        if (snap.exists()) {
          setSale({ saleId: snap.id, ...(snap.data() as Omit<ReceiptSaleRecord, 'saleId'>) });
        }
      } catch {
        // Invalid URI encoding or Firestore read failure shows Receipt not found
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [cfg.SHOP_ID, saleId]);

  const homeRoute = resolvedRbac ? getDefaultRoute(resolvedRbac) : 'billing';
  const safeHomeRoute = homeRoute === 'no-access' ? 'billing' : homeRoute;
  const homeLabel =
    safeHomeRoute === 'dashboard' ? 'Dashboard' : safeHomeRoute === 'billing' ? 'New Sale' : 'Home';

  if (loading) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (!sale) {
    return (
      <EmptyState
        title="Receipt not found"
        description="Check the sale ID or return to your home screen."
        action={
          <Button type="button" variant="outline" onClick={() => navigate(`/${safeHomeRoute}`)}>
            ← Back to {homeLabel}
          </Button>
        }
      />
    );
  }

  return (
    <ReceiptView
      sale={sale}
      shopName={String(shopDoc.shopName || liveShopName || cfg.SHOP_NAME)}
      currency={cfg.CURRENCY}
      locale={cfg.LOCALE}
      footer={String(shopDoc.receiptFooter || liveFooter || cfg.RECEIPT_FOOTER || '')}
      logoUrl={String(shopDoc.receiptLogoUrl || liveLogoUrl || cfg.LOGO_URL || '')}
      themeColor={cfg.THEME_COLOR}
      whatsappNumber={String(shopDoc.whatsapp_number || cfg.WHATSAPP_NUMBER || '')}
      homeLabel={homeLabel}
      onBackHome={() => navigate(`/${safeHomeRoute}`)}
      onNewSale={() => navigate('/billing')}
    />
  );
}
