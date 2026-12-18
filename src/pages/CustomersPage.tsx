import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import {
  createCustomer,
  deleteCustomer,
  ensureAllCustomersBackfilled,
  getCustomerBills,
  getCustomerById,
  listCustomers,
  normalizePhoneDigits,
  syncCustomerStatsFromBills,
  updateCustomer,
  type CustomerInput,
  type CustomerRecord,
} from '@/lib/customers';
import type { RBACContext } from '@/lib/rbac';
import { CustomerDetailView, type CustomerBillRow } from '@/components/customers/CustomerDetailView';
import { CustomersWorkspace } from '@/components/customers/CustomersWorkspace';

export function CustomersPage({ rbac }: { rbac?: RBACContext }) {
  const { customerId } = useParams<{ customerId?: string }>();
  const navigate = useNavigate();
  const cfg = getShopConfigSync();
  const isOwner = rbac?.role === 'owner';

  const [customers, setCustomers] = useState<CustomerRecord[]>([]);
  const [listLoading, setListLoading] = useState(false);

  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [bills, setBills] = useState<CustomerBillRow[]>([]);
  const [billsLoading, setBillsLoading] = useState(false);
  const [billsError, setBillsError] = useState<string | null>(null);

  // Load customer directory when on /customers
  useEffect(() => {
    if (customerId) return;
    let cancelled = false;
    setListLoading(true);
    listCustomers()
      .then((loaded) => {
        if (cancelled) return;
        setCustomers(loaded);
        setListLoading(false);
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
          setListLoading(false);
          toast.error('Failed to load customers');
        }
      });
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  // Load customer detail & bills when on /customers/:customerId
  useEffect(() => {
    if (!customerId) {
      setSelectedCustomer(null);
      setBills([]);
      setDetailError(null);
      setBillsError(null);
      return;
    }

    const decodedId = decodeURIComponent(customerId);
    let cancelled = false;

    async function loadDetail() {
      setDetailLoading(true);
      setDetailError(null);
      setBills([]);
      setBillsError(null);

      let cust: CustomerRecord | null = null;
      try {
        cust = await getCustomerById(decodedId);
        if (!cust) {
          const all = await listCustomers();
          const digits = normalizePhoneDigits(decodedId);
          cust =
            all.find(
              (c) =>
                c.id === decodedId ||
                c.phone === decodedId ||
                (digits && normalizePhoneDigits(c.phone) === digits),
            ) || null;
        }
      } catch {
        if (!cancelled) {
          setDetailError('Failed to load customer details.');
          setDetailLoading(false);
        }
        return;
      }

      if (cancelled) return;
      setSelectedCustomer(cust);
      setDetailLoading(false);
      if (!cust) return;

      setBillsLoading(true);
      try {
        const docs = await getCustomerBills(cust);
        if (cancelled) return;
        const rows: CustomerBillRow[] = docs.map((d) => {
          const data = d.data() as Record<string, unknown>;
          return {
            id: d.id,
            saleId: String(data.saleId || data.sale_id || d.id),
            total: Number(data.total || 0),
            timestamp: data.timestamp ?? null,
          };
        });
        setBills(rows);
        setBillsLoading(false);

        if (!cust.salesCount && docs.length > 0) {
          const sum = rows.reduce((acc, r) => acc + r.total, 0);
          const latestTs = rows[0]?.timestamp ?? null;
          setSelectedCustomer((prev) =>
            prev && prev.id === cust.id
              ? {
                  ...prev,
                  salesCount: rows.length,
                  totalBilled: sum,
                  lastSaleAt: prev.lastSaleAt || latestTs,
                }
              : prev,
          );
          syncCustomerStatsFromBills(cust, docs).catch(() => {});
        }
      } catch {
        if (!cancelled) {
          setBillsError('Could not load bills.');
          setBillsLoading(false);
        }
      }
    }

    void loadDetail();
    return () => {
      cancelled = true;
    };
  }, [customerId]);

  async function handleCreate(input: CustomerInput) {
    const created = await createCustomer(input);
    setCustomers((prev) => [created, ...prev]);
    toast.success(`Added ${created.name || created.phone}`);
  }

  async function handleUpdate(input: CustomerInput) {
    if (!selectedCustomer) return;
    await updateCustomer(selectedCustomer.id, input, selectedCustomer.phone);
    const updated: CustomerRecord = {
      ...selectedCustomer,
      name: input.name ?? selectedCustomer.name,
      phone: input.phone ?? selectedCustomer.phone,
      email: input.email ?? '',
      gstin: (input.gstin ?? '').toUpperCase(),
      note: input.note ?? '',
    };
    setSelectedCustomer(updated);
    setCustomers((prev) => prev.map((c) => (c.id === updated.id ? updated : c)));
    toast.success('Customer updated.');
  }

  async function handleDelete() {
    if (!selectedCustomer) return;
    await deleteCustomer(selectedCustomer.id, selectedCustomer.phone);
    setCustomers((prev) => prev.filter((c) => c.id !== selectedCustomer.id));
    toast.success('Customer deleted.');
    navigate('/customers');
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Customers</h1>
      {customerId ? (
        <CustomerDetailView
          customer={selectedCustomer}
          loading={detailLoading}
          error={detailError}
          bills={bills}
          billsLoading={billsLoading}
          billsError={billsError}
          isOwner={isOwner}
          currency={cfg.CURRENCY}
          locale={cfg.LOCALE}
          onBack={() => navigate('/customers')}
          onUpdateCustomer={handleUpdate}
          onDeleteCustomer={handleDelete}
          onOpenBill={(saleId) => navigate(`/receipt/${encodeURIComponent(saleId)}`)}
        />
      ) : (
        <CustomersWorkspace
          customers={customers}
          loading={listLoading}
          currency={cfg.CURRENCY}
          locale={cfg.LOCALE}
          onCreateCustomer={handleCreate}
          onSelectCustomer={(c) => navigate(`/customers/${encodeURIComponent(c.id)}`)}
        />
      )}
    </div>
  );
}
