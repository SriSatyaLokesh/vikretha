import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Calendar, IndianRupee, Receipt, ShoppingBag, Trash2 } from 'lucide-react';
import { validateCustomerInput, type CustomerInput, type CustomerRecord } from '@/lib/customers';
import { useHotkeys } from '@/lib/shortcuts';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Skeleton } from '@/components/ui/skeleton';
import { EmptyState } from '@/components/common/EmptyState';
import { StatCard } from '@/components/common/StatCard';

export interface CustomerBillRow {
  id: string;
  saleId: string;
  total: number;
  timestamp?: unknown;
}

export interface CustomerDetailViewProps {
  customer: CustomerRecord | null;
  loading?: boolean;
  error?: string | null;
  bills: CustomerBillRow[];
  billsLoading?: boolean;
  billsError?: string | null;
  isOwner: boolean;
  currency: string;
  locale: string;
  onBack: () => void;
  onUpdateCustomer: (data: CustomerInput) => Promise<void>;
  onDeleteCustomer: () => Promise<void>;
  onOpenBill: (saleId: string) => void;
}

function toJsDate(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'object') {
    const obj = ts as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof obj.seconds === 'number') {
      const d = new Date(obj.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

function fmtShortDate(ts: unknown, locale: string): string {
  const d = toJsDate(ts);
  if (!d) return '—';
  return d.toLocaleDateString(locale, { dateStyle: 'short' });
}

function fmtDateTime(ts: unknown, locale: string): string {
  const d = toJsDate(ts);
  if (!d) return '—';
  return d.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

export function CustomerDetailView({
  customer,
  loading = false,
  error = null,
  bills,
  billsLoading = false,
  billsError = null,
  isOwner,
  currency,
  locale,
  onBack,
  onUpdateCustomer,
  onDeleteCustomer,
  onOpenBill,
}: CustomerDetailViewProps) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [gstin, setGstin] = useState('');
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const nameInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!customer) return;
    setName(customer.name || '');
    setPhone(customer.phone || '');
    setEmail(customer.email || '');
    setGstin(customer.gstin || '');
    setNote(customer.note || '');
    setFormErr('');
  }, [customer]);

  useEffect(() => {
    if (customer && !loading) {
      nameInputRef.current?.focus();
    }
  }, [customer?.id, loading]);

  async function submitChanges() {
    if (!customer || saving) return;
    const res = validateCustomerInput({ name, phone, email, gstin, note }, { requirePhone: true });
    if (!res.valid || !res.cleaned) {
      setFormErr(res.error || 'Invalid customer details');
      return;
    }
    setSaving(true);
    setFormErr('');
    try {
      await onUpdateCustomer(res.cleaned);
    } catch (e) {
      setFormErr((e as Error).message || 'Could not update customer.');
    } finally {
      setSaving(false);
    }
  }

  useHotkeys([
    {
      key: 'Enter',
      ctrlOrMeta: true,
      allowInInput: true,
      enabled: Boolean(customer) && !saving && !deleteOpen,
      handler: () => {
        if (formRef.current) {
          formRef.current.requestSubmit();
        } else {
          void submitChanges();
        }
      },
    },
  ]);

  if (loading) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="size-4" />
            All Customers
          </Button>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
          <Skeleton className="h-24 w-full rounded-xl" />
        </div>
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="size-4" />
            All Customers
          </Button>
        </div>
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      </div>
    );
  }

  if (!customer) {
    return (
      <div className="flex flex-col gap-4">
        <div>
          <Button type="button" variant="ghost" size="sm" onClick={onBack}>
            <ArrowLeft className="size-4" />
            All Customers
          </Button>
        </div>
        <EmptyState
          title="Customer not found"
          description="This customer profile may have been deleted or the link is invalid."
        />
      </div>
    );
  }

  const salesCount = Number(customer.salesCount || 0);
  const totalBilled = Number(customer.totalBilled || 0);
  const avgBill = salesCount > 0 ? totalBilled / salesCount : 0;
  const displayLabel = customer.name || customer.phone || customer.id;

  return (
    <div className="flex flex-col gap-5">
      <div>
        <Button type="button" variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft className="size-4" />
          All Customers
        </Button>
      </div>

      {/* 4 Summary Stat Cards */}
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Total Sales" value={String(salesCount)} icon={ShoppingBag} />
        <StatCard
          label="Total Billed"
          value={formatCurrency(totalBilled, currency, locale)}
          icon={IndianRupee}
        />
        <StatCard
          label="Avg Bill"
          value={formatCurrency(avgBill, currency, locale)}
          icon={Receipt}
        />
        <StatCard
          label="Last Sale"
          value={fmtShortDate(customer.lastSaleAt, locale)}
          icon={Calendar}
        />
      </div>

      {/* Editable Customer Information Card */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2 space-y-0">
          <CardTitle>Customer Information</CardTitle>
          <Badge variant="outline" className="font-mono text-xs" title="Unique Customer ID">
            ID: {customer.id}
          </Badge>
        </CardHeader>
        <CardContent>
          <form
            ref={formRef}
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              void submitChanges();
            }}
            onKeyDown={(e) => {
              if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                e.preventDefault();
                void submitChanges();
              }
            }}
            className="flex flex-col gap-4"
          >
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-edit-name">Customer Name</Label>
                <Input
                  ref={nameInputRef}
                  id="cust-edit-name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Customer name"
                  autoComplete="name"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-edit-phone">
                  Phone Number <span className="text-destructive" aria-hidden="true">*</span>
                </Label>
                <Input
                  id="cust-edit-phone"
                  type="tel"
                  required
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="10-digit mobile or +91..."
                  autoComplete="tel"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-edit-email">Email</Label>
                <Input
                  id="cust-edit-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="customer@example.com"
                  autoComplete="email"
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="cust-edit-gstin">GSTIN</Label>
                <Input
                  id="cust-edit-gstin"
                  value={gstin}
                  maxLength={15}
                  onChange={(e) => setGstin(e.target.value.toUpperCase())}
                  placeholder="15-character GSTIN"
                  className="uppercase"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="cust-edit-note">Note</Label>
              <textarea
                id="cust-edit-note"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Optional customer notes..."
                className="flex min-h-20 w-full rounded-lg border border-input bg-card px-3 py-2 text-sm text-card-foreground placeholder:text-muted-foreground transition-colors focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50"
              />
            </div>

            {formErr && (
              <Alert variant="destructive">
                <AlertDescription>{formErr}</AlertDescription>
              </Alert>
            )}

            <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-between">
              {isOwner ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setDeleteOpen(true)}
                >
                  <Trash2 className="size-4" />
                  Delete Customer
                </Button>
              ) : (
                <span />
              )}
              <Button type="submit" disabled={saving}>
                {saving ? 'Saving...' : 'Save Changes'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Past Bills Card */}
      <Card>
        <CardHeader>
          <CardTitle>Past Bills</CardTitle>
        </CardHeader>
        <CardContent>
          {billsLoading ? (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-12 w-full" />
              <Skeleton className="h-12 w-full" />
            </div>
          ) : billsError ? (
            <Alert variant="destructive">
              <AlertDescription>{billsError}</AlertDescription>
            </Alert>
          ) : bills.length === 0 ? (
            <EmptyState
              title="No bills recorded"
              description="No bills recorded for this customer yet."
            />
          ) : (
            <div className="flex flex-col divide-y divide-border rounded-xl border border-border">
              {bills.map((bill) => (
                <div
                  key={bill.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenBill(bill.id)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onOpenBill(bill.id);
                    }
                  }}
                  aria-label={`Open receipt ${bill.saleId || bill.id}`}
                  className="flex min-h-12 w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-sm transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <span className="text-muted-foreground">{fmtDateTime(bill.timestamp, locale)}</span>
                  <span className="font-mono font-medium">{bill.saleId || bill.id}</span>
                  <span className="tabular-nums font-semibold">
                    {formatCurrency(bill.total, currency, locale)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Accessible Delete Confirmation Dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete customer?</DialogTitle>
            <DialogDescription>
              Delete customer &quot;{displayLabel}&quot;? Past sales will remain in Reports.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setDeleteOpen(false)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                if (deleting) return;
                setDeleting(true);
                try {
                  await onDeleteCustomer();
                  setDeleteOpen(false);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? 'Deleting...' : 'Confirm Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
