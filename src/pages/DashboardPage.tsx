import { useEffect, useState } from 'react';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import type { InventoryItemRecord } from '@/lib/costing';
import { getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { getLocalDateKey } from '@/lib/utils';
import type { ChartPoint } from '@/components/charts/AreaChart';
import { DashboardWorkspace } from '@/components/dashboard/DashboardWorkspace';

export function DashboardPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const [todayRevenue, setTodayRevenue] = useState(0);
  const [todayCount, setTodayCount] = useState(0);
  const [todayProfit, setTodayProfit] = useState(0);
  const [monthRevenue, setMonthRevenue] = useState(0);
  const [lowStockItems, setLowStockItems] = useState<InventoryItemRecord[]>([]);
  const [chart7d, setChart7d] = useState<ChartPoint[]>([]);
  const [chart30d, setChart30d] = useState<ChartPoint[]>([]);

  useEffect(() => {
    let active = true;
    async function load() {
      const db = getFirebaseDb();
      const todayDate = new Date();
      const todayKey = getLocalDateKey(todayDate);
      const monthKey = todayKey.slice(0, 7);
      const start30Date = new Date(todayDate);
      start30Date.setDate(start30Date.getDate() - 29);
      const start30Key = getLocalDateKey(start30Date);

      const [todaySnap, monthSnap, invSnap, dailySnap] = await Promise.all([
        getDoc(doc(db, 'shops', cfg.SHOP_ID, 'daily_summary', todayKey)),
        getDoc(doc(db, 'shops', cfg.SHOP_ID, 'monthly_summary', monthKey)),
        getDocs(collection(db, 'shops', cfg.SHOP_ID, 'inventory')),
        getDocs(query(collection(db, 'shops', cfg.SHOP_ID, 'daily_summary'), where('date', '>=', start30Key))),
      ]);

      if (!active) return;

      if (todaySnap.exists()) {
        const d = todaySnap.data();
        setTodayRevenue(Number(d.revenue || 0));
        setTodayCount(Number(d.count || 0));
        setTodayProfit(Number(d.gross_profit || 0));
      }
      if (monthSnap.exists()) {
        setMonthRevenue(Number(monthSnap.data().revenue || 0));
      }

      const inv = invSnap.docs.map((d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) } as InventoryItemRecord));
      setLowStockItems(
        inv.filter((it) => {
          const stock = it.hasSizes && it.sizes
            ? Object.values(it.sizes).reduce((s, v) => s + Number(v.stock || 0), 0)
            : Number(it.stock ?? 0);
          const threshold = Number(it.threshold ?? it.lowStockThreshold ?? 5);
          return stock <= threshold;
        }),
      );

      const byDate = new Map<string, { revenue: number; count: number }>();
      for (const d of dailySnap.docs) {
        const data = d.data();
        byDate.set(d.id, { revenue: Number(data.revenue || 0), count: Number(data.count || 0) });
      }

      const buildSeries = (days: number): ChartPoint[] => {
        const pts: ChartPoint[] = [];
        for (let i = days - 1; i >= 0; i--) {
          const dt = new Date();
          dt.setDate(dt.getDate() - i);
          const iso = getLocalDateKey(dt);
          const hit = byDate.get(iso);
          pts.push({
            label: dt.toLocaleDateString(cfg.LOCALE, { day: 'numeric', month: 'short' }),
            value: hit?.revenue || 0,
            count: hit?.count || 0,
            isToday: i === 0,
          });
        }
        return pts;
      };

      setChart7d(buildSeries(7));
      setChart30d(buildSeries(30));
    }

    void load().catch(() => {
      toast.error('Failed to load dashboard metrics');
    });
    return () => {
      active = false;
    };
  }, [cfg.SHOP_ID, cfg.LOCALE]);

  return (
    <DashboardWorkspace
      todayRevenue={todayRevenue}
      todayCount={todayCount}
      todayProfit={todayProfit}
      monthRevenue={monthRevenue}
      lowStockItems={lowStockItems}
      chart7d={chart7d}
      chart30d={chart30d}
      canViewCostPrice={can(rbac, 'cost_price.view')}
      currency={cfg.CURRENCY}
      locale={cfg.LOCALE}
      onOpenBilling={() => navigate('/billing')}
      onOpenInventory={() => navigate('/inventory')}
    />
  );
}
