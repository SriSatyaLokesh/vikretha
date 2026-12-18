import { useEffect, useState } from 'react';
import { collection, getDocs, limit, orderBy, query } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { exportSalesToExcel, type ExportableSaleRecord } from '@/lib/export-xlsx';
import { getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { ReportsWorkspace } from '@/components/reports/ReportsWorkspace';

export function ReportsPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const [sales, setSales] = useState<ExportableSaleRecord[]>([]);
  const canViewReports = can(rbac, 'reports.view');

  useEffect(() => {
    if (!canViewReports) return;
    const db = getFirebaseDb();
    getDocs(query(collection(db, 'shops', cfg.SHOP_ID, 'sales'), orderBy('timestamp', 'desc'), limit(200)))
      .then((snap) => {
        setSales(snap.docs.map((d) => ({ saleId: d.id, ...(d.data() as Omit<ExportableSaleRecord, 'saleId'>) })));
      })
      .catch(() => {
        toast.error('Failed to load sales reports');
      });
  }, [cfg.SHOP_ID, canViewReports]);

  async function handleExport(filtered: ExportableSaleRecord[]) {
    if (!can(rbac, 'exports.run')) {
      toast.error('You do not have permission to export sales.');
      return;
    }
    await exportSalesToExcel(filtered, {
      shopName: cfg.SHOP_NAME,
      includePii: can(rbac, 'exports.include_pii'),
      includeProfit: can(rbac, 'cost_price.view'),
    });
    toast.success(`Exported ${filtered.length} sales`);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Sales Reports</h1>
      <ReportsWorkspace
        sales={sales}
        canViewCostPrice={can(rbac, 'cost_price.view')}
        canExport={can(rbac, 'exports.run')}
        canSearchPhone={can(rbac, 'customers.view') || can(rbac, 'exports.include_pii')}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        onOpenReceipt={(id) => navigate(`/receipt/${encodeURIComponent(id)}`)}
        onExport={handleExport}
      />
    </div>
  );
}
