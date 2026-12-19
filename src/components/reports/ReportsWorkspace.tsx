import { useEffect, useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronRight, Download, Pencil, Search, SlidersHorizontal, X } from 'lucide-react';
import type { InventoryItemRecord, PurchaseBatchRecord } from '@/lib/costing';
import type { CustomerRecord } from '@/lib/customers';
import { getSalePaymentBreakdown, type ExportableSaleRecord } from '@/lib/export-xlsx';
import { cn, formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { DataTable } from '@/components/common/DataTable';
import { InfoPopoverButton } from './InfoPopoverButton';
import { ReportsBatchesTab } from './ReportsBatchesTab';
import { ReportsCustomersTab } from './ReportsCustomersTab';
import {
  computeDatePresetRange,
  formatShortDate,
  formatShortTime,
  getSaleBatchIds,
  getSaleCost,
  getSaleDisplayId,
  getSaleDocId,
  getSaleItemCount,
  getSaleProfit,
  getTimestampSeconds,
  toDateObj,
  type DatePresetKey,
  type ExtendedSaleRecord,
} from './report-helpers';
import { SaleDetailSheet, type AmendSalePayload, type SettleKaathaPayload } from './SaleDetailSheet';

export type ReportsTabKey = 'sales' | 'customers' | 'batches';
export type SalesSortKey =
  | 'newest'
  | 'oldest'
  | 'amount_desc'
  | 'amount_asc'
  | 'cost_desc'
  | 'cost_asc'
  | 'profit_desc'
  | 'profit_asc'
  | 'items_desc'
  | 'items_asc';

export interface ReportsQueryFilterState {
  fromDate: string | null;
  toDate: string | null;
  fromTime: string | null;
  toTime: string | null;
  hasAdvancedFilters: boolean;
}

export interface ReportsWorkspaceProps {
  sales: ExtendedSaleRecord[];
  canViewCostPrice: boolean;
  canExport: boolean;
  canSearchPhone?: boolean;
  currency: string;
  locale: string;
  onOpenReceipt: (saleId: string) => void;
  onExport: (filtered: ExportableSaleRecord[]) => Promise<void> | void;
  activeTab?: ReportsTabKey;
  onTabChange?: (tab: ReportsTabKey) => void;
  canViewSales?: boolean;
  canViewCustomers?: boolean;
  canManageBatches?: boolean;
  canAmendSales?: boolean;
  canViewInventory?: boolean;
  batches?: PurchaseBatchRecord[];
  batchesLoading?: boolean;
  batchesError?: string | null;
  customers?: CustomerRecord[];
  customersLoading?: boolean;
  customersError?: string | null;
  initialCustomerKey?: string | null;
  salesLoading?: boolean;
  salesError?: string | null;
  hasMoreSales?: boolean;
  loadingMoreSales?: boolean;
  onLoadMoreSales?: () => void;
  onSalesQueryChange?: (filters: ReportsQueryFilterState) => void;
  onLoadCustomerBills?: (customer: CustomerRecord) => Promise<ExtendedSaleRecord[]>;
  onSyncCustomerStats?: (
    customer: CustomerRecord,
    bills: ExtendedSaleRecord[],
  ) => Promise<{ salesCount: number; totalBilled: number } | null>;
  onNavigateCustomer?: (customerId: string | null) => void;
  onResolveCustomerId?: (phone: string) => Promise<string | null>;
  onOpenInventoryBatches?: () => void;
  onLoadInventory?: () => Promise<InventoryItemRecord[]>;
  onSaveAmendedSale?: (
    saleDocId: string,
    payload: AmendSalePayload,
  ) => Promise<ExtendedSaleRecord | void>;
  onSettleKaatha?: (
    saleDocId: string,
    payload: SettleKaathaPayload,
  ) => Promise<ExtendedSaleRecord | void>;
}

const PRESET_LABELS: Record<DatePresetKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
  last30: 'Last 30 days',
};

const PAY_LABELS: Record<'cash' | 'upi' | 'card' | 'split' | 'kaatha', string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  split: 'Split',
  kaatha: 'Kaatha',
};

const SORT_CHIP_LABELS: Record<string, string> = {
  oldest: 'Oldest first',
  amount_desc: 'Sold ↓',
  amount_asc: 'Sold ↑',
  cost_desc: 'Cost ↓',
  cost_asc: 'Cost ↑',
  profit_desc: 'Profit ↓',
  profit_asc: 'Profit ↑',
  items_desc: 'Items ↓',
  items_asc: 'Items ↑',
};

function parseNumOrNull(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number.parseFloat(raw);
  return Number.isNaN(n) ? null : n;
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
  activeTab: controlledTab,
  onTabChange,
  canViewSales = true,
  canViewCustomers = false,
  canManageBatches = false,
  canAmendSales = false,
  canViewInventory = false,
  batches = [],
  batchesLoading = false,
  batchesError = null,
  customers = [],
  customersLoading = false,
  customersError = null,
  initialCustomerKey = null,
  salesLoading = false,
  salesError = null,
  hasMoreSales = false,
  loadingMoreSales = false,
  onLoadMoreSales,
  onSalesQueryChange,
  onLoadCustomerBills,
  onSyncCustomerStats,
  onNavigateCustomer,
  onResolveCustomerId,
  onOpenInventoryBatches,
  onLoadInventory,
  onSaveAmendedSale,
  onSettleKaatha,
}: ReportsWorkspaceProps) {
  const defaultTab: ReportsTabKey = canViewSales
    ? 'sales'
    : canViewCustomers
      ? 'customers'
      : canManageBatches
        ? 'batches'
        : 'sales';
  const [internalTab, setInternalTab] = useState<ReportsTabKey>(controlledTab ?? defaultTab);
  const currentTab = controlledTab ?? internalTab;

  function handleTabSelect(next: ReportsTabKey) {
    setInternalTab(next);
    onTabChange?.(next);
  }

  // Sales tab state
  const [search, setSearch] = useState('');
  const [filterPanelOpen, setFilterPanelOpen] = useState(false);
  const [customDateOpen, setCustomDateOpen] = useState(false);

  const [payFilter, setPayFilter] = useState<'all' | 'cash' | 'upi' | 'card' | 'split' | 'kaatha'>('all');
  const [batchFilter, setBatchFilter] = useState('all');
  const [profitStatus, setProfitStatus] = useState<'all' | 'profit' | 'loss'>('all');
  const [sortOrder, setSortOrder] = useState<SalesSortKey>('newest');

  const [amtMinRaw, setAmtMinRaw] = useState('');
  const [amtMaxRaw, setAmtMaxRaw] = useState('');
  const [costMinRaw, setCostMinRaw] = useState('');
  const [costMaxRaw, setCostMaxRaw] = useState('');
  const [profitMinRaw, setProfitMinRaw] = useState('');
  const [profitMaxRaw, setProfitMaxRaw] = useState('');

  const [activePreset, setActivePreset] = useState<DatePresetKey | null>(null);
  const [draftFromDate, setDraftFromDate] = useState('');
  const [draftToDate, setDraftToDate] = useState('');
  const [draftFromTime, setDraftFromTime] = useState('');
  const [draftToTime, setDraftToTime] = useState('');
  const [fromDate, setFromDate] = useState<string | null>(null);
  const [toDate, setToDate] = useState<string | null>(null);
  const [fromTime, setFromTime] = useState<string | null>(null);
  const [toTime, setToTime] = useState<string | null>(null);

  const [selectedSale, setSelectedSale] = useState<ExtendedSaleRecord | null>(null);
  const [detailOpen, setDetailOpen] = useState(false);

  const amtMin = parseNumOrNull(amtMinRaw);
  const amtMax = parseNumOrNull(amtMaxRaw);
  const costMin = parseNumOrNull(costMinRaw);
  const costMax = parseNumOrNull(costMaxRaw);
  const profitMin = parseNumOrNull(profitMinRaw);
  const profitMax = parseNumOrNull(profitMaxRaw);

  const hasAdvancedFilters =
    payFilter !== 'all' ||
    batchFilter !== 'all' ||
    amtMin != null ||
    amtMax != null ||
    (canViewCostPrice &&
      (costMin != null ||
        costMax != null ||
        profitMin != null ||
        profitMax != null ||
        profitStatus !== 'all')) ||
    sortOrder !== 'newest';

  useEffect(() => {
    onSalesQueryChange?.({
      fromDate,
      toDate,
      fromTime,
      toTime,
      hasAdvancedFilters,
    });
  }, [fromDate, toDate, fromTime, toTime, hasAdvancedFilters, onSalesQueryChange]);

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string }> = [];
    if (fromDate || toDate) {
      const label = activePreset
        ? PRESET_LABELS[activePreset]
        : fromDate === toDate
          ? fromDate || ''
          : `${fromDate || '…'} – ${toDate || '…'}`;
      chips.push({ key: 'date', label });
    }
    if (payFilter !== 'all') {
      chips.push({ key: 'pay', label: PAY_LABELS[payFilter] });
    }
    if (batchFilter !== 'all') {
      const bObj = batches.find((b) => b.id === batchFilter);
      chips.push({ key: 'batch', label: `Batch: ${bObj?.label || bObj?.batch_id || batchFilter}` });
    }
    if (amtMin != null || amtMax != null) {
      const min = amtMin != null ? `${currency}${amtMin}` : '';
      const max = amtMax != null ? `${currency}${amtMax}` : '';
      chips.push({
        key: 'amt',
        label: `Sold: ${min && max ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`}`,
      });
    }
    if (canViewCostPrice) {
      if (costMin != null || costMax != null) {
        const min = costMin != null ? `${currency}${costMin}` : '';
        const max = costMax != null ? `${currency}${costMax}` : '';
        chips.push({
          key: 'cost',
          label: `Cost: ${min && max ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`}`,
        });
      }
      if (profitMin != null || profitMax != null) {
        const min = profitMin != null ? `${currency}${profitMin}` : '';
        const max = profitMax != null ? `${currency}${profitMax}` : '';
        chips.push({
          key: 'profit',
          label: `Profit: ${min && max ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`}`,
        });
      }
      if (profitStatus !== 'all') {
        chips.push({
          key: 'profitStatus',
          label: profitStatus === 'profit' ? 'Profitable' : 'Loss',
        });
      }
    }
    if (sortOrder !== 'newest') {
      chips.push({ key: 'sort', label: SORT_CHIP_LABELS[sortOrder] || sortOrder });
    }
    return chips;
  }, [
    fromDate,
    toDate,
    activePreset,
    payFilter,
    batchFilter,
    batches,
    amtMin,
    amtMax,
    canViewCostPrice,
    costMin,
    costMax,
    profitMin,
    profitMax,
    profitStatus,
    sortOrder,
    currency,
  ]);

  const activeFilterCount = activeChips.length;

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const selectedBatch = batchFilter !== 'all' ? batches.find((b) => b.id === batchFilter) : null;

    const fromMs =
      !onSalesQueryChange && fromDate
        ? new Date(`${fromDate}T${fromTime || '00:00'}:00`).getTime()
        : null;
    const toMs =
      !onSalesQueryChange && toDate
        ? new Date(`${toDate}T${toTime || '23:59'}:59`).getTime()
        : null;

    const list = sales.filter((s) => {
      if (fromMs != null || toMs != null) {
        const d = toDateObj(s.timestamp);
        if (d) {
          const ms = d.getTime();
          if (fromMs != null && ms < fromMs) return false;
          if (toMs != null && ms > toMs) return false;
        }
      }

      if (payFilter !== 'all') {
        if (String(s.payment_mode || 'cash').trim().toLowerCase() !== payFilter) return false;
      }

      if (batchFilter !== 'all') {
        const ids = getSaleBatchIds(s);
        const matchesBatch =
          ids.has(batchFilter) || Boolean(selectedBatch?.batch_id && ids.has(selectedBatch.batch_id));
        if (!matchesBatch) return false;
      }

      const totalVal = Number(s.total || 0);
      if (amtMin != null && totalVal < amtMin) return false;
      if (amtMax != null && totalVal > amtMax) return false;

      if (canViewCostPrice) {
        const costVal = getSaleCost(s);
        const profitVal = getSaleProfit(s);
        if (costMin != null && costVal < costMin) return false;
        if (costMax != null && costVal > costMax) return false;
        if (profitMin != null && profitVal < profitMin) return false;
        if (profitMax != null && profitVal > profitMax) return false;
        if (profitStatus === 'profit' && profitVal < 0) return false;
        if (profitStatus === 'loss' && profitVal >= 0) return false;
      }

      if (q) {
        const hasItemMatch = (s.items || []).some(
          (item) =>
            (item.barcode && String(item.barcode).toLowerCase().includes(q)) ||
            (item.name && String(item.name).toLowerCase().includes(q)),
        );
        const idMatch =
          String(s.saleId || '').toLowerCase().includes(q) ||
          String(s.sale_id || '').toLowerCase().includes(q) ||
          String(s.docId || '').toLowerCase().includes(q);
        const custMatch = String(s.customer_name || '').toLowerCase().includes(q);
        const noteMatch = String(s.note || '').toLowerCase().includes(q);
        const phoneMatch = canSearchPhone && String(s.customer_phone || '').toLowerCase().includes(q);
        if (!idMatch && !custMatch && !noteMatch && !phoneMatch && !hasItemMatch) return false;
      }

      return true;
    });

    if (sortOrder === 'newest') return list;

    return [...list].sort((a, b) => {
      if (sortOrder === 'oldest') {
        return getTimestampSeconds(a.timestamp) - getTimestampSeconds(b.timestamp);
      }
      if (sortOrder === 'amount_desc') return Number(b.total || 0) - Number(a.total || 0);
      if (sortOrder === 'amount_asc') return Number(a.total || 0) - Number(b.total || 0);
      if (sortOrder === 'cost_desc' && canViewCostPrice) return getSaleCost(b) - getSaleCost(a);
      if (sortOrder === 'cost_asc' && canViewCostPrice) return getSaleCost(a) - getSaleCost(b);
      if (sortOrder === 'profit_desc' && canViewCostPrice) return getSaleProfit(b) - getSaleProfit(a);
      if (sortOrder === 'profit_asc' && canViewCostPrice) return getSaleProfit(a) - getSaleProfit(b);
      if (sortOrder === 'items_desc') return getSaleItemCount(b) - getSaleItemCount(a);
      if (sortOrder === 'items_asc') return getSaleItemCount(a) - getSaleItemCount(b);
      return 0;
    });
  }, [
    sales,
    search,
    payFilter,
    batchFilter,
    batches,
    amtMin,
    amtMax,
    canViewCostPrice,
    costMin,
    costMax,
    profitMin,
    profitMax,
    profitStatus,
    canSearchPhone,
    sortOrder,
    fromDate,
    toDate,
    fromTime,
    toTime,
    onSalesQueryChange,
  ]);

  const stats = useMemo(() => {
    let totalRev = 0;
    let totalCost = 0;
    let totalProfit = 0;
    let cashTotal = 0;
    let upiTotal = 0;
    let cardTotal = 0;
    let kaathaTotal = 0;

    for (const s of filtered) {
      totalRev += +(Number(s.total || 0).toFixed(2));
      if (canViewCostPrice) {
        totalCost += getSaleCost(s);
        totalProfit += getSaleProfit(s);
      }
      const b = getSalePaymentBreakdown(s);
      cashTotal += b.cash;
      upiTotal += b.upi;
      cardTotal += b.card;
      kaathaTotal += b.kaatha;
    }

    totalRev = +totalRev.toFixed(2);
    totalCost = +totalCost.toFixed(2);
    totalProfit = +totalProfit.toFixed(2);
    cashTotal = +cashTotal.toFixed(2);
    upiTotal = +upiTotal.toFixed(2);
    cardTotal = +cardTotal.toFixed(2);
    kaathaTotal = +kaathaTotal.toFixed(2);

    const diff = +(totalRev - (cashTotal + upiTotal + cardTotal + kaathaTotal)).toFixed(2);
    if (Math.abs(diff) > 0) {
      cashTotal = +(cashTotal + diff).toFixed(2);
    }

    const avg = filtered.length > 0 ? totalRev / filtered.length : 0;
    const marginPct = totalRev > 0 ? +((totalProfit / totalRev) * 100).toFixed(1) : 0;

    return {
      totalRev,
      totalCost,
      totalProfit,
      cashTotal,
      upiTotal,
      cardTotal,
      kaathaTotal,
      avg,
      marginPct,
    };
  }, [filtered, canViewCostPrice]);

  const columns = useMemo<ColumnDef<ExtendedSaleRecord, unknown>[]>(() => {
    const cols: ColumnDef<ExtendedSaleRecord, unknown>[] = [
      {
        id: 'timestamp',
        header: 'Date & Time',
        enableSorting: false,
        cell: ({ row }) => {
          const datePart = formatShortDate(row.original.timestamp, locale);
          const timePart = formatShortTime(row.original.timestamp, locale);
          return (
            <div className="flex flex-col">
              <span className="font-medium">{datePart}</span>
              {timePart && <span className="text-xs text-muted-foreground">{timePart}</span>}
            </div>
          );
        },
      },
      {
        id: 'saleId',
        header: 'Sale ID',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="inline-flex items-center gap-1.5 font-mono text-xs sm:text-sm">
            {getSaleDisplayId(row.original)}
            {Boolean(row.original.editedAt) && (
              <span
                title="Amended"
                aria-label="Amended"
                className="inline-flex items-center text-status-warning-fg"
              >
                <Pencil className="size-3" aria-hidden="true" />
              </span>
            )}
            {(row.original.amount_due ?? 0) > 0.009 && (
              <Badge variant="warning" className="px-1.5 py-0 text-[10px] font-sans">
                Kaatha Due
              </Badge>
            )}
          </span>
        ),
      },
      {
        id: 'customer',
        header: 'Customer',
        enableSorting: false,
        cell: ({ row }) =>
          row.original.customer_name || <span className="text-muted-foreground">—</span>,
      },
    ];

    if (canViewCostPrice) {
      cols.push(
        {
          id: 'purchaseCost',
          enableSorting: false,
          header: () => (
            <span className="inline-flex items-center gap-1">
              Purchase Cost
              <InfoPopoverButton
                title="Purchase Cost"
                description="Total purchase price of items sold in this bill."
                formula="Σ(Item Purchase Price × Qty)"
              />
            </span>
          ),
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatCurrency(getSaleCost(row.original), currency, locale)}
            </span>
          ),
        },
        {
          id: 'soldPrice',
          enableSorting: false,
          header: () => (
            <span className="inline-flex items-center gap-1">
              Sold Price
              <InfoPopoverButton
                title="Sold Price"
                description="Final bill total charged to the customer after discounts."
                formula="Subtotal − Discount"
              />
            </span>
          ),
          cell: ({ row }) => (
            <span className="tabular-nums font-semibold">
              {formatCurrency(row.original.total, currency, locale)}
            </span>
          ),
        },
        {
          id: 'gross_profit',
          enableSorting: false,
          header: () => (
            <span className="inline-flex items-center gap-1">
              Profit
              <InfoPopoverButton
                title="Gross Profit"
                description="Profit earned on this bill."
                formula="Sold Price − Purchase Cost"
              />
            </span>
          ),
          cell: ({ row }) => {
            const prof = getSaleProfit(row.original);
            return (
              <span
                className={cn(
                  'tabular-nums font-semibold',
                  prof >= 0 ? 'text-status-success-fg' : 'text-status-danger-fg',
                )}
              >
                {formatCurrency(prof, currency, locale)}
              </span>
            );
          },
        },
      );
    } else {
      cols.push({
        accessorKey: 'total',
        header: 'Amount',
        enableSorting: false,
        cell: ({ row }) => (
          <span className="tabular-nums font-semibold">
            {formatCurrency(row.original.total, currency, locale)}
          </span>
        ),
      });
    }

    return cols;
  }, [canViewCostPrice, currency, locale]);

  function clearAllSalesFilters() {
    setPayFilter('all');
    setBatchFilter('all');
    setProfitStatus('all');
    setSortOrder('newest');
    setAmtMinRaw('');
    setAmtMaxRaw('');
    setCostMinRaw('');
    setCostMaxRaw('');
    setProfitMinRaw('');
    setProfitMaxRaw('');
    setActivePreset(null);
    setDraftFromDate('');
    setDraftToDate('');
    setDraftFromTime('');
    setDraftToTime('');
    setFromDate(null);
    setToDate(null);
    setFromTime(null);
    setToTime(null);
  }

  function handleSelectSale(sale: ExtendedSaleRecord) {
    setSelectedSale(sale);
    setDetailOpen(true);
  }

  const showTabs = canViewCustomers || canManageBatches;

  const salesSection = (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="rpt-search"
            type="search"
            data-search-focus="true"
            aria-label="Search sales reports"
            placeholder="Search bill ID, customer, or item..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            id="rpt-filter-toggle"
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={filterPanelOpen}
            aria-controls="rpt-filter-panel"
            onClick={() => setFilterPanelOpen((prev) => !prev)}
          >
            <SlidersHorizontal className="size-4" />
            Filters
            {activeFilterCount > 0 && (
              <Badge variant="default" className="ml-1 tabular-nums">
                {activeFilterCount}
              </Badge>
            )}
          </Button>

          {canExport && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={filtered.length === 0}
              onClick={() => void onExport(filtered)}
            >
              <Download className="size-4" />
              Export Excel
            </Button>
          )}
        </div>
      </div>

      {/* Active filter chips (shown when filter panel is closed) */}
      {!filterPanelOpen && activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilterPanelOpen(true)}
              title="Tap to open filters"
              className="inline-flex cursor-pointer items-center rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/80"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Collapsible Filter Panel */}
      {filterPanelOpen && (
        <section
          id="rpt-filter-panel"
          aria-label="Sales filters"
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          {/* Payment pills */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
              Payment
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(['all', 'cash', 'upi', 'card', 'split', 'kaatha'] as const).map((mode) => (
                <Button
                  key={mode}
                  type="button"
                  size="sm"
                  variant={payFilter === mode ? 'default' : 'outline'}
                  onClick={() => setPayFilter(mode)}
                >
                  {mode === 'all' ? 'All' : PAY_LABELS[mode]}
                </Button>
              ))}
            </div>
          </div>

          {/* Quick date presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
              Quick date
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(Object.keys(PRESET_LABELS) as DatePresetKey[]).map((preset) => (
                <Button
                  key={preset}
                  type="button"
                  size="sm"
                  variant={activePreset === preset ? 'default' : 'outline'}
                  onClick={() => {
                    const range = computeDatePresetRange(preset);
                    setActivePreset(preset);
                    setDraftFromDate(range.from);
                    setDraftToDate(range.to);
                    setDraftFromTime('');
                    setDraftToTime('');
                    setFromDate(range.from);
                    setToDate(range.to);
                    setFromTime(null);
                    setToTime(null);
                    setCustomDateOpen(false);
                  }}
                >
                  {PRESET_LABELS[preset]}
                </Button>
              ))}
            </div>
          </div>

          {/* Batch & Profit Status */}
          {(canManageBatches || canViewCostPrice) && (
            <div className="flex flex-wrap items-center gap-4">
              {canManageBatches && (
                <div className="flex items-center gap-2">
                  <label
                    htmlFor="rpt-batch-filter"
                    className="text-xs font-semibold uppercase text-muted-foreground"
                  >
                    Batch
                  </label>
                  <select
                    id="rpt-batch-filter"
                    aria-label="Filter by batch"
                    value={batchFilter}
                    onChange={(e) => setBatchFilter(e.target.value || 'all')}
                    className="min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <option value="all">All Batches</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.label || b.batch_id || b.id}
                        {b.date ? ` (${b.date})` : ''}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {canViewCostPrice && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    Profit Status
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {(
                      [
                        { id: 'all', label: 'All' },
                        { id: 'profit', label: 'Profitable' },
                        { id: 'loss', label: 'Loss' },
                      ] as const
                    ).map((opt) => (
                      <Button
                        key={opt.id}
                        type="button"
                        size="sm"
                        variant={profitStatus === opt.id ? 'default' : 'outline'}
                        onClick={() => setProfitStatus(opt.id)}
                      >
                        {opt.label}
                      </Button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Sort + Ranges + Clear */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label
                htmlFor="rpt-sort"
                className="text-xs font-semibold uppercase text-muted-foreground"
              >
                Sort by
              </label>
              <select
                id="rpt-sort"
                aria-label="Sort order"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as SalesSortKey)}
                className="min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                <option value="amount_desc">Sold Price ↓</option>
                <option value="amount_asc">Sold Price ↑</option>
                {canViewCostPrice && (
                  <>
                    <option value="cost_desc">Purchase Cost ↓</option>
                    <option value="cost_asc">Purchase Cost ↑</option>
                    <option value="profit_desc">Profit ↓</option>
                    <option value="profit_asc">Profit ↑</option>
                  </>
                )}
                <option value="items_desc">Items ↓</option>
                <option value="items_asc">Items ↑</option>
              </select>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase text-muted-foreground">
                {canViewCostPrice ? 'Sold Price' : 'Amount'}
              </span>
              <div className="flex items-center gap-1.5">
                <Input
                  type="number"
                  min={0}
                  placeholder="Min"
                  aria-label="Minimum sold price"
                  value={amtMinRaw}
                  onChange={(e) => setAmtMinRaw(e.target.value)}
                  className="min-h-10 w-24 text-xs"
                />
                <span className="text-muted-foreground">–</span>
                <Input
                  type="number"
                  min={0}
                  placeholder="Max"
                  aria-label="Maximum sold price"
                  value={amtMaxRaw}
                  onChange={(e) => setAmtMaxRaw(e.target.value)}
                  className="min-h-10 w-24 text-xs"
                />
              </div>
            </div>

            {canViewCostPrice && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    Purchase Cost
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      placeholder="Min"
                      aria-label="Minimum purchase cost"
                      value={costMinRaw}
                      onChange={(e) => setCostMinRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="number"
                      min={0}
                      placeholder="Max"
                      aria-label="Maximum purchase cost"
                      value={costMaxRaw}
                      onChange={(e) => setCostMaxRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    Profit
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      placeholder="Min"
                      aria-label="Minimum profit"
                      value={profitMinRaw}
                      onChange={(e) => setProfitMinRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="number"
                      placeholder="Max"
                      aria-label="Maximum profit"
                      value={profitMaxRaw}
                      onChange={(e) => setProfitMaxRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                  </div>
                </div>
              </>
            )}

            <Button type="button" variant="ghost" size="sm" onClick={clearAllSalesFilters}>
              <X className="size-3.5" />
              Clear
            </Button>
          </div>

          {/* Custom Date & Time Range */}
          <div className="border-t border-border pt-2">
            <button
              type="button"
              aria-expanded={customDateOpen}
              aria-controls="rpt-custom-date-body"
              onClick={() => setCustomDateOpen((prev) => !prev)}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                className={cn('size-3.5 transition-transform', customDateOpen && 'rotate-90')}
              />
              Custom date range
            </button>

            {customDateOpen && (
              <div id="rpt-custom-date-body" className="mt-2 flex flex-wrap items-end gap-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="rpt-from" className="text-xs text-muted-foreground">
                    From
                  </label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      id="rpt-from"
                      type="date"
                      aria-label="From date"
                      value={draftFromDate}
                      onChange={(e) => setDraftFromDate(e.target.value)}
                      className="min-h-10 w-auto text-xs"
                    />
                    <Input
                      id="rpt-from-time"
                      type="time"
                      aria-label="From time"
                      value={draftFromTime}
                      onChange={(e) => setDraftFromTime(e.target.value)}
                      className="min-h-10 w-auto text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <label htmlFor="rpt-to" className="text-xs text-muted-foreground">
                    To
                  </label>
                  <div className="flex items-center gap-1.5">
                    <Input
                      id="rpt-to"
                      type="date"
                      aria-label="To date"
                      value={draftToDate}
                      onChange={(e) => setDraftToDate(e.target.value)}
                      className="min-h-10 w-auto text-xs"
                    />
                    <Input
                      id="rpt-to-time"
                      type="time"
                      aria-label="To time"
                      value={draftToTime}
                      onChange={(e) => setDraftToTime(e.target.value)}
                      className="min-h-10 w-auto text-xs"
                    />
                  </div>
                </div>

                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setActivePreset(null);
                    setFromDate(draftFromDate || null);
                    setToDate(draftToDate || null);
                    setFromTime(draftFromTime || null);
                    setToTime(draftToTime || null);
                  }}
                >
                  Apply dates
                </Button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Summary Stats Bar */}
      {filtered.length > 0 && (
        <div className="flex flex-wrap gap-2.5" aria-label="Sales summary statistics">
          <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Sales
              </span>
              <InfoPopoverButton
                title="Total Sales"
                description="Total number of bills matching your current filters."
                formula="Count of filtered sales bills"
              />
            </div>
            <strong className="tabular-nums text-sm font-bold">
              {filtered.length} sale{filtered.length !== 1 ? 's' : ''}
            </strong>
          </div>

          {canViewCostPrice && (
            <div className="flex min-w-32 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Purchase Cost
                </span>
                <InfoPopoverButton
                  title="Purchase Cost (COGS)"
                  description="Total purchase cost of the items sold in these bills."
                  formula="Σ(Item Purchase Price × Qty Sold)"
                />
              </div>
              <strong className="tabular-nums text-sm font-bold">
                {formatCurrency(stats.totalCost, currency, locale)}
              </strong>
            </div>
          )}

          <div className="flex min-w-32 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Sold Price
              </span>
              <InfoPopoverButton
                title="Sold Price (Revenue)"
                description="Total final amount billed to customers after discounts."
                formula="Σ(Bill Total)"
              />
            </div>
            <strong className="tabular-nums text-sm font-bold">
              {formatCurrency(stats.totalRev, currency, locale)}
            </strong>
          </div>

          {canViewCostPrice && (
            <div className="flex min-w-36 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Profit
                </span>
                <InfoPopoverButton
                  title="Gross Profit & Margin"
                  description="Profit earned on sold items before shop operating expenses."
                  formula="Sold Price − Purchase Cost | Margin % = (Profit ÷ Sold Price) × 100"
                />
              </div>
              <strong
                className={cn(
                  'tabular-nums text-sm font-bold',
                  stats.totalProfit >= 0 ? 'text-status-success-fg' : 'text-status-danger-fg',
                )}
              >
                {formatCurrency(stats.totalProfit, currency, locale)} ({stats.marginPct}%)
              </strong>
            </div>
          )}

          <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Avg Sale
              </span>
              <InfoPopoverButton
                title="Average Sale"
                description="Average billed value per sale."
                formula="Total Sold Price ÷ Number of Sales"
              />
            </div>
            <strong className="tabular-nums text-sm font-bold">
              {formatCurrency(stats.avg, currency, locale)}
            </strong>
          </div>

          {stats.cashTotal > 0 && (
            <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Cash
                </span>
                <InfoPopoverButton
                  title="Cash Collected"
                  description="Total collected in cash across filtered bills, including split bills."
                  formula="Σ(Cash Portion per Bill)"
                />
              </div>
              <strong className="tabular-nums text-sm font-bold">
                {formatCurrency(stats.cashTotal, currency, locale)}
              </strong>
            </div>
          )}

          {stats.upiTotal > 0 && (
            <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  UPI
                </span>
                <InfoPopoverButton
                  title="UPI Collected"
                  description="Total collected via UPI across filtered bills, including split bills."
                  formula="Σ(UPI Portion per Bill)"
                />
              </div>
              <strong className="tabular-nums text-sm font-bold">
                {formatCurrency(stats.upiTotal, currency, locale)}
              </strong>
            </div>
          )}

          {stats.cardTotal > 0 && (
            <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-border bg-card px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Card
                </span>
                <InfoPopoverButton
                  title="Card Collected"
                  description="Total collected via Card across filtered bills, including split bills."
                  formula="Σ(Card Portion per Bill)"
                />
              </div>
              <strong className="tabular-nums text-sm font-bold">
                {formatCurrency(stats.cardTotal, currency, locale)}
              </strong>
            </div>
          )}

          {stats.kaathaTotal > 0 && (
            <div className="flex min-w-28 flex-col gap-0.5 rounded-xl border border-status-warning-fg/30 bg-status-warning-bg/30 px-3.5 py-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-status-warning-fg">
                  Kaatha Due
                </span>
                <InfoPopoverButton
                  title="Pending Kaatha Balance"
                  description="Unpaid amount remaining on credit / Kaatha sales matching your filters."
                  formula="Σ(Remaining Due per Bill)"
                />
              </div>
              <strong className="tabular-nums text-sm font-bold text-status-warning-fg">
                {formatCurrency(stats.kaathaTotal, currency, locale)}
              </strong>
            </div>
          )}
        </div>
      )}

      {salesError && (
        <Alert variant="destructive">
          <AlertDescription>{salesError}</AlertDescription>
        </Alert>
      )}

      {salesLoading ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading sales...
        </div>
      ) : (
        <DataTable
          columns={columns}
          data={filtered}
          emptyTitle="No sales match these filters"
          onRowClick={handleSelectSale}
          mobileCardRenderer={(s) => (
            <button
              type="button"
              onClick={() => handleSelectSale(s)}
              className="flex w-full items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-left"
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-1.5 font-mono text-sm font-semibold">
                  {getSaleDisplayId(s)}
                  {Boolean(s.editedAt) && (
                    <Pencil className="size-3 text-status-warning-fg" aria-label="Amended" />
                  )}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {s.customer_name || 'Walk-in'} · {formatShortDate(s.timestamp, locale)}
                </p>
              </div>
              <span className="shrink-0 tabular-nums font-semibold">
                {formatCurrency(s.total, currency, locale)}
              </span>
            </button>
          )}
        />
      )}

      {hasMoreSales && onLoadMoreSales && (
        <div className="flex justify-center">
          <Button
            type="button"
            variant="outline"
            disabled={loadingMoreSales}
            onClick={onLoadMoreSales}
          >
            {loadingMoreSales ? 'Loading...' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {showTabs ? (
        <Tabs value={currentTab} onValueChange={(v) => handleTabSelect(v as ReportsTabKey)}>
          <TabsList aria-label="Reports sections">
            {canViewSales && <TabsTrigger value="sales">Sales</TabsTrigger>}
            {canViewCustomers && <TabsTrigger value="customers">Customers</TabsTrigger>}
            {canManageBatches && <TabsTrigger value="batches">Batches</TabsTrigger>}
          </TabsList>

          {canViewSales && <TabsContent value="sales">{salesSection}</TabsContent>}

          {canViewCustomers && (
            <TabsContent value="customers">
              <ReportsCustomersTab
                customers={customers}
                loading={customersLoading}
                error={customersError}
                currency={currency}
                locale={locale}
                initialCustomerKey={initialCustomerKey}
                onLoadCustomerBills={onLoadCustomerBills || (async () => [])}
                onSyncCustomerStats={onSyncCustomerStats}
                onEditCustomer={(id) => onNavigateCustomer?.(id)}
                onSelectBill={(bill) => {
                  setSelectedSale(bill);
                  setDetailOpen(true);
                }}
              />
            </TabsContent>
          )}

          {canManageBatches && (
            <TabsContent value="batches">
              <ReportsBatchesTab
                batches={batches}
                loading={batchesLoading}
                error={batchesError}
                canViewCostPrice={canViewCostPrice}
                canViewInventory={canViewInventory}
                currency={currency}
                locale={locale}
                onOpenInventoryBatches={onOpenInventoryBatches || (() => {})}
              />
            </TabsContent>
          )}
        </Tabs>
      ) : (
        salesSection
      )}

      <SaleDetailSheet
        sale={selectedSale}
        open={detailOpen}
        onOpenChange={setDetailOpen}
        canViewCostPrice={canViewCostPrice}
        canViewCustomers={canViewCustomers}
        canAmendSales={canAmendSales}
        currency={currency}
        locale={locale}
        onOpenReceipt={onOpenReceipt}
        onNavigateCustomer={onNavigateCustomer}
        onResolveCustomerId={onResolveCustomerId}
        onLoadInventory={onLoadInventory}
        onSaveAmendedSale={async (docId, payload) => {
          if (!onSaveAmendedSale) return;
          const updated = await onSaveAmendedSale(docId, payload);
          if (updated) {
            setSelectedSale(updated);
          }
          return updated;
        }}
        onSettleKaatha={
          onSettleKaatha
            ? async (docId, payload) => {
                const updated = await onSettleKaatha(docId, payload);
                if (updated) {
                  setSelectedSale(updated);
                }
                return updated;
              }
            : undefined
        }
      />
    </div>
  );
}
