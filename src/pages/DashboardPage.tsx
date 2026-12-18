import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { isInventoryLowStock, type InventoryItemRecord } from '@/lib/costing';
import {
  exportInventoryToExcel,
  exportSalesToExcel,
  type ExportableSaleRecord,
} from '@/lib/export-xlsx';
import { getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { useShopConfig } from '@/lib/shop-context';
import { getLocalDateKey } from '@/lib/utils';
import type { ChartPoint } from '@/components/charts/AreaChart';
import {
  DashboardWorkspace,
  type DashboardMonthOption,
  type DashboardMonthlyReportData,
  type DashboardSyncStatus,
} from '@/components/dashboard/DashboardWorkspace';

const DAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

function buildMonthOptions(locale: string): DashboardMonthOption[] {
  const now = new Date();
  const list: DashboardMonthOption[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    list.push({
      value: `${d.getFullYear()}-${d.getMonth()}`,
      label: d.toLocaleString(locale, { month: 'long', year: 'numeric' }),
    });
  }
  return list;
}

function formatSyncLabel(
  pending: boolean,
  ts: { toDate?: () => Date } | Date | null | undefined,
  locale: string,
): string {
  if (ts && typeof (ts as { toDate?: () => Date }).toDate === 'function') {
    const d = (ts as { toDate: () => Date }).toDate();
    const timeStr = d.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return `${pending ? 'saving' : 'synced'} ${timeStr}`;
  }
  if (ts instanceof Date) {
    const timeStr = ts.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
    return `${pending ? 'saving' : 'synced'} ${timeStr}`;
  }
  return pending ? 'saving...' : 'synced';
}

function mapSaleDoc(docId: string, data: Record<string, unknown>): ExportableSaleRecord {
  return {
    saleId: String(data.saleId || data.sale_id || docId),
    total: Number(data.total || 0),
    subtotal: data.subtotal != null ? Number(data.subtotal) : undefined,
    discount: data.discount != null ? Number(data.discount) : undefined,
    cogs: data.cogs != null ? Number(data.cogs) : undefined,
    gross_profit: data.gross_profit != null ? Number(data.gross_profit) : undefined,
    profit_margin_pct: data.profit_margin_pct != null ? Number(data.profit_margin_pct) : undefined,
    payment_mode: data.payment_mode ? String(data.payment_mode) : 'cash',
    payment_split: (data.payment_split as ExportableSaleRecord['payment_split']) ?? null,
    customer_name: data.customer_name ? String(data.customer_name) : null,
    customer_phone: data.customer_phone ? String(data.customer_phone) : null,
    items: Array.isArray(data.items) ? (data.items as ExportableSaleRecord['items']) : [],
    timestamp: (data.timestamp as ExportableSaleRecord['timestamp']) ?? null,
  };
}

export function DashboardPage({ rbac }: { rbac: RBACContext }) {
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const { shopName } = useShopConfig();

  const canViewCostPrice = can(rbac, 'cost_price.view');
  const canCreateSale = can(rbac, 'billing.create');
  const canExport = can(rbac, 'exports.run');
  const canIncludePii = can(rbac, 'exports.include_pii');
  const liveShopName = shopName || cfg.SHOP_NAME;

  const [todayRevenue, setTodayRevenue] = useState(0);
  const [todayCount, setTodayCount] = useState(0);
  const [todayProfit, setTodayProfit] = useState(0);
  const [weekRevenue, setWeekRevenue] = useState(0);
  const [weekCount, setWeekCount] = useState(0);
  const [monthRevenue, setMonthRevenue] = useState(0);
  const [monthCount, setMonthCount] = useState(0);
  const [monthProfit, setMonthProfit] = useState(0);
  const [todayBatchCost, setTodayBatchCost] = useState(0);
  const [todayBatchCount, setTodayBatchCount] = useState(0);
  const [todayBatchRealizedProfit, setTodayBatchRealizedProfit] = useState(0);
  const [todayBatchProjProfit, setTodayBatchProjProfit] = useState(0);
  const [lowStockItems, setLowStockItems] = useState<InventoryItemRecord[]>([]);
  const [chart7d, setChart7d] = useState<ChartPoint[]>([]);
  const [chart30d, setChart30d] = useState<ChartPoint[]>([]);
  const [syncStatus, setSyncStatus] = useState<DashboardSyncStatus>({
    pending: false,
    label: 'Loading...',
    refreshing: false,
  });

  const monthOptions = useMemo(() => buildMonthOptions(cfg.LOCALE), [cfg.LOCALE]);
  const [selectedMonth, setSelectedMonth] = useState<string>(() => monthOptions[0]?.value || '');
  const [monthlyReport, setMonthlyReport] = useState<DashboardMonthlyReportData>({
    loading: true,
    revenue: 0,
    count: 0,
    grossProfit: 0,
    marginPct: 0,
    top5: [],
  });

  const [exportBusy, setExportBusy] = useState(false);
  const [exportProgress, setExportProgress] = useState('');
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const fetchStats = useCallback(async () => {
    const db = getFirebaseDb();
    const now = new Date();
    const todayKey = getLocalDateKey(now);
    const monthKey = todayKey.slice(0, 7);

    const dayEntries: Array<{ key: string; date: Date }> = [];
    for (let i = 29; i >= 0; i--) {
      const dt = new Date(now);
      dt.setDate(dt.getDate() - i);
      dayEntries.push({ key: getLocalDateKey(dt), date: dt });
    }

    const dayPromise = Promise.all(
      dayEntries.map(async ({ key }) => {
        const snap = await getDoc(doc(db, 'shops', cfg.SHOP_ID, 'daily_summary', key));
        if (!snap.exists()) {
          return { key, revenue: 0, count: 0, profit: 0, batchCost: 0, batchCount: 0 };
        }
        const d = snap.data();
        return {
          key,
          revenue: Number(d.revenue || 0),
          count: Number(d.count || 0),
          profit: Number(d.gross_profit || 0),
          batchCost: Number(d.batch_cost || 0),
          batchCount: Number(d.batch_count || 0),
        };
      }),
    );

    const monthPromise = getDoc(doc(db, 'shops', cfg.SHOP_ID, 'monthly_summary', monthKey)).catch(() => null);
    const invPromise = getDocs(collection(db, 'shops', cfg.SHOP_ID, 'inventory'));
    const batchesPromise = canViewCostPrice
      ? getDocs(query(collection(db, 'shops', cfg.SHOP_ID, 'batches'), where('date', '==', todayKey))).catch(() => null)
      : Promise.resolve(null);

    const [dayResults, monthSnap, invSnap, batchSnap] = await Promise.all([
      dayPromise,
      monthPromise,
      invPromise,
      batchesPromise,
    ]);

    if (!mountedRef.current) return;

    const dayMap = new Map(dayResults.map((r) => [r.key, r]));
    const last7 = dayResults.slice(-7);
    let nextWeekRev = 0;
    let nextWeekCt = 0;
    for (const r of last7) {
      nextWeekRev += r.revenue;
      nextWeekCt += r.count;
    }

    const todayRow = dayMap.get(todayKey);
    setTodayRevenue(todayRow?.revenue || 0);
    setTodayCount(todayRow?.count || 0);
    setTodayProfit(todayRow?.profit || 0);
    setWeekRevenue(nextWeekRev);
    setWeekCount(nextWeekCt);

    if (monthSnap && monthSnap.exists()) {
      const md = monthSnap.data();
      setMonthRevenue(Number(md.revenue || 0));
      setMonthCount(Number(md.count || 0));
      setMonthProfit(Number(md.gross_profit || 0));
    } else {
      setMonthRevenue(0);
      setMonthCount(0);
      setMonthProfit(0);
    }

    if (canViewCostPrice) {
      let docsCount = 0;
      let docsCost = 0;
      let realized = 0;
      let projected = 0;
      batchSnap?.docs.forEach((bDoc) => {
        const b = bDoc.data();
        docsCount += 1;
        docsCost += Number(b.total_cost || 0);
        realized += Number(b.realized_profit || 0);
        projected += Number(b.projected_profit || 0);
      });
      setTodayBatchCost(docsCount > 0 ? docsCost : todayRow?.batchCost || 0);
      setTodayBatchCount(docsCount > 0 ? docsCount : todayRow?.batchCount || 0);
      setTodayBatchRealizedProfit(realized);
      setTodayBatchProjProfit(projected);
    }

    const inv = invSnap.docs.map(
      (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as InventoryItemRecord,
    );
    setLowStockItems(inv.filter((it) => isInventoryLowStock(it)));

    setChart7d(
      dayEntries.slice(-7).map(({ key, date }) => {
        const hit = dayMap.get(key);
        return {
          label: DAY_LABELS[date.getDay()],
          value: hit?.revenue || 0,
          count: hit?.count || 0,
          isToday: key === todayKey,
        };
      }),
    );

    setChart30d(
      dayEntries.map(({ key, date }, idx) => {
        const hit = dayMap.get(key);
        const showTick = idx % 5 === 0 || idx === dayEntries.length - 1;
        return {
          label: date.toLocaleDateString(cfg.LOCALE, { day: 'numeric', month: 'short' }),
          tickLabel: showTick ? String(date.getDate()) : '',
          value: hit?.revenue || 0,
          count: hit?.count || 0,
          isToday: key === todayKey,
        };
      }),
    );
  }, [canViewCostPrice, cfg.LOCALE, cfg.SHOP_ID]);

  useEffect(() => {
    const db = getFirebaseDb();
    const todayKey = getLocalDateKey(new Date());
    const dailyRef = doc(db, 'shops', cfg.SHOP_ID, 'daily_summary', todayKey);

    const unsub = onSnapshot(
      dailyRef,
      { includeMetadataChanges: true },
      (snap) => {
        if (!mountedRef.current) return;
        const pending = Boolean(snap.metadata?.hasPendingWrites);
        const snapData = snap.data() || {};
        setSyncStatus((prev) => ({
          ...prev,
          pending,
          label: formatSyncLabel(
            pending,
            snapData.last_updated as { toDate?: () => Date } | undefined,
            cfg.LOCALE,
          ),
        }));

        // Instant today counter fast-path
        if (snap.exists()) {
          setTodayRevenue(Number(snapData.revenue || 0));
          setTodayCount(Number(snapData.count || 0));
          setTodayProfit(Number(snapData.gross_profit || 0));
        }

        void fetchStats().catch(() => {
          toast.error('Failed to load dashboard metrics');
        });
      },
      () => {
        if (!mountedRef.current) return;
        void fetchStats().catch(() => {
          toast.error('Failed to load dashboard metrics');
        });
      },
    );

    return () => {
      unsub();
    };
  }, [cfg.LOCALE, cfg.SHOP_ID, fetchStats]);

  useEffect(() => {
    if (!selectedMonth) return;
    const [yStr, mStr] = selectedMonth.split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    if (!Number.isFinite(year) || !Number.isFinite(month)) return;

    let active = true;
    setMonthlyReport((prev) => ({ ...prev, loading: true }));

    async function loadMonthlyReport() {
      const db = getFirebaseDb();
      const monthStart = new Date(year, month, 1);
      const monthEnd = new Date(year, month + 1, 0, 23, 59, 59, 999);
      const q = query(
        collection(db, 'shops', cfg.SHOP_ID, 'sales'),
        where('timestamp', '>=', Timestamp.fromDate(monthStart)),
        where('timestamp', '<=', Timestamp.fromDate(monthEnd)),
      );
      const snap = await getDocs(q);
      if (!active) return;

      let totalRev = 0;
      let totalCt = 0;
      let totalProfit = 0;
      const productMap = new Map<string, { itemId: string; name: string; revenue: number }>();

      snap.docs.forEach((docSnap) => {
        const d = docSnap.data();
        totalRev += Number(d.total || 0);
        totalCt += 1;
        if (canViewCostPrice) {
          totalProfit += Number(d.gross_profit || 0);
        }
        const items = Array.isArray(d.items) ? d.items : [];
        for (const item of items) {
          const itemId = String(item.item_id || item.id || item.name || 'item');
          const itemName = String(item.name || item.item_id || 'Item');
          const lineRev =
            item.line_total != null
              ? Number(item.line_total)
              : Number(item.price || 0) * Number(item.qty ?? item.quantity ?? 1);
          const existing = productMap.get(itemId);
          if (existing) {
            existing.revenue += lineRev;
          } else {
            productMap.set(itemId, { itemId, name: itemName, revenue: lineRev });
          }
        }
      });

      const marginPct = totalRev > 0 ? Math.round((totalProfit / totalRev) * 1000) / 10 : 0;
      const top5 = Array.from(productMap.values())
        .sort((a, b) => b.revenue - a.revenue)
        .slice(0, 5);

      setMonthlyReport({
        loading: false,
        revenue: totalRev,
        count: totalCt,
        grossProfit: totalProfit,
        marginPct,
        top5,
      });
    }

    void loadMonthlyReport().catch(() => {
      if (!active) return;
      setMonthlyReport((prev) => ({ ...prev, loading: false }));
      toast.error('Failed to load monthly report');
    });

    return () => {
      active = false;
    };
  }, [canViewCostPrice, cfg.SHOP_ID, selectedMonth]);

  async function handleRefreshSync() {
    setSyncStatus((prev) => ({ ...prev, refreshing: true }));
    try {
      await fetchStats();
    } catch {
      toast.error('Failed to refresh dashboard metrics');
    } finally {
      if (mountedRef.current) {
        setSyncStatus((prev) => ({ ...prev, refreshing: false }));
      }
    }
  }

  async function handleExportSalesMonth() {
    if (!canExport || exportBusy) return;
    const [yStr, mStr] = (selectedMonth || `${new Date().getFullYear()}-${new Date().getMonth()}`).split('-');
    const year = Number(yStr);
    const month = Number(mStr);
    setExportBusy(true);
    setExportProgress('Fetching sales…');
    try {
      const db = getFirebaseDb();
      const monthStart = new Date(year, month, 1);
      const monthEnd = new Date(year, month + 1, 0, 23, 59, 59, 999);
      const snap = await getDocs(
        query(
          collection(db, 'shops', cfg.SHOP_ID, 'sales'),
          where('timestamp', '>=', Timestamp.fromDate(monthStart)),
          where('timestamp', '<=', Timestamp.fromDate(monthEnd)),
          orderBy('timestamp'),
        ),
      );
      setExportProgress('Building Excel…');
      const sales = snap.docs.map((d) => mapSaleDoc(d.id, d.data() as Record<string, unknown>));
      const safeShop = liveShopName.replace(/[^a-zA-Z0-9_]/g, '_') || 'vikretha';
      const paddedMonth = String(month + 1).padStart(2, '0');
      await exportSalesToExcel(sales, {
        shopName: liveShopName,
        includePii: canIncludePii,
        includeProfit: canViewCostPrice,
        filenameOverride: `${safeShop}_sales_${year}-${paddedMonth}.xlsx`,
      });
      toast.success(`Exported ${sales.length} sales`);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      if (mountedRef.current) {
        setExportBusy(false);
        setExportProgress('');
      }
    }
  }

  async function handleExportSalesAll() {
    if (!canExport || exportBusy) return;
    setExportBusy(true);
    setExportProgress('Fetching all sales…');
    try {
      const db = getFirebaseDb();
      const snap = await getDocs(
        query(collection(db, 'shops', cfg.SHOP_ID, 'sales'), orderBy('timestamp')),
      );
      setExportProgress('Building Excel…');
      const sales = snap.docs.map((d) => mapSaleDoc(d.id, d.data() as Record<string, unknown>));
      const safeShop = liveShopName.replace(/[^a-zA-Z0-9_]/g, '_') || 'vikretha';
      await exportSalesToExcel(sales, {
        shopName: liveShopName,
        includePii: canIncludePii,
        includeProfit: canViewCostPrice,
        filenameOverride: `${safeShop}_sales_all.xlsx`,
      });
      toast.success(`Exported ${sales.length} sales`);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      if (mountedRef.current) {
        setExportBusy(false);
        setExportProgress('');
      }
    }
  }

  async function handleExportInventory() {
    if (!canExport || exportBusy) return;
    setExportBusy(true);
    setExportProgress('Fetching inventory…');
    try {
      const db = getFirebaseDb();
      const snap = await getDocs(collection(db, 'shops', cfg.SHOP_ID, 'inventory'));
      setExportProgress('Building Excel…');
      const items = snap.docs.map(
        (d) => ({ id: d.id, ...(d.data() as Record<string, unknown>) }) as InventoryItemRecord,
      );
      const safeShop = liveShopName.replace(/[^a-zA-Z0-9_]/g, '_') || 'vikretha';
      const todayKey = getLocalDateKey(new Date());
      await exportInventoryToExcel(items, {
        shopName: liveShopName,
        includeCost: canViewCostPrice,
        filenameOverride: `${safeShop}_inventory_${todayKey}.xlsx`,
      });
      toast.success(`Exported inventory (${items.length} items)`);
    } catch (err) {
      toast.error(`Export failed: ${err instanceof Error ? err.message : 'Unknown error'}`);
    } finally {
      if (mountedRef.current) {
        setExportBusy(false);
        setExportProgress('');
      }
    }
  }

  return (
    <DashboardWorkspace
      todayRevenue={todayRevenue}
      todayCount={todayCount}
      todayProfit={todayProfit}
      weekRevenue={weekRevenue}
      weekCount={weekCount}
      monthRevenue={monthRevenue}
      monthCount={monthCount}
      monthProfit={monthProfit}
      todayBatchCost={todayBatchCost}
      todayBatchCount={todayBatchCount}
      todayBatchRealizedProfit={todayBatchRealizedProfit}
      todayBatchProjProfit={todayBatchProjProfit}
      lowStockItems={lowStockItems}
      chart7d={chart7d}
      chart30d={chart30d}
      canViewCostPrice={canViewCostPrice}
      canCreateSale={canCreateSale}
      canExport={canExport}
      syncStatus={syncStatus}
      monthOptions={monthOptions}
      selectedMonth={selectedMonth}
      monthlyReport={monthlyReport}
      exportBusy={exportBusy}
      exportProgress={exportProgress}
      currency={cfg.CURRENCY}
      locale={cfg.LOCALE}
      onOpenBilling={() => navigate('/billing')}
      onOpenInventory={() => navigate('/inventory')}
      onOpenBatches={() => navigate('/reports/batches')}
      onRefreshSync={() => void handleRefreshSync()}
      onSelectMonth={setSelectedMonth}
      onExportSalesMonth={() => void handleExportSalesMonth()}
      onExportSalesAll={() => void handleExportSalesAll()}
      onExportInventory={() => void handleExportInventory()}
    />
  );
}
