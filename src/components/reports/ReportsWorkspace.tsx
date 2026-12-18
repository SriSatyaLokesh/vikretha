import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { Download, Search } from 'lucide-react';
import type { ExportableSaleRecord } from '@/lib/export-xlsx';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { DataTable } from '@/components/common/DataTable';

export interface ReportsWorkspaceProps {
  sales: ExportableSaleRecord[];
  canViewCostPrice: boolean;
  canExport: boolean;
  canSearchPhone?: boolean;
  currency: string;
  locale: string;
  onOpenReceipt: (saleId: string) => void;
  onExport: (filtered: ExportableSaleRecord[]) => Promise<void> | void;
}

export function ReportsWorkspace({
  sales,
  canViewCostPrice,
  canExport,
  canSearchPhone = false,
  currency,
  locale,
  onOpenReceipt,
  onExport,
}: ReportsWorkspaceProps) {
  const [search, setSearch] = useState('');
  const [payFilter, setPayFilter] = useState<'all' | 'cash' | 'upi' | 'card' | 'split'>('all');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return sales.filter((s) => {
      if (payFilter !== 'all' && (s.payment_mode || 'cash') !== payFilter) return false;
      if (!q) return true;
      return (
        s.saleId.toLowerCase().includes(q) ||
        String(s.customer_name || '').toLowerCase().includes(q) ||
        (canSearchPhone && String(s.customer_phone || '').toLowerCase().includes(q))
      );
    });
  }, [sales, search, payFilter, canSearchPhone]);

  const columns = useMemo<ColumnDef<ExportableSaleRecord, unknown>[]>(() => {
    const cols: ColumnDef<ExportableSaleRecord, unknown>[] = [
      { accessorKey: 'saleId', header: 'Bill ID' },
      {
        id: 'customer',
        header: 'Customer',
        cell: ({ row }) => row.original.customer_name || 'Walk-in',
      },
      {
        accessorKey: 'payment_mode',
        header: 'Payment',
        cell: ({ row }) => (
          <Badge variant="info">{(row.original.payment_mode || 'cash').toUpperCase()}</Badge>
        ),
      },
      {
        accessorKey: 'total',
        header: 'Total',
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold">
            {formatCurrency(row.original.total, currency, locale)}
          </span>
        ),
      },
    ];

    if (canViewCostPrice) {
      cols.push({
        accessorKey: 'gross_profit',
        header: 'Profit',
        cell: ({ row }) => (
          <span className="tabular-nums text-status-success-fg">
            {formatCurrency(Number(row.original.gross_profit || 0), currency, locale)}
          </span>
        ),
      });
    }

    return cols;
  }, [canViewCostPrice, currency, locale]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search sales reports"
            placeholder="Search bill ID or customer..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={payFilter}
            onValueChange={(v) => {
              if (v) setPayFilter(v as typeof payFilter);
            }}
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            <ToggleGroupItem value="cash">Cash</ToggleGroupItem>
            <ToggleGroupItem value="upi">UPI</ToggleGroupItem>
            <ToggleGroupItem value="card">Card</ToggleGroupItem>
            <ToggleGroupItem value="split">Split</ToggleGroupItem>
          </ToggleGroup>

          {canExport && (
            <Button type="button" variant="outline" onClick={() => void onExport(filtered)}>
              <Download className="size-4" />
              Export Excel
            </Button>
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        emptyTitle="No sales match these filters"
        onRowClick={(s) => onOpenReceipt(s.saleId)}
        mobileCardRenderer={(s) => (
          <button
            type="button"
            onClick={() => onOpenReceipt(s.saleId)}
            className="flex w-full items-center justify-between rounded-xl border border-border bg-card p-3.5 text-left"
          >
            <div>
              <p className="font-semibold">{s.saleId}</p>
              <p className="text-xs text-muted-foreground">{s.customer_name || 'Walk-in'}</p>
            </div>
            <span className="tabular-nums font-semibold">
              {formatCurrency(s.total, currency, locale)}
            </span>
          </button>
        )}
      />
    </div>
  );
}
