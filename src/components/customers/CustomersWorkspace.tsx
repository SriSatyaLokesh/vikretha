import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Plus, Search } from 'lucide-react';
import {
  normalizePhoneDigits,
  validateCustomerInput,
  type CustomerInput,
  type CustomerRecord,
} from '@/lib/customers';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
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
import { DirtyGuardDialog } from '@/components/common/DirtyGuardDialog';

export type CustomerSortKey = 'recent' | 'billed_desc' | 'sales_desc' | 'name_asc';

export interface CustomersWorkspaceProps {
  customers: CustomerRecord[];
  currency: string;
  locale: string;
  onCreateCustomer: (data: CustomerInput) => Promise<void>;
  onSelectCustomer: (customer: CustomerRecord) => void;
  loading?: boolean;
}

function getTimestampSeconds(ts: unknown): number {
  if (!ts) return 0;
  if (ts instanceof Date) return Math.floor(ts.getTime() / 1000);
  if (typeof ts === 'object') {
    const obj = ts as { toDate?: () => Date; seconds?: number };
    if (typeof obj.seconds === 'number') return obj.seconds;
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return Number.isNaN(d.getTime()) ? 0 : Math.floor(d.getTime() / 1000);
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? 0 : Math.floor(d.getTime() / 1000);
  }
  return 0;
}

function formatLastSaleDate(ts: unknown, locale: string): string {
  if (!ts) return '—';
  let d: Date | null = null;
  if (ts instanceof Date) {
    d = ts;
  } else if (typeof ts === 'object') {
    const obj = ts as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') d = obj.toDate();
    else if (typeof obj.seconds === 'number') d = new Date(obj.seconds * 1000);
  } else if (typeof ts === 'string' || typeof ts === 'number') {
    d = new Date(ts);
  }
  if (!d || Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(locale, { dateStyle: 'short' });
}

export function CustomersWorkspace({
  customers,
  currency,
  locale,
  onCreateCustomer,
  onSelectCustomer,
  loading = false,
}: CustomersWorkspaceProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<CustomerSortKey>('recent');
  const [open, setOpen] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [note, setNote] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const isDirty = Boolean(
    !saving && (name.trim() || phone.trim() || email.trim() || gstin.trim() || note.trim()),
  );

  function resetModalFields() {
    setName('');
    setPhone('');
    setEmail('');
    setGstin('');
    setNote('');
    setErr('');
  }

  function handleAttemptClose() {
    if (saving) return;
    if (isDirty) {
      setDirtyConfirmOpen(true);
    } else {
      setOpen(false);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = search.replace(/\D/g, '');

    const out = q
      ? customers.filter((c) => {
          const nameMatch = (c.name || '').toLowerCase().includes(q);
          const emailMatch = (c.email || '').toLowerCase().includes(q);
          const gstinMatch = (c.gstin || '').toLowerCase().includes(q);
          const rawPhoneMatch = (c.phone || '').toLowerCase().includes(q);
          const phoneMatch = Boolean(qDigits && normalizePhoneDigits(c.phone || c.id).includes(qDigits));
          return nameMatch || emailMatch || gstinMatch || rawPhoneMatch || phoneMatch;
        })
      : customers;

    return [...out].sort((a, b) => {
      if (sort === 'billed_desc') return (b.totalBilled || 0) - (a.totalBilled || 0);
      if (sort === 'sales_desc') return (b.salesCount || 0) - (a.salesCount || 0);
      if (sort === 'name_asc') {
        return (a.name || a.phone || '').localeCompare(b.name || b.phone || '');
      }
      const ta = getTimestampSeconds(a.lastSaleAt) || getTimestampSeconds(a.updatedAt);
      const tb = getTimestampSeconds(b.lastSaleAt) || getTimestampSeconds(b.updatedAt);
      return tb - ta;
    });
  }, [customers, search, sort]);

  const columns = useMemo<ColumnDef<CustomerRecord, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Customer',
        enableSorting: false,
        cell: ({ row }) => {
          const c = row.original;
          const subMeta = [c.email, c.gstin].filter(Boolean).join(' · ');
          return (
            <div className="flex flex-col">
              <span className="font-medium text-card-foreground">{c.name || '—'}</span>
              {subMeta && <span className="text-xs text-muted-foreground">{subMeta}</span>}
            </div>
          );
        },
      },
      {
        accessorKey: 'phone',
        header: 'Phone',
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums text-muted-foreground">{row.original.phone || '—'}</span>,
      },
      {
        accessorKey: 'salesCount',
        header: 'Sales',
        enableSorting: false,
        cell: ({ row }) => <span className="tabular-nums">{row.original.salesCount || 0}</span>,
      },
      {
        accessorKey: 'totalBilled',
        header: 'Total Billed',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold">
            {formatCurrency(row.original.totalBilled || 0, currency, locale)}
          </span>
        ),
      },
      {
        id: 'lastSaleAt',
        header: 'Last Sale',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">
            {formatLastSaleDate(row.original.lastSaleAt, locale)}
          </span>
        ),
      },
    ],
    [currency, locale],
  );

  async function handleSaveCustomer() {
    if (saving) return;
    const res = validateCustomerInput({ name, phone, email, gstin, note }, { requirePhone: true });
    if (!res.valid || !res.cleaned) {
      setErr(res.error || 'Invalid customer details');
      return;
    }
    setSaving(true);
    setErr('');
    try {
      await onCreateCustomer(res.cleaned);
      resetModalFields();
      setOpen(false);
    } catch (e) {
      setErr((e as Error).message || 'Could not save customer.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="cust-search"
              type="search"
              data-search-focus="true"
              aria-label="Search customers"
              placeholder="Search by name, phone, email, or GSTIN..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <select
            id="cust-sort"
            aria-label="Sort customers"
            value={sort}
            onChange={(e) => setSort(e.target.value as CustomerSortKey)}
            className="min-h-11 rounded-lg border border-input bg-card px-3 py-2 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
          >
            <option value="recent">Most Recent</option>
            <option value="billed_desc">Highest Billed</option>
            <option value="sales_desc">Most Sales</option>
            <option value="name_asc">Name A–Z</option>
          </select>

          <Badge id="cust-count" variant="secondary" className="tabular-nums">
            {filtered.length} of {customers.length}
          </Badge>
        </div>

        <Button
          type="button"
          data-shortcut-add="true"
          onClick={() => {
            resetModalFields();
            setOpen(true);
          }}
        >
          <Plus className="size-4" />
          Add Customer
        </Button>
      </div>

      {loading ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading customers...
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          emptyTitle={customers.length === 0 ? 'No customers yet' : 'No customers match your search'}
          emptyDescription={
            customers.length === 0
              ? 'Customers added manually or during billing will appear here.'
              : 'Try a different name, phone number, email, or GSTIN.'
          }
          onRowClick={onSelectCustomer}
          mobileCardRenderer={(c) => {
            const subMeta = [c.phone, c.email, c.gstin].filter(Boolean).join(' · ');
            return (
              <button
                type="button"
                onClick={() => onSelectCustomer(c)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-left"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.name || c.phone || '—'}</p>
                  {subMeta && <p className="truncate text-xs text-muted-foreground">{subMeta}</p>}
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {c.salesCount || 0} sales · Last: {formatLastSaleDate(c.lastSaleAt, locale)}
                  </p>
                </div>
                <span className="shrink-0 tabular-nums text-sm font-semibold">
                  {formatCurrency(c.totalBilled || 0, currency, locale)}
                </span>
              </button>
            );
          }}
        />
      )}

      <Dialog
        open={open}
        onOpenChange={(nextOpen) => {
          if (!nextOpen) {
            handleAttemptClose();
          } else {
            setOpen(true);
          }
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Add Customer</DialogTitle>
            <DialogDescription>Save customer contact details for quick POS lookup.</DialogDescription>
          </DialogHeader>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void handleSaveCustomer();
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void handleSaveCustomer();
              }
            }}
            className="flex flex-col gap-3"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-name">Name</Label>
                <Input
                  id="cust-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Rajesh Kumar"
                  autoComplete="name"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-phone">
                  Phone <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <Input
                  id="cust-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile or +91..."
                  autoComplete="tel"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-email">Email (Optional)</Label>
                <Input
                  id="cust-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="customer@example.com"
                  autoComplete="email"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-gstin">GSTIN (Optional)</Label>
                <Input
                  id="cust-gstin"
                  value={gstin}
                  maxLength={15}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="15-character GSTIN"
                  className="uppercase"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-note">Note (Optional)</Label>
              <textarea
                id="cust-note"
                rows={2}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional preferences, delivery notes, etc."
                className="flex min-h-16 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-card-foreground placeholder:text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>

            {err && (
              <Alert variant="destructive">
                <AlertDescription>{err}</AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button type="button" variant="ghost" disabled={saving} onClick={handleAttemptClose}>
                Cancel
              </Button>
              <Button type="submit" data-dialog-primary="true" disabled={saving}>
                {saving ? 'Saving...' : 'Save Customer'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <DirtyGuardDialog
        open={dirtyConfirmOpen}
        onOpenChange={setDirtyConfirmOpen}
        onConfirmDiscard={() => {
          setDirtyConfirmOpen(false);
          resetModalFields();
          setOpen(false);
        }}
      />
    </div>
  );
}
