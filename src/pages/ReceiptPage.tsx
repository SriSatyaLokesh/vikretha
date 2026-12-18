import { useEffect, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { getShopConfigSync } from '@/lib/config';
import { getFirebaseDb, getShopDocConfig } from '@/lib/firebase';
import type { ReceiptSaleRecord } from '@/lib/receipt-canvas';
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { ReceiptView } from '@/components/receipt/ReceiptView';

export function ReceiptPage() {
  const { saleId } = useParams<{ saleId: string }>();
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const [sale, setSale] = useState<ReceiptSaleRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [shopDoc, setShopDoc] = useState<Record<string, unknown>>({});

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

  if (loading) {
    return (
      <div className="mx-auto flex max-w-xl flex-col gap-3">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  }

  if (!sale) {
    return <EmptyState title="Receipt not found" description="Check the sale ID or return to Billing." />;
  }

  return (
    <ReceiptView
      sale={sale}
      shopName={String(shopDoc.shopName || cfg.SHOP_NAME)}
      currency={cfg.CURRENCY}
      locale={cfg.LOCALE}
      footer={String(shopDoc.receiptFooter || cfg.RECEIPT_FOOTER || '')}
      onNewSale={() => navigate('/billing')}
    />
  );
}
