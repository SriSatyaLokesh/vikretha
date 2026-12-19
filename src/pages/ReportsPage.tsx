import { useCallback, useEffect, useRef, useState } from 'react';
import {
  collection,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  Timestamp,
  updateDoc,
  where,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import {
  calculateSaleFinancials,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import {
  adjustCustomerBilledTotal,
  ensureAllCustomersBackfilled,
  getCustomerBills,
  listCustomers,
  resolveCustomerIdByPhone,
  syncCustomerStatsFromBills,
  type CustomerRecord,
} from '@/lib/customers';
import {
  exportSalesToExcel,
  getSalePaymentBreakdown,
  type ExportableSaleRecord,
} from '@/lib/export-xlsx';
import { getFirebaseAuth, getFirebaseDb } from '@/lib/firebase';
import { can, type RBACContext } from '@/lib/rbac';
import { computeSettlementUpdate } from '@/lib/sale-math';
import type { ExtendedSaleRecord } from '@/components/reports/report-helpers';
import {
  ReportsWorkspace,
  type ReportsQueryFilterState,
  type ReportsTabKey,
} from '@/components/reports/ReportsWorkspace';
import type { AmendSalePayload, SettleKaathaPayload } from '@/components/reports/SaleDetailSheet';

export function ReportsPage({ rbac }: { rbac: RBACContext }) {
  const { tab, customerId } = useParams<{ tab?: string; customerId?: string }>();
  const navigate = useNavigate();
  const cfg = getShopConfigSync();

  const canViewSales = can(rbac, 'reports.view');
  const canViewCustomers = can(rbac, 'customers.view');
  const canManageBatches = can(rbac, 'batches.manage');
  const canAmendSales = can(rbac, 'sales.amend');
  const canViewInventory = can(rbac, 'inventory.view');
  const canViewCostPrice = can(rbac, 'cost_price.view');
  const canExport = can(rbac, 'exports.run');
  const canSearchPhone = canViewCustomers || can(rbac, 'exports.include_pii');

  const activeTab: ReportsTabKey =
    (customerId || tab === 'customers') && canViewCustomers
      ? 'customers'
      : tab === 'batches' && canManageBatches
        ? 'batches'
        : canViewSales
          ? 'sales'
          : canViewCustomers
            ? 'customers'
            : canManageBatches
              ? 'batches'
              : 'sales';

  const initialCustomerKey = customerId ? decodeURIComponent(customerId) : null;

  // Sales state
  const [sales, setSales] = useState<ExtendedSaleRecord[]>([]);
  const [salesLoading, setSalesLoading] = useState(false);
  const [loadingMoreSales, setLoadingMoreSales] = useState(false);
  const [salesError, setSalesError] = useState<string | null>(null);
  const [hasMoreSales, setHasMoreSales] = useState(false);
  const lastDocRef = useRef<QueryDocumentSnapshot | null>(null);

  const [queryFilter, setQueryFilter] = useState<ReportsQueryFilterState>({
    fromDate: null,
    toDate: null,
    fromTime: null,
    toTime: null,
    hasAdvancedFilters: false,
  });

  // Batches state
  const [batches, setBatches] = useState<PurchaseBatchRecord[]>([]);
  const [batchesLoading, setBatchesLoading] = useState(false);
  const [batchesError, setBatchesError] = useState<string | null>(null);
  const batchesLoadedRef = useRef(false);

  // Customers state
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [customersLoading, setCustomersLoading] = useState(false);
  const [customersError, setCustomersError] = useState<string | null>(null);
  const customersLoadedRef = useRef(false);

  // Inventory & customer bill docs cache
  const invCacheRef = useRef<InventoryItemRecord[] | null>(null);
  const billDocsCacheRef = useRef<Map<string, QueryDocumentSnapshot[]>>(new Map());

  const queryLimit =
    queryFilter.hasAdvancedFilters || queryFilter.fromDate || queryFilter.toDate ? 500 : 25;

  const buildSalesQuery = useCallback(
    (afterDoc: QueryDocumentSnapshot | null) => {
      const db = getFirebaseDb();
      const salesColl = collection(db, 'shops', cfg.SHOP_ID, 'sales');
      const constraints: QueryConstraint[] = [orderBy('timestamp', 'desc'), limit(queryLimit)];
      if (queryFilter.fromDate) {
        const timeStr = queryFilter.fromTime || '00:00';
        constraints.push(
          where('timestamp', '>=', Timestamp.fromDate(new Date(`${queryFilter.fromDate}T${timeStr}:00`))),
        );
      }
      if (queryFilter.toDate) {
        const timeStr = queryFilter.toTime || '23:59';
        constraints.push(
          where('timestamp', '<=', Timestamp.fromDate(new Date(`${queryFilter.toDate}T${timeStr}:59`))),
        );
      }
      if (afterDoc) {
        constraints.push(startAfter(afterDoc));
      }
      return query(salesColl, ...constraints);
    },
    [cfg.SHOP_ID, queryFilter.fromDate, queryFilter.toDate, queryFilter.fromTime, queryFilter.toTime, queryLimit],
  );

  // Load Sales when on sales tab or query filter changes
  useEffect(() => {
    if (!canViewSales || activeTab !== 'sales') return;
    let cancelled = false;
    setSalesLoading(true);
    setSalesError(null);
    lastDocRef.current = null;

    getDocs(buildSalesQuery(null))
      .then((snap) => {
        if (cancelled) return;
        const rows: ExtendedSaleRecord[] = snap.docs.map((d) => ({
          docId: d.id,
          saleId: d.id,
          ...(d.data() as Omit<ExtendedSaleRecord, 'saleId' | 'docId'>),
        }));
        setSales(rows);
        lastDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
        setHasMoreSales(snap.docs.length === queryLimit);
        setSalesLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setSalesError('Failed to load sales. Please refresh.');
          setSalesLoading(false);
          toast.error('Failed to load sales reports');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, buildSalesQuery, canViewSales, queryLimit]);

  async function handleLoadMoreSales() {
    if (!canViewSales || loadingMoreSales || !lastDocRef.current) return;
    setLoadingMoreSales(true);
    try {
      const snap = await getDocs(buildSalesQuery(lastDocRef.current));
      const moreRows: ExtendedSaleRecord[] = snap.docs.map((d) => ({
        docId: d.id,
        saleId: d.id,
        ...(d.data() as Omit<ExtendedSaleRecord, 'saleId' | 'docId'>),
      }));
      setSales((prev) => [...prev, ...moreRows]);
      lastDocRef.current = snap.docs.length > 0 ? snap.docs[snap.docs.length - 1] : null;
      setHasMoreSales(snap.docs.length === queryLimit);
    } catch {
      toast.error('Failed to load more sales');
    } finally {
      setLoadingMoreSales(false);
    }
  }

  // Load Batches once when batches.manage is permitted (powers both Sales Batch dropdown and Batches tab)
  useEffect(() => {
    if (!canManageBatches || batchesLoadedRef.current) return;
    let cancelled = false;
    setBatchesLoading(true);
    setBatchesError(null);
    const db = getFirebaseDb();
    getDocs(query(collection(db, 'shops', cfg.SHOP_ID, 'batches'), orderBy('date', 'desc'), limit(200)))
      .then((snap) => {
        if (cancelled) return;
        batchesLoadedRef.current = true;
        setBatches(
          snap.docs.map((d) => ({
            id: d.id,
            ...(d.data() as Omit<PurchaseBatchRecord, 'id'>),
          })),
        );
        setBatchesLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setBatchesError('Failed to load batches. Please try again.');
          setBatchesLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [canManageBatches, cfg.SHOP_ID]);

  // Load Customers when Customers tab is active
  useEffect(() => {
    if (!canViewCustomers || activeTab !== 'customers' || customersLoadedRef.current) return;
    let cancelled = false;
    setCustomersLoading(true);
    setCustomersError(null);

    listCustomers()
      .then((loaded) => {
        if (cancelled) return;
        customersLoadedRef.current = true;
        setCustomers(loaded);
        setCustomersLoading(false);
        ensureAllCustomersBackfilled(loaded)
          .then((updated) => {
            if (!cancelled && updated) {
              setCustomers([...loaded]);
            }
          })
          .catch(() => {});
      })
      .catch(() => {
        if (!cancelled) {
          setCustomersError('Failed to load customers. Please try again.');
          setCustomersLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeTab, canViewCustomers]);

  const handleSalesQueryChange = useCallback((next: ReportsQueryFilterState) => {
    setQueryFilter((prev) => {
      if (
        prev.fromDate === next.fromDate &&
        prev.toDate === next.toDate &&
        prev.fromTime === next.fromTime &&
        prev.toTime === next.toTime &&
        prev.hasAdvancedFilters === next.hasAdvancedFilters
      ) {
        return prev;
      }
      return next;
    });
  }, []);

  async function handleExport(filtered: ExportableSaleRecord[]) {
    if (!canExport) {
      toast.error('You do not have permission to export sales.');
      return;
    }
    if (filtered.length === 0) {
      toast.warning('No data to export — adjust filters first.');
      return;
    }
    await exportSalesToExcel(filtered, {
      shopName: cfg.SHOP_NAME,
      includePii: can(rbac, 'exports.include_pii'),
      includeProfit: canViewCostPrice,
    });
    toast.success(`Exported ${filtered.length} sale${filtered.length !== 1 ? 's' : ''}`);
  }

  async function handleLoadCustomerBills(cust: CustomerRecord): Promise<ExtendedSaleRecord[]> {
    const docs = await getCustomerBills(cust);
    billDocsCacheRef.current.set(cust.id, docs);
    return docs.map((d) => ({
      docId: d.id,
      saleId: d.id,
      ...(d.data() as Omit<ExtendedSaleRecord, 'saleId' | 'docId'>),
    }));
  }

  async function handleSyncCustomerStats(cust: CustomerRecord, bills: ExtendedSaleRecord[]) {
    const cachedDocs = billDocsCacheRef.current.get(cust.id);
    const synced = await syncCustomerStatsFromBills(cust, cachedDocs || bills);
    if (synced) {
      setCustomers((prev) => [...prev]);
    }
    return synced;
  }

  async function handleLoadInventory(): Promise<InventoryItemRecord[]> {
    if (invCacheRef.current) return invCacheRef.current;
    const db = getFirebaseDb();
    const snap = await getDocs(collection(db, 'shops', cfg.SHOP_ID, 'inventory'));
    const loaded = snap.docs
      .map((d) => ({ id: d.id, ...(d.data() as Omit<InventoryItemRecord, 'id'>) }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    invCacheRef.current = loaded;
    return loaded;
  }

  async function handleSaveAmendedSale(
    saleDocId: string,
    payload: AmendSalePayload,
  ): Promise<ExtendedSaleRecord> {
    const { originalSale, items, subtotal, discount, total } = payload;
    const { cogs, gross_profit, profit_margin_pct } = calculateSaleFinancials(items, total);

    const originalTotal = originalSale.originalTotal ?? originalSale.total;
    let newSplit = originalSale.payment_split || null;
    if (String(originalSale.payment_mode || '').toLowerCase() === 'split' && newSplit) {
      const b = getSalePaymentBreakdown({ ...originalSale, total });
      newSplit = { cash: b.cash, upi: b.upi, card: b.card };
    }

    const editedBy = getFirebaseAuth().currentUser?.email ?? '';
    const db = getFirebaseDb();
    const saleRef = doc(db, 'shops', cfg.SHOP_ID, 'sales', saleDocId);

    await updateDoc(saleRef, {
      items,
      subtotal,
      discount,
      total,
      cogs,
      gross_profit,
      profit_margin_pct,
      editedAt: serverTimestamp(),
      editedBy,
      originalTotal,
      amendedTotal: total,
      ...(newSplit ? { payment_split: newSplit } : {}),
    });

    if (total !== (originalSale.total || 0) && (originalSale.customer_id || originalSale.customer_phone)) {
      adjustCustomerBilledTotal({
        customerId: originalSale.customer_id || null,
        phone: originalSale.customer_phone || null,
        delta: total - (originalSale.total || 0),
      }).catch(() => {});
    }

    const updatedRecord: ExtendedSaleRecord = {
      ...originalSale,
      items,
      subtotal,
      discount,
      total,
      cogs,
      gross_profit,
      profit_margin_pct,
      editedBy,
      originalTotal,
      amendedTotal: total,
      editedAt: { toDate: () => new Date() },
      ...(newSplit ? { payment_split: newSplit } : {}),
    };

    setSales((prev) =>
      prev.map((s) => ((s.docId || s.saleId) === saleDocId ? updatedRecord : s)),
    );
    toast.success('Bill amended.');
    return updatedRecord;
  }

  function handleTabChange(next: ReportsTabKey) {
    if (next === 'sales') navigate('/reports');
    else if (next === 'customers') navigate('/reports/customers');
    else if (next === 'batches') navigate('/reports/batches');
  }

  async function handleSettleKaatha(
    saleDocId: string,
    payload: SettleKaathaPayload,
  ): Promise<ExtendedSaleRecord> {
    const db = getFirebaseDb();
    const auth = getFirebaseAuth();
    const result = computeSettlementUpdate(
      payload.sale,
      payload.amount,
      payload.mode,
      payload.note,
      auth.currentUser?.email ?? null,
    );

    await updateDoc(doc(db, 'shops', cfg.SHOP_ID, 'sales', saleDocId), {
      amount_paid: result.amountPaid,
      amount_due: result.amountDue,
      payment_status: result.paymentStatus,
      payment_split: result.paymentSplit,
      settlements: result.settlements,
    });

    const updatedSale: ExtendedSaleRecord = {
      ...payload.sale,
      amount_paid: result.amountPaid,
      amount_due: result.amountDue,
      payment_status: result.paymentStatus,
      payment_split: result.paymentSplit,
      settlements: result.settlements,
    };

    setSales((prev) =>
      prev.map((s) => ((s.docId || s.saleId) === saleDocId ? updatedSale : s)),
    );

    toast.success(
      result.paymentStatus === 'paid'
        ? `Kaatha bill ${payload.sale.saleId} fully settled`
        : `Settlement recorded for ${payload.sale.saleId}`,
    );
    return updatedSale;
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Sales Reports</h1>
      <ReportsWorkspace
        sales={sales}
        canViewCostPrice={canViewCostPrice}
        canExport={canExport}
        canSearchPhone={canSearchPhone}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        onOpenReceipt={(id) => navigate(`/receipt/${encodeURIComponent(id)}`)}
        onExport={handleExport}
        activeTab={activeTab}
        onTabChange={handleTabChange}
        canViewSales={canViewSales}
        canViewCustomers={canViewCustomers}
        canManageBatches={canManageBatches}
        canAmendSales={canAmendSales}
        canViewInventory={canViewInventory}
        batches={batches}
        batchesLoading={batchesLoading}
        batchesError={batchesError}
        customers={customers}
        customersLoading={customersLoading}
        customersError={customersError}
        initialCustomerKey={initialCustomerKey}
        salesLoading={salesLoading}
        salesError={salesError}
        hasMoreSales={hasMoreSales}
        loadingMoreSales={loadingMoreSales}
        onLoadMoreSales={() => void handleLoadMoreSales()}
        onSalesQueryChange={handleSalesQueryChange}
        onLoadCustomerBills={handleLoadCustomerBills}
        onSyncCustomerStats={handleSyncCustomerStats}
        onNavigateCustomer={(id) => navigate(id ? `/customers/${encodeURIComponent(id)}` : '/customers')}
        onResolveCustomerId={resolveCustomerIdByPhone}
        onOpenInventoryBatches={() => navigate('/inventory/batches')}
        onLoadInventory={handleLoadInventory}
        onSaveAmendedSale={handleSaveAmendedSale}
        onSettleKaatha={handleSettleKaatha}
      />
    </div>
  );
}
