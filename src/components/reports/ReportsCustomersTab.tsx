import { useEffect, useMemo, useRef, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ArrowRight, Search } from 'lucide-react';
import { normalizePhoneDigits, type CustomerRecord } from '@/lib/customers';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { DataTable } from '@/components/common/DataTable';
import { EmptyState } from '@/components/common/EmptyState';
import { InfoPopoverButton } from './InfoPopoverButton';
import {
  formatShortDate,
  formatShortDateTime,
  getSaleDisplayId,
  getSaleDocId,
  getTimestampSeconds,
  type ExtendedSaleRecord,
} from './report-helpers';

export type ReportsCustomerSortKey = 'billed_desc' | 'sales_desc' | 'recent' | 'name_asc';

export interface ReportsCustomersTabProps {
  customers: CustomerRecord[];
  loading: boolean;
  error: string | null;
  currency: string;
  locale: string;
  initialCustomerKey?: string | null;
  onLoadCustomerBills: (customer: CustomerRecord) => Promise<ExtendedSaleRecord[]>;
  onSyncCustomerStats?: (
    customer: CustomerRecord,
    bills: ExtendedSaleRecord[],
  ) => Promise<{ salesCount: number; totalBilled: number } | null>;
  onEditCustomer: (customerId: string) => void;
  onSelectBill: (bill: ExtendedSaleRecord) => void;
}

export function ReportsCustomersTab({
  customers,
  loading,
  error,
  currency,
  locale,
  initialCustomerKey = null,
  onLoadCustomerBills,
  onSyncCustomerStats,
  onEditCustomer,
  onSelectBill,
}: ReportsCustomersTabProps) {
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<ReportsCustomerSortKey>('billed_desc');
  const [selectedCustomer, setSelectedCustomer] = useState<CustomerRecord | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [bills, setBills] = useState<ExtendedSaleRecord[]>([]);
  const [billsLoading, setBillsLoading] = useState(false);
  const [billsError, setBillsError] = useState<string | null>(null);
  const deepLinkOpenedRef = useRef<string | null>(null);

  // Deep link /reports/customers/:customerId
  useEffect(() => {
    if (!initialCustomerKey || customers.length === 0) return;
    if (deepLinkOpenedRef.current === initialCustomerKey) return;
    const key = initialCustomerKey;
    const digits = normalizePhoneDigits(key);
    const match = customers.find(
      (c) =>
        c.id === key ||
        c.phone === key ||
        (digits && normalizePhoneDigits(c.phone) === digits),
    );
    if (match) {
      deepLinkOpenedRef.current = initialCustomerKey;
      void openCustomerSheet(match);
    }
  }, [initialCustomerKey, customers]);

  async function openCustomerSheet(cust: CustomerRecord) {
    setSelectedCustomer(cust);
    setSheetOpen(true);
    setBills([]);
    setBillsError(null);
    setBillsLoading(true);
    try {
      const loaded = await onLoadCustomerBills(cust);
      setBills(loaded);
      setBillsLoading(false);
      if (!cust.salesCount && loaded.length > 0) {
        const sum = loaded.reduce((s, b) => s + Number(b.total || 0), 0);
        const latestTs = loaded[0]?.timestamp ?? null;
        setSelectedCustomer((prev) =>
          prev && prev.id === cust.id
            ? {
                ...prev,
                salesCount: loaded.length,
                totalBilled: sum,
                lastSaleAt: prev.lastSaleAt || latestTs,
              }
            : prev,
        );
        if (onSyncCustomerStats) {
          onSyncCustomerStats(cust, loaded).catch(() => {});
        }
      }
    } catch {
      setBillsError('Error loading bills.');
      setBillsLoading(false);
    }
  }

  const summary = useMemo(() => {
    const totalCust = customers.length;
    const totalBilled = customers.reduce((s, c) => s + Number(c.totalBilled || 0), 0);
    const totalSales = customers.reduce((s, c) => s + Number(c.salesCount || 0), 0);
    const repeatCust = customers.filter((c) => Number(c.salesCount || 0) >= 2).length;
    const avgSpend = totalCust > 0 ? totalBilled / totalCust : 0;
    return { totalCust, totalBilled, totalSales, repeatCust, avgSpend };
  }, [customers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = search.replace(/\D/g, '');
    const list = q
      ? customers.filter((c) => {
          const nameMatch = (c.name || '').toLowerCase().includes(q);
          const emailMatch = (c.email || '').toLowerCase().includes(q);
          const gstinMatch = (c.gstin || '').toLowerCase().includes(q);
          const rawPhoneMatch = (c.phone || '').toLowerCase().includes(q);
          const phoneMatch = Boolean(digits && normalizePhoneDigits(c.phone || c.id).includes(digits));
          return nameMatch || emailMatch || gstinMatch || rawPhoneMatch || phoneMatch;
        })
      : customers;

    return [...list].sort((a, b) => {
      if (sort === 'sales_desc') return (b.salesCount || 0) - (a.salesCount || 0);
      if (sort === 'recent') return getTimestampSeconds(b.lastSaleAt) - getTimestampSeconds(a.lastSaleAt);
      if (sort === 'name_asc') return (a.name || a.phone || '').localeCompare(b.name || b.phone || '');
      return (b.totalBilled || 0) - (a.totalBilled || 0);
    });
  }, [customers, search, sort]);

  const columns = useMemo<ColumnDef<CustomerRecord, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Customer',
        enableSorting: false,
        cell: ({ row }) => <span className="font-medium">{row.original.name || '—'}</span>,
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
        cell: ({ row }) => <span className="tabular-nums font-semibold">{row.original.salesCount || 0}</span>,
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
        id: 'avgBill',
        header: 'Avg Bill',
        enableSorting: false,
        cell: ({ row }) => {
          const cnt = Number(row.original.salesCount || 0);
          const avg = cnt > 0 ? Number(row.original.totalBilled || 0) / cnt : 0;
          return (
            <span className="tabular-nums text-muted-foreground">
              {formatCurrency(avg, currency, locale)}
            </span>
          );
        },
      },
      {
        id: 'lastSaleAt',
        header: 'Last Sale',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums text-muted-foreground">
            {formatShortDate(row.original.lastSaleAt, locale)}
          </span>
        ),
      },
    ],
    [currency, locale],
  );

  const selectedCount = Number(selectedCustomer?.salesCount || 0);
  const selectedBilled = Number(selectedCustomer?.totalBilled || 0);
  const selectedAvg = selectedCount > 0 ? selectedBilled / selectedCount : 0;

  return (
    <div className="flex flex-col gap-4">
      {/* 5 KPI Summary Pills */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-5">
        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Customers
            </span>
            <InfoPopoverButton
              title="Total Customers"
              description="Total number of customer profiles in the directory."
              formula="Count of customer records"
            />
          </div>
          <strong className="tabular-nums text-lg font-bold">{summary.totalCust}</strong>
        </div>

        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Total Sales
            </span>
            <InfoPopoverButton
              title="Total Customer Sales"
              description="Total number of bills linked to customers."
              formula="Σ(Customer Sales Count)"
            />
          </div>
          <strong className="tabular-nums text-lg font-bold">{summary.totalSales}</strong>
        </div>

        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Total Billed
            </span>
            <InfoPopoverButton
              title="Total Billed"
              description="Total amount billed across all customer profiles."
              formula="Σ(Customer Total Billed)"
            />
          </div>
          <strong className="tabular-nums text-lg font-bold">
            {formatCurrency(summary.totalBilled, currency, locale)}
          </strong>
        </div>

        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Repeat
            </span>
            <InfoPopoverButton
              title="Repeat Customers"
              description="Customers who have made 2 or more purchases."
              formula="Count of customers with Sales ≥ 2"
            />
          </div>
          <strong className="tabular-nums text-lg font-bold">{summary.repeatCust}</strong>
        </div>

        <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              Avg / Customer
            </span>
            <InfoPopoverButton
              title="Average Spend per Customer"
              description="Average lifetime billed amount per customer."
              formula="Total Billed ÷ Total Customers"
            />
          </div>
          <strong className="tabular-nums text-lg font-bold">
            {formatCurrency(summary.avgSpend, currency, locale)}
          </strong>
        </div>
      </div>

      {/* Search & Sort Toolbar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="rpt-cust-phone"
            type="search"
            data-search-focus="true"
            aria-label="Search customers in reports"
            placeholder="Search by name, phone, email, or GSTIN..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>
        <select
          id="rpt-cust-sort"
          aria-label="Sort customer report"
          value={sort}
          onChange={(e) => setSort(e.target.value as ReportsCustomerSortKey)}
          className="min-h-11 rounded-lg border border-input bg-card px-3 py-2 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
        >
          <option value="billed_desc">Highest Billed</option>
          <option value="sales_desc">Most Sales</option>
          <option value="recent">Most Recent</option>
          <option value="name_asc">Name A–Z</option>
        </select>
      </div>

      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : loading ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading customers...
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          emptyTitle="No customers found."
          onRowClick={(cust) => void openCustomerSheet(cust)}
          mobileCardRenderer={(c) => {
            const cnt = Number(c.salesCount || 0);
            const billed = Number(c.totalBilled || 0);
            return (
              <button
                type="button"
                onClick={() => void openCustomerSheet(c)}
                className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-left"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold">{c.name || c.phone || '—'}</p>
                  <p className="text-xs text-muted-foreground">
                    {c.phone || 'No phone'} · {cnt} sales
                  </p>
                </div>
                <span className="shrink-0 tabular-nums text-sm font-semibold">
                  {formatCurrency(billed, currency, locale)}
                </span>
              </button>
            );
          }}
        />
      )}

      {/* Customer Bills Slide-Over Sheet */}
      <Sheet open={sheetOpen} onOpenChange={setSheetOpen}>
        <SheetContent side="right" className="sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{selectedCustomer?.name || 'Customer'}</SheetTitle>
            <SheetDescription>{selectedCustomer?.phone || 'No phone'}</SheetDescription>
          </SheetHeader>

          {selectedCustomer && (
            <>
              <div className="grid grid-cols-2 gap-2.5">
                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold uppercase text-muted-foreground">
                      Sales
                    </span>
                    <InfoPopoverButton
                      title="Customer Sales"
                      description="Total bills recorded for this customer."
                      formula="Count of customer bills"
                    />
                  </div>
                  <strong className="tabular-nums text-base font-bold">{selectedCount}</strong>
                </div>

                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold uppercase text-muted-foreground">
                      Total Billed
                    </span>
                    <InfoPopoverButton
                      title="Customer Total Billed"
                      description="Total amount billed to this customer."
                      formula="Σ(Customer Bill Totals)"
                    />
                  </div>
                  <strong className="tabular-nums text-base font-bold">
                    {formatCurrency(selectedBilled, currency, locale)}
                  </strong>
                </div>

                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[11px] font-semibold uppercase text-muted-foreground">
                      Avg Bill
                    </span>
                    <InfoPopoverButton
                      title="Average Bill"
                      description="Average bill value for this customer."
                      formula="Total Billed ÷ Sales Count"
                    />
                  </div>
                  <strong className="tabular-nums text-base font-bold">
                    {formatCurrency(selectedAvg, currency, locale)}
                  </strong>
                </div>

                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/30 p-3">
                  <span className="text-[11px] font-semibold uppercase text-muted-foreground">
                    Last Sale
                  </span>
                  <strong className="tabular-nums text-base font-bold">
                    {formatShortDate(selectedCustomer.lastSaleAt, locale)}
                  </strong>
                </div>
              </div>

              {(selectedCustomer.email || selectedCustomer.gstin || selectedCustomer.note) && (
                <div className="flex flex-col gap-1 rounded-xl border border-border bg-muted/20 p-3 text-xs">
                  {selectedCustomer.email && (
                    <div>
                      <span className="text-muted-foreground">Email: </span>
                      <span>{selectedCustomer.email}</span>
                    </div>
                  )}
                  {selectedCustomer.gstin && (
                    <div>
                      <span className="text-muted-foreground">GSTIN: </span>
                      <span className="font-mono">{selectedCustomer.gstin}</span>
                    </div>
                  )}
                  {selectedCustomer.note && (
                    <div>
                      <span className="text-muted-foreground">Note: </span>
                      <span>{selectedCustomer.note}</span>
                    </div>
                  )}
                </div>
              )}

              <Button
                type="button"
                size="sm"
                className="w-full"
                onClick={() => {
                  setSheetOpen(false);
                  onEditCustomer(selectedCustomer.id);
                }}
              >
                Edit Customer Info
                <ArrowRight className="size-4" />
              </Button>

              <div className="flex flex-col gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Recent Bills
                </h3>
                {billsLoading ? (
                  <p className="text-sm text-muted-foreground">Loading bills...</p>
                ) : billsError ? (
                  <Alert variant="destructive">
                    <AlertDescription>{billsError}</AlertDescription>
                  </Alert>
                ) : bills.length === 0 ? (
                  <EmptyState title="No bills found" description="This customer has no recorded bills yet." />
                ) : (
                  <div className="flex flex-col divide-y divide-border rounded-xl border border-border">
                    {bills.map((b) => {
                      const docId = getSaleDocId(b);
                      const displayId = getSaleDisplayId(b);
                      return (
                        <div
                          key={docId}
                          role="button"
                          tabIndex={0}
                          onClick={() => {
                            setSheetOpen(false);
                            onSelectBill(b);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              setSheetOpen(false);
                              onSelectBill(b);
                            }
                          }}
                          aria-label={`Bill ${displayId}`}
                          className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-xs transition-colors hover:bg-muted/50 focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          <span className="text-muted-foreground">
                            {formatShortDateTime(b.timestamp, locale)}
                          </span>
                          <span className="font-mono font-medium">{displayId}</span>
                          <span className="tabular-nums font-semibold">
                            {formatCurrency(b.total, currency, locale)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
