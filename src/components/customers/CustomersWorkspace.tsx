import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import { validateCustomerInput, type CustomerInput, type CustomerRecord } from '@/lib/customers';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { DataTable } from '@/components/common/DataTable';

export interface CustomersWorkspaceProps {
  customers: CustomerRecord[];
  currency: string;
  locale: string;
  onCreateCustomer: (data: CustomerInput) => Promise<void>;
  onSelectCustomer: (customer: CustomerRecord) => void;
}

export function CustomersWorkspace({
  customers,
  currency,
  locale,
  onCreateCustomer,
  onSelectCustomer,
}: CustomersWorkspaceProps) {
  const [search, setSearch] = useState('');
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return customers;
    return customers.filter(
      (c) => c.name.toLowerCase().includes(q) || c.phone.toLowerCase().includes(q),
    );
  }, [customers, search]);

  const columns = useMemo<ColumnDef<CustomerRecord, unknown>[]>(
    () => [
      { accessorKey: 'name', header: 'Customer' },
      { accessorKey: 'phone', header: 'Phone' },
      {
        accessorKey: 'salesCount',
        header: 'Bills',
        cell: ({ row }) => <span className="tabular-nums">{row.original.salesCount}</span>,
      },
      {
        accessorKey: 'totalBilled',
        header: 'Total Billed',
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold">
            {formatCurrency(row.original.totalBilled, currency, locale)}
          </span>
        ),
      },
    ],
    [currency, locale],
  );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search customers"
            placeholder="Search by name or phone..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <Button
          type="button"
          onClick={() => {
            setName('');
            setPhone('');
            setEmail('');
            setGstin('');
            setErr('');
            setOpen(true);
          }}
        >
          <Plus className="size-4" />
          Add Customer
        </Button>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        emptyTitle="No customers yet"
        emptyDescription="Customers added manually or during billing will appear here."
        onRowClick={onSelectCustomer}
        mobileCardRenderer={(c) => (
          <button
            type="button"
            onClick={() => onSelectCustomer(c)}
            className="flex w-full items-center justify-between rounded-xl border border-border bg-card p-3.5 text-left"
          >
            <div>
              <p className="font-semibold">{c.name || c.phone}</p>
              <p className="text-xs text-muted-foreground">{c.phone}</p>
            </div>
            <span className="tabular-nums text-sm font-semibold">
              {formatCurrency(c.totalBilled, currency, locale)}
            </span>
          </button>
        )}
      />

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Customer</DialogTitle>
            <DialogDescription>Save customer contact details for quick POS lookup.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-name">Name</Label>
              <Input id="cust-name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-phone">Phone</Label>
              <Input id="cust-phone" value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-email">Email (Optional)</Label>
              <Input id="cust-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-gstin">GSTIN (Optional)</Label>
              <Input id="cust-gstin" value={gstin} onChange={(e) => setGstin(e.target.value)} />
            </div>
            {err && (
              <Alert variant="destructive">
                <AlertDescription>{err}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              disabled={saving}
              onClick={async () => {
                if (saving) return;
                const res = validateCustomerInput({ name, phone, email, gstin });
                if (!res.valid || !res.cleaned) {
                  setErr(res.error || 'Invalid customer details');
                  return;
                }
                setSaving(true);
                setErr('');
                try {
                  await onCreateCustomer(res.cleaned);
                  setOpen(false);
                } catch (e) {
                  setErr((e as Error).message || 'Could not save customer.');
                } finally {
                  setSaving(false);
                }
              }}
            >
              {saving ? 'Saving...' : 'Save Customer'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
