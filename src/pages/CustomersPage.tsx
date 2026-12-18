import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { getShopConfigSync } from '@/lib/config';
import { createCustomer, listCustomers, type CustomerInput, type CustomerRecord } from '@/lib/customers';
import { CustomersWorkspace } from '@/components/customers/CustomersWorkspace';

export function CustomersPage() {
  const cfg = getShopConfigSync();
  const [customers, setCustomers] = useState<CustomerRecord[]>([]);

  useEffect(() => {
    listCustomers().then(setCustomers).catch(() => {});
  }, []);

  async function handleCreate(input: CustomerInput) {
    const created = await createCustomer(input);
    setCustomers((prev) => [created, ...prev]);
    toast.success(`Added ${created.name || created.phone}`);
  }

  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-2xl font-bold tracking-tight">Customers</h1>
      <CustomersWorkspace
        customers={customers}
        currency={cfg.CURRENCY}
        locale={cfg.LOCALE}
        onCreateCustomer={handleCreate}
        onSelectCustomer={(c) => toast.info(`${c.name || c.phone} — ${c.salesCount} bills`)}
      />
    </div>
  );
}
