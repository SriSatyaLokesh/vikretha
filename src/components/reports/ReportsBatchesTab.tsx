import { useMemo, useState } from 'react';
import { ArrowRight, ChevronRight, Search, SlidersHorizontal, X } from 'lucide-react';
import type { PurchaseBatchRecord } from '@/lib/costing';
import { cn, formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { EmptyState } from '@/components/common/EmptyState';
import { InfoPopoverButton } from './InfoPopoverButton';
import { computeDatePresetRange, getBatchMetrics, type DatePresetKey } from './report-helpers';

export type BatchSortKey =
  | 'newest'
  | 'oldest'
  | 'sold_desc'
  | 'sold_asc'
  | 'cost_desc'
  | 'cost_asc'
  | 'profit_desc'
  | 'profit_asc';

export interface ReportsBatchesTabProps {
  batches: PurchaseBatchRecord[];
  loading: boolean;
  error: string | null;
  canViewCostPrice: boolean;
  canViewInventory: boolean;
  currency: string;
  locale: string;
  onOpenInventoryBatches: () => void;
}

const PRESET_LABELS: Record<DatePresetKey, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  week: 'This week',
  month: 'This month',
  last30: 'Last 30 days',
};

const SORT_CHIP_LABELS: Record<string, string> = {
  oldest: 'Oldest first',
  sold_desc: 'Sold ↓',
  sold_asc: 'Sold ↑',
  cost_desc: 'Cost ↓',
  cost_asc: 'Cost ↑',
  profit_desc: 'Profit ↓',
  profit_asc: 'Profit ↑',
};

function parseNumOrNull(raw: string): number | null {
  if (!raw.trim()) return null;
  const n = Number.parseFloat(raw);
  return Number.isNaN(n) ? null : n;
}

export function ReportsBatchesTab({
  batches,
  loading,
  error,
  canViewCostPrice,
  canViewInventory,
  currency,
  locale,
  onOpenInventoryBatches,
}: ReportsBatchesTabProps) {
  const [search, setSearch] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [customDateOpen, setCustomDateOpen] = useState(false);

  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'sold_out'>('all');
  const [activePreset, setActivePreset] = useState<DatePresetKey | null>(null);
  const [draftFrom, setDraftFrom] = useState('');
  const [draftTo, setDraftTo] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [profitStatus, setProfitStatus] = useState<'all' | 'profit' | 'loss'>('all');
  const [sortOrder, setSortOrder] = useState<BatchSortKey>('newest');
  const [soldMinRaw, setSoldMinRaw] = useState('');
  const [soldMaxRaw, setSoldMaxRaw] = useState('');
  const [costMinRaw, setCostMinRaw] = useState('');
  const [costMaxRaw, setCostMaxRaw] = useState('');
  const [profitMinRaw, setProfitMinRaw] = useState('');
  const [profitMaxRaw, setProfitMaxRaw] = useState('');

  const soldMin = parseNumOrNull(soldMinRaw);
  const soldMax = parseNumOrNull(soldMaxRaw);
  const costMin = parseNumOrNull(costMinRaw);
  const costMax = parseNumOrNull(costMaxRaw);
  const profitMin = parseNumOrNull(profitMinRaw);
  const profitMax = parseNumOrNull(profitMaxRaw);

  const activeChips = useMemo(() => {
    const chips: Array<{ key: string; label: string }> = [];
    if (statusFilter !== 'all') {
      chips.push({ key: 'status', label: statusFilter === 'sold_out' ? 'Sold Out' : 'Open' });
    }
    if (fromDate || toDate) {
      const label = activePreset
        ? PRESET_LABELS[activePreset]
        : fromDate === toDate
          ? fromDate
          : `${fromDate || '…'} – ${toDate || '…'}`;
      chips.push({ key: 'date', label });
    }
    if (canViewCostPrice) {
      if (soldMin != null || soldMax != null) {
        const min = soldMin != null ? `${currency}${soldMin}` : '';
        const max = soldMax != null ? `${currency}${soldMax}` : '';
        chips.push({
          key: 'sold',
          label: `Sold: ${min && max ? `${min}–${max}` : min ? `≥${min}` : `≤${max}`}`,
        });
      }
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
    statusFilter,
    fromDate,
    toDate,
    activePreset,
    canViewCostPrice,
    soldMin,
    soldMax,
    costMin,
    costMax,
    profitMin,
    profitMax,
    profitStatus,
    sortOrder,
    currency,
  ]);

  const activeFilterCount = activeChips.length;

  const filteredBatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = batches.filter((b) => {
      if (statusFilter !== 'all') {
        const st = b.status === 'sold_out' ? 'sold_out' : 'open';
        if (st !== statusFilter) return false;
      }
      if (fromDate && (b.date || '') < fromDate) return false;
      if (toDate && (b.date || '') > toDate) return false;

      if (canViewCostPrice) {
        const m = getBatchMetrics(b);
        if (soldMin != null && m.soldPrice < soldMin) return false;
        if (soldMax != null && m.soldPrice > soldMax) return false;
        if (costMin != null && m.soldCost < costMin) return false;
        if (costMax != null && m.soldCost > costMax) return false;
        if (profitMin != null && m.earnedProfit < profitMin) return false;
        if (profitMax != null && m.earnedProfit > profitMax) return false;
        if (profitStatus === 'profit' && m.earnedProfit < 0) return false;
        if (profitStatus === 'loss' && m.earnedProfit >= 0) return false;
      }

      if (q) {
        const label = String(b.label || '').toLowerCase();
        const bid = String(b.batch_id || b.id || '').toLowerCase();
        const itemMatch = (b.items || []).some((it) =>
          String(it.name || '').toLowerCase().includes(q),
        );
        if (!label.includes(q) && !bid.includes(q) && !itemMatch) return false;
      }
      return true;
    });

    if (sortOrder === 'newest') return list;

    return [...list].sort((a, b) => {
      if (sortOrder === 'oldest') {
        return String(a.date || '').localeCompare(String(b.date || ''));
      }
      if (!canViewCostPrice) return 0;
      if (sortOrder === 'sold_desc') return getBatchMetrics(b).soldPrice - getBatchMetrics(a).soldPrice;
      if (sortOrder === 'sold_asc') return getBatchMetrics(a).soldPrice - getBatchMetrics(b).soldPrice;
      if (sortOrder === 'cost_desc') return getBatchMetrics(b).soldCost - getBatchMetrics(a).soldCost;
      if (sortOrder === 'cost_asc') return getBatchMetrics(a).soldCost - getBatchMetrics(b).soldCost;
      if (sortOrder === 'profit_desc')
        return getBatchMetrics(b).earnedProfit - getBatchMetrics(a).earnedProfit;
      if (sortOrder === 'profit_asc')
        return getBatchMetrics(a).earnedProfit - getBatchMetrics(b).earnedProfit;
      return 0;
    });
  }, [
    batches,
    search,
    statusFilter,
    fromDate,
    toDate,
    canViewCostPrice,
    soldMin,
    soldMax,
    costMin,
    costMax,
    profitMin,
    profitMax,
    profitStatus,
    sortOrder,
  ]);

  const summary = useMemo(() => {
    let totalCost = 0;
    let totalSoldCost = 0;
    let totalSoldPrice = 0;
    let totalRealizedProfit = 0;
    let totalProjectedProfit = 0;
    let remainingStockVal = 0;
    let totalQtyAll = 0;
    let soldQtyAll = 0;

    for (const b of filteredBatches) {
      totalQtyAll += Number(b.total_qty || 0);
      soldQtyAll += Number(b.sold_qty || 0);
      if (canViewCostPrice) {
        const m = getBatchMetrics(b);
        totalCost += m.totalCost;
        totalSoldCost += m.soldCost;
        totalSoldPrice += m.soldPrice;
        totalRealizedProfit += m.earnedProfit;
        totalProjectedProfit += m.projectedProfit;
        remainingStockVal += m.remainingCost;
      }
    }

    const earnedMarginPct =
      totalSoldPrice > 0 ? +((totalRealizedProfit / totalSoldPrice) * 100).toFixed(1) : 0;

    return {
      totalCost,
      totalSoldCost,
      totalSoldPrice,
      totalRealizedProfit,
      totalProjectedProfit,
      remainingStockVal,
      totalQtyAll,
      soldQtyAll,
      earnedMarginPct,
    };
  }, [filteredBatches, canViewCostPrice]);

  function handleClearAll() {
    setStatusFilter('all');
    setActivePreset(null);
    setDraftFrom('');
    setDraftTo('');
    setFromDate('');
    setToDate('');
    setProfitStatus('all');
    setSortOrder('newest');
    setSoldMinRaw('');
    setSoldMaxRaw('');
    setCostMinRaw('');
    setCostMaxRaw('');
    setProfitMinRaw('');
    setProfitMaxRaw('');
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Toolbar */}
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative min-w-52 flex-1 sm:max-w-sm">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="rpt-batch-search"
              type="search"
              data-search-focus="true"
              aria-label="Search batches"
              placeholder="Search by batch name, ID or item..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9"
            />
          </div>

          <Button
            type="button"
            variant="outline"
            size="sm"
            aria-expanded={filterOpen}
            aria-controls="rpt-batch-filter-panel"
            onClick={() => setFilterOpen((prev) => !prev)}
          >
            <SlidersHorizontal className="size-4" />
            Filters
            {activeFilterCount > 0 && (
              <Badge variant="default" className="ml-1 tabular-nums">
                {activeFilterCount}
              </Badge>
            )}
          </Button>
        </div>

        {canViewInventory && (
          <Button type="button" size="sm" onClick={onOpenInventoryBatches}>
            Manage in Inventory
            <ArrowRight className="size-4" />
          </Button>
        )}
      </div>

      {/* Active filter chips (when panel is closed) */}
      {!filterOpen && activeChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5" aria-live="polite">
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => setFilterOpen(true)}
              title="Tap to open filters"
              className="inline-flex cursor-pointer items-center rounded-full border border-border bg-muted px-2.5 py-1 text-xs font-medium text-foreground hover:bg-muted/80"
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {/* Collapsible Filter Panel */}
      {filterOpen && (
        <section
          id="rpt-batch-filter-panel"
          aria-label="Batch filters"
          className="flex flex-col gap-3 rounded-xl border border-border bg-card p-4"
        >
          {/* Status */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
              Status
            </span>
            <div className="flex flex-wrap gap-1.5">
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'open', label: 'Open' },
                  { id: 'sold_out', label: 'Sold Out' },
                ] as const
              ).map((opt) => (
                <Button
                  key={opt.id}
                  type="button"
                  size="sm"
                  variant={statusFilter === opt.id ? 'default' : 'outline'}
                  onClick={() => setStatusFilter(opt.id)}
                >
                  {opt.label}
                </Button>
              ))}
            </div>
          </div>

          {/* Quick Date Presets */}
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
                    setDraftFrom(range.from);
                    setDraftTo(range.to);
                    setFromDate(range.from);
                    setToDate(range.to);
                    setCustomDateOpen(false);
                  }}
                >
                  {PRESET_LABELS[preset]}
                </Button>
              ))}
            </div>
          </div>

          {/* Profit Status (cost_price.view) */}
          {canViewCostPrice && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="w-24 shrink-0 text-xs font-semibold uppercase text-muted-foreground">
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

          {/* Sort + Ranges + Clear */}
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <label htmlFor="rpt-batch-sort" className="text-xs font-semibold uppercase text-muted-foreground">
                Sort by
              </label>
              <select
                id="rpt-batch-sort"
                aria-label="Sort batches"
                value={sortOrder}
                onChange={(e) => setSortOrder(e.target.value as BatchSortKey)}
                className="min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
              >
                <option value="newest">Newest first</option>
                <option value="oldest">Oldest first</option>
                {canViewCostPrice && (
                  <>
                    <option value="sold_desc">Sold Price ↓</option>
                    <option value="sold_asc">Sold Price ↑</option>
                    <option value="cost_desc">Sold Cost ↓</option>
                    <option value="cost_asc">Sold Cost ↑</option>
                    <option value="profit_desc">Earned Profit ↓</option>
                    <option value="profit_asc">Earned Profit ↑</option>
                  </>
                )}
              </select>
            </div>

            {canViewCostPrice && (
              <>
                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    Sold Price
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      placeholder="Min"
                      aria-label="Minimum batch sold price"
                      value={soldMinRaw}
                      onChange={(e) => setSoldMinRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="number"
                      min={0}
                      placeholder="Max"
                      aria-label="Maximum batch sold price"
                      value={soldMaxRaw}
                      onChange={(e) => setSoldMaxRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs font-semibold uppercase text-muted-foreground">
                    Sold Cost
                  </span>
                  <div className="flex items-center gap-1.5">
                    <Input
                      type="number"
                      min={0}
                      placeholder="Min"
                      aria-label="Minimum batch sold cost"
                      value={costMinRaw}
                      onChange={(e) => setCostMinRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="number"
                      min={0}
                      placeholder="Max"
                      aria-label="Maximum batch sold cost"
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
                      aria-label="Minimum batch profit"
                      value={profitMinRaw}
                      onChange={(e) => setProfitMinRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                    <span className="text-muted-foreground">–</span>
                    <Input
                      type="number"
                      placeholder="Max"
                      aria-label="Maximum batch profit"
                      value={profitMaxRaw}
                      onChange={(e) => setProfitMaxRaw(e.target.value)}
                      className="min-h-10 w-24 text-xs"
                    />
                  </div>
                </div>
              </>
            )}

            <Button type="button" variant="ghost" size="sm" onClick={handleClearAll}>
              <X className="size-3.5" />
              Clear
            </Button>
          </div>

          {/* Custom Date Range */}
          <div className="border-t border-border pt-2">
            <button
              type="button"
              aria-expanded={customDateOpen}
              aria-controls="rpt-batch-custom-date-body"
              onClick={() => setCustomDateOpen((prev) => !prev)}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground"
            >
              <ChevronRight
                className={cn('size-3.5 transition-transform', customDateOpen && 'rotate-90')}
              />
              Custom date range
            </button>

            {customDateOpen && (
              <div
                id="rpt-batch-custom-date-body"
                className="mt-2 flex flex-wrap items-end gap-2"
              >
                <div className="flex flex-col gap-1">
                  <label htmlFor="rpt-batch-from" className="text-xs text-muted-foreground">
                    From
                  </label>
                  <Input
                    id="rpt-batch-from"
                    type="date"
                    aria-label="Batch from date"
                    value={draftFrom}
                    onChange={(e) => setDraftFrom(e.target.value)}
                    className="min-h-10 w-auto text-xs"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <label htmlFor="rpt-batch-to" className="text-xs text-muted-foreground">
                    To
                  </label>
                  <Input
                    id="rpt-batch-to"
                    type="date"
                    aria-label="Batch to date"
                    value={draftTo}
                    onChange={(e) => setDraftTo(e.target.value)}
                    className="min-h-10 w-auto text-xs"
                  />
                </div>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => {
                    setActivePreset(null);
                    setFromDate(draftFrom);
                    setToDate(draftTo);
                  }}
                >
                  Apply dates
                </Button>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Summary KPIs */}
      {canViewCostPrice ? (
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Total Batch Cost
              </span>
              <InfoPopoverButton
                title="Total Batch Cost"
                description="Total purchase cost of all units bought in the filtered batches."
                formula="Σ(Qty Bought × Unit Cost)"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">
              {formatCurrency(summary.totalCost, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">
              {filteredBatches.length} batch{filteredBatches.length !== 1 ? 'es' : ''}
            </span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Sold Items Cost
              </span>
              <InfoPopoverButton
                title="Purchase Cost of Sold Items"
                description="Purchase cost of only the units sold so far from these batches."
                formula="Σ(Qty Sold × Unit Cost)"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">
              {formatCurrency(summary.totalSoldCost, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">
              {summary.soldQtyAll} unit{summary.soldQtyAll !== 1 ? 's' : ''} sold
            </span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Sold Price
              </span>
              <InfoPopoverButton
                title="Sold Price (Realized Revenue)"
                description="Total revenue received from items sold out of these batches."
                formula="Σ(Effective Unit Sell Price × Qty Sold)"
              />
            </div>
            <strong className="tabular-nums text-base font-bold text-primary">
              {formatCurrency(summary.totalSoldPrice, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">From sold units</span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Earned Profit
              </span>
              <InfoPopoverButton
                title="Earned Profit"
                description="Realized profit from units already sold in these batches."
                formula="Sold Price − Sold Items Cost"
              />
            </div>
            <strong
              className={cn(
                'tabular-nums text-base font-bold',
                summary.totalRealizedProfit >= 0 ? 'text-status-success-fg' : 'text-status-danger-fg',
              )}
            >
              {formatCurrency(summary.totalRealizedProfit, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">{summary.earnedMarginPct}% margin</span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Projected Profit
              </span>
              <InfoPopoverButton
                title="Projected Profit"
                description="Expected profit if 100% of units in these batches sell at purchase-time price."
                formula="Projected Revenue − Total Batch Cost"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">
              {formatCurrency(summary.totalProjectedProfit, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">If 100% sold</span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Remaining Cost
              </span>
              <InfoPopoverButton
                title="Remaining Stock Cost"
                description="Purchase cost value of unsold units still in stock."
                formula="Σ(Qty Left × Unit Cost)"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">
              {formatCurrency(summary.remainingStockVal, currency, locale)}
            </strong>
            <span className="text-xs text-muted-foreground">Unsold stock</span>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2.5 sm:max-w-md">
          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Purchase Batches
              </span>
              <InfoPopoverButton
                title="Purchase Batches"
                description="Total batches matching your current filters."
                formula="Count of filtered batches"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">{filteredBatches.length}</strong>
            <span className="text-xs text-muted-foreground">{summary.totalQtyAll} units bought</span>
          </div>

          <div className="flex flex-col gap-1 rounded-xl border border-border bg-card p-3">
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                Units Sold
              </span>
              <InfoPopoverButton
                title="Units Sold"
                description="Total units sold out of total units bought in filtered batches."
                formula="Σ(Qty Sold) / Σ(Qty Bought)"
              />
            </div>
            <strong className="tabular-nums text-base font-bold">
              {summary.soldQtyAll} / {summary.totalQtyAll}
            </strong>
            <span className="text-xs text-muted-foreground">
              {Math.max(0, summary.totalQtyAll - summary.soldQtyAll)} remaining
            </span>
          </div>
        </div>
      )}

      {/* Batch List */}
      {error ? (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : loading ? (
        <div className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground">
          Loading batches...
        </div>
      ) : filteredBatches.length === 0 ? (
        <EmptyState
          title="No purchase batches match the selected filters"
          description="Use + New Batch in Inventory to record stock purchases."
        />
      ) : (
        <div className="flex flex-col gap-3">
          {filteredBatches.map((b) => {
            const m = getBatchMetrics(b);
            const isSoldOut = b.status === 'sold_out';
            const batchItems = Array.isArray(b.items) ? b.items : [];

            return (
              <details
                key={b.id}
                open
                className="rounded-xl border border-border bg-card p-4 text-card-foreground"
              >
                <summary className="flex cursor-pointer list-none flex-wrap items-center justify-between gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <strong className="text-sm font-semibold">
                      {b.label || b.batch_id || b.id}
                    </strong>
                    {b.date && <span className="text-xs text-muted-foreground">{b.date}</span>}
                    <Badge variant={isSoldOut ? 'success' : 'warning'}>
                      {isSoldOut ? 'Sold Out' : 'Open'}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    {canViewCostPrice && (
                      <>
                        <span>
                          Sold Cost:{' '}
                          <strong className="tabular-nums">
                            {formatCurrency(m.soldCost, currency, locale)}
                          </strong>
                        </span>
                        <span>
                          Sold Price:{' '}
                          <strong className="tabular-nums text-primary">
                            {formatCurrency(m.soldPrice, currency, locale)}
                          </strong>
                        </span>
                        <span>
                          Profit:{' '}
                          <strong
                            className={cn(
                              'tabular-nums',
                              m.earnedProfit >= 0 ? 'text-status-success-fg' : 'text-status-danger-fg',
                            )}
                          >
                            {formatCurrency(m.earnedProfit, currency, locale)}
                          </strong>
                        </span>
                        <span>
                          Total Cost:{' '}
                          <strong className="tabular-nums">
                            {formatCurrency(m.totalCost, currency, locale)}
                          </strong>
                        </span>
                        <span>
                          Proj:{' '}
                          <strong className="tabular-nums">
                            {formatCurrency(m.projectedProfit, currency, locale)}
                          </strong>
                        </span>
                      </>
                    )}
                    <span className="tabular-nums text-muted-foreground">
                      Sold {Number(b.sold_qty || 0)}/{Number(b.total_qty || 0)}
                    </span>
                  </div>
                </summary>

                {canViewInventory && (
                  <div className="mt-2 flex justify-end">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={onOpenInventoryBatches}
                    >
                      Edit in Inventory →
                    </Button>
                  </div>
                )}

                <div className="mt-3 overflow-x-auto">
                  {batchItems.length === 0 ? (
                    <p className="text-xs text-muted-foreground">
                      No items in this batch yet — manage batches in Inventory.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-xs">
                      <thead className="border-b border-border bg-muted/40 text-muted-foreground">
                        <tr>
                          <th className="px-2.5 py-2 text-left font-semibold">Item</th>
                          <th className="px-2.5 py-2 text-right font-semibold">Bought</th>
                          <th className="px-2.5 py-2 text-right font-semibold">Sold</th>
                          <th className="px-2.5 py-2 text-right font-semibold">Left</th>
                          {canViewCostPrice && (
                            <>
                              <th className="px-2.5 py-2 text-right font-semibold">
                                <span className="inline-flex items-center justify-end gap-1">
                                  Unit Cost
                                  <InfoPopoverButton
                                    title="Unit Cost"
                                    description="Purchase price per unit for this batch item."
                                    formula="Batch Item Unit Cost"
                                  />
                                </span>
                              </th>
                              <th className="px-2.5 py-2 text-right font-semibold">
                                <span className="inline-flex items-center justify-end gap-1">
                                  Sold Cost
                                  <InfoPopoverButton
                                    title="Sold Cost"
                                    description="Purchase cost of units sold from this item."
                                    formula="Qty Sold × Unit Cost"
                                  />
                                </span>
                              </th>
                              <th className="px-2.5 py-2 text-right font-semibold">
                                <span className="inline-flex items-center justify-end gap-1">
                                  Sold Price
                                  <InfoPopoverButton
                                    title="Sold Price"
                                    description="Revenue realized from units sold of this item."
                                    formula="Σ(Effective Sell Price × Qty Sold)"
                                  />
                                </span>
                              </th>
                              <th className="px-2.5 py-2 text-right font-semibold">
                                <span className="inline-flex items-center justify-end gap-1">
                                  Profit
                                  <InfoPopoverButton
                                    title="Earned Profit"
                                    description="Profit earned on units sold from this item."
                                    formula="Sold Price − Sold Cost"
                                  />
                                </span>
                              </th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {batchItems.map((it, idx) => {
                          const soldQty = Number(it.qty_sold || 0);
                          const unitCost = Number(it.unit_cost || 0);
                          const rem = Number(
                            it.qty_remaining != null
                              ? it.qty_remaining
                              : Number(it.qty_bought || 0) - soldQty,
                          );
                          const itemSoldCost = +(soldQty * unitCost).toFixed(2);
                          const itemSoldPrice = +Number(it.realized_revenue || 0).toFixed(2);
                          const itemProfit =
                            it.realized_profit != null
                              ? Number(it.realized_profit)
                              : +(itemSoldPrice - itemSoldCost).toFixed(2);

                          return (
                            <tr key={`${it.item_id || it.name || 'bi'}-${idx}`}>
                              <td className="px-2.5 py-2 font-medium">
                                {it.name || '—'}
                                {it.size_key ? ` (${it.size_key})` : ''}
                              </td>
                              <td className="px-2.5 py-2 text-right tabular-nums">
                                {Number(it.qty_bought || 0)}
                              </td>
                              <td className="px-2.5 py-2 text-right tabular-nums">{soldQty}</td>
                              <td className="px-2.5 py-2 text-right tabular-nums">{rem}</td>
                              {canViewCostPrice && (
                                <>
                                  <td className="px-2.5 py-2 text-right tabular-nums">
                                    {formatCurrency(unitCost, currency, locale)}
                                  </td>
                                  <td className="px-2.5 py-2 text-right tabular-nums text-muted-foreground">
                                    {formatCurrency(itemSoldCost, currency, locale)}
                                  </td>
                                  <td className="px-2.5 py-2 text-right tabular-nums">
                                    {formatCurrency(itemSoldPrice, currency, locale)}
                                  </td>
                                  <td
                                    className={cn(
                                      'px-2.5 py-2 text-right tabular-nums font-semibold',
                                      itemProfit >= 0 ? 'text-status-success-fg' : 'text-status-danger-fg',
                                    )}
                                  >
                                    {formatCurrency(itemProfit, currency, locale)}
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      )}
    </div>
  );
}
