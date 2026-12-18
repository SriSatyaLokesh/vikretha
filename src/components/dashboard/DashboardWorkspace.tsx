import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  Download,
  IndianRupee,
  Loader2,
  Package,
  PlusCircle,
  ReceiptText,
  RefreshCw,
  TrendingUp,
} from 'lucide-react';
import {
  getInventoryStockTotal,
  getInventoryThreshold,
  type InventoryItemRecord,
} from '@/lib/costing';
import { cn, formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { AreaChart, type ChartPoint } from '@/components/charts/AreaChart';
import { StatCard } from '@/components/common/StatCard';

export interface DashboardMonthOption {
  value: string;
  label: string;
}

export interface DashboardTopProduct {
  itemId: string;
  name: string;
  revenue: number;
}

export interface DashboardMonthlyReportData {
  loading: boolean;
  revenue: number;
  count: number;
  grossProfit: number;
  marginPct: number;
  top5: DashboardTopProduct[];
}

export interface DashboardSyncStatus {
  pending: boolean;
  label: string;
  refreshing?: boolean;
}

export interface DashboardWorkspaceProps {
  todayRevenue: number;
  todayCount: number;
  todayProfit: number;
  weekRevenue?: number;
  weekCount?: number;
  monthRevenue: number;
  monthCount?: number;
  monthProfit?: number;
  todayBatchCost?: number;
  todayBatchCount?: number;
  todayBatchRealizedProfit?: number;
  todayBatchProjProfit?: number;
  lowStockItems: InventoryItemRecord[];
  chart7d: ChartPoint[];
  chart30d: ChartPoint[];
  canViewCostPrice: boolean;
  canCreateSale?: boolean;
  canExport?: boolean;
  syncStatus?: DashboardSyncStatus;
  monthOptions?: DashboardMonthOption[];
  selectedMonth?: string;
  monthlyReport?: DashboardMonthlyReportData;
  exportBusy?: boolean;
  exportProgress?: string;
  currency: string;
  locale: string;
  onOpenBilling: () => void;
  onOpenInventory: () => void;
  onOpenBatches?: () => void;
  onRefreshSync?: () => void;
  onSelectMonth?: (monthValue: string) => void;
  onExportSalesMonth?: () => void;
  onExportSalesAll?: () => void;
  onExportInventory?: () => void;
}

function buildDefaultMonthOptions(locale: string): DashboardMonthOption[] {
  const now = new Date();
  const list: DashboardMonthOption[] = [];
  for (let i = 0; i < 12; i++) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    list.push({
      value: `${d.getFullYear()}-${d.getMonth()}`,
      label: d.toLocaleString(locale, { month: 'long', year: 'numeric' }),
    });
  }
  return list;
}

function calcMarginPct(profit: number, revenue: number): number {
  if (revenue <= 0) return 0;
  return Math.round((profit / revenue) * 1000) / 10;
}

export function DashboardWorkspace({
  todayRevenue,
  todayCount,
  todayProfit,
  weekRevenue = 0,
  weekCount = 0,
  monthRevenue,
  monthCount = 0,
  monthProfit = 0,
  todayBatchCost = 0,
  todayBatchCount = 0,
  todayBatchRealizedProfit = 0,
  todayBatchProjProfit = 0,
  lowStockItems,
  chart7d,
  chart30d,
  canViewCostPrice,
  canCreateSale = true,
  canExport = false,
  syncStatus,
  monthOptions,
  selectedMonth,
  monthlyReport,
  exportBusy = false,
  exportProgress,
  currency,
  locale,
  onOpenBilling,
  onOpenInventory,
  onOpenBatches,
  onRefreshSync,
  onSelectMonth,
  onExportSalesMonth,
  onExportSalesAll,
  onExportInventory,
}: DashboardWorkspaceProps) {
  const [exportOpen, setExportOpen] = useState(false);

  const fallbackMonthOptions = useMemo(() => buildDefaultMonthOptions(locale), [locale]);
  const resolvedMonthOptions = monthOptions && monthOptions.length > 0 ? monthOptions : fallbackMonthOptions;
  const resolvedSelectedMonth = selectedMonth || resolvedMonthOptions[0]?.value || '';

  const todayMarginPct = calcMarginPct(todayProfit, todayRevenue);
  const monthMarginPct = calcMarginPct(monthProfit, monthRevenue);

  const todayHint = `${todayCount} ${todayCount === 1 ? 'sale' : 'sales'} today`;
  const weekHint = `${weekCount} ${weekCount === 1 ? 'sale' : 'sales'} (7d)`;
  const monthHintParts: string[] = [];
  if (monthCount > 0 || weekCount > 0 || todayCount > 0) {
    monthHintParts.push(`${monthCount} ${monthCount === 1 ? 'sale' : 'sales'}`);
  }
  if (canViewCostPrice && monthRevenue > 0) {
    monthHintParts.push(`Profit: ${formatCurrency(monthProfit, currency, locale)} (${monthMarginPct}% margin)`);
  }
  const monthHint = monthHintParts.join(' · ') || undefined;

  const batchHint =
    todayBatchCount > 0
      ? `${todayBatchCount} ${todayBatchCount === 1 ? 'batch' : 'batches'} · Earned: ${formatCurrency(
          todayBatchRealizedProfit,
          currency,
          locale,
        )} · Proj: ${formatCurrency(todayBatchProjProfit, currency, locale)}`
      : '0 batches today';

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
            {syncStatus && (
              <button
                type="button"
                id="dash-sync-badge"
                onClick={onRefreshSync}
                disabled={syncStatus.refreshing}
                aria-label="Sync status — click to refresh dashboard metrics"
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer disabled:cursor-wait disabled:opacity-70 focus-visible:outline-2 focus-visible:outline-ring',
                  syncStatus.pending
                    ? 'border-status-warning-fg/25 bg-status-warning-bg text-status-warning-fg'
                    : 'border-status-success-fg/25 bg-status-success-bg text-status-success-fg',
                )}
              >
                <RefreshCw className={cn('size-3', syncStatus.refreshing && 'animate-spin')} />
                <span>{syncStatus.refreshing ? 'syncing…' : syncStatus.label}</span>
              </button>
            )}
          </div>
          <p className="text-sm text-muted-foreground">Live sales pulse and inventory alerts</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canExport && (
            <Popover open={exportOpen} onOpenChange={setExportOpen}>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  id="export-btn"
                  variant="outline"
                  disabled={exportBusy}
                  aria-haspopup="menu"
                  aria-expanded={exportOpen}
                >
                  {exportBusy ? <Loader2 className="size-4 animate-spin" /> : <Download className="size-4" />}
                  <span>{exportBusy ? exportProgress || 'Exporting…' : 'Export Excel'}</span>
                  {!exportBusy && <ChevronDown className="size-3.5 opacity-70" />}
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-56 p-1.5" role="menu" aria-label="Export options">
                <button
                  type="button"
                  role="menuitem"
                  className="flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    setExportOpen(false);
                    onExportSalesMonth?.();
                  }}
                >
                  Sales (This Month)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    setExportOpen(false);
                    onExportSalesAll?.();
                  }}
                >
                  Sales (All Time)
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="flex min-h-10 w-full items-center rounded-lg px-3 py-2 text-left text-sm font-medium hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                  onClick={() => {
                    setExportOpen(false);
                    onExportInventory?.();
                  }}
                >
                  Inventory
                </button>
              </PopoverContent>
            </Popover>
          )}

          {canCreateSale && (
            <Button type="button" onClick={onOpenBilling}>
              <PlusCircle className="size-4" />
              New Sale
            </Button>
          )}
        </div>
      </div>

      <div className={cn('grid grid-cols-1 gap-4 sm:grid-cols-2', canViewCostPrice ? 'xl:grid-cols-3' : 'xl:grid-cols-4')}>
        <StatCard
          label="Today Revenue"
          value={formatCurrency(todayRevenue, currency, locale)}
          hint={todayHint}
          icon={IndianRupee}
        />
        <StatCard
          label="This Week"
          value={formatCurrency(weekRevenue, currency, locale)}
          hint={weekHint}
          icon={Activity}
          tone="success"
        />
        <StatCard
          label="This Month"
          value={formatCurrency(monthRevenue, currency, locale)}
          hint={monthHint}
          icon={ReceiptText}
        />
        {canViewCostPrice && (
          <StatCard
            label="Today Profit"
            value={formatCurrency(todayProfit, currency, locale)}
            tone="success"
            hint={todayRevenue > 0 ? `${todayMarginPct}% margin` : 'No sales yet today'}
            icon={TrendingUp}
          />
        )}
        {canViewCostPrice && (
          <div
            role="button"
            tabIndex={0}
            aria-label={`Today's Batch Cost: ${formatCurrency(todayBatchCost, currency, locale)}. ${batchHint}. View purchase batches`}
            onClick={onOpenBatches}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onOpenBatches?.();
              }
            }}
            className="cursor-pointer rounded-xl transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-ring"
          >
            <StatCard
              label="Today's Batch Cost"
              value={formatCurrency(todayBatchCost, currency, locale)}
              hint={batchHint}
              icon={Package}
              className="h-full transition-colors hover:border-primary/50"
            />
          </div>
        )}
        <StatCard
          label="Low Stock Alerts"
          value={String(lowStockItems.length)}
          tone={lowStockItems.length > 0 ? 'warning' : 'success'}
          hint={lowStockItems.length > 0 ? 'Items need restock' : 'All stock healthy'}
          icon={AlertTriangle}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>7-Day Sales Trend</CardTitle>
          </CardHeader>
          <CardContent>
            <AreaChart
              ariaLabel="7-day daily revenue"
              data={chart7d}
              formatValue={(v) => formatCurrency(v, currency, locale)}
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>30-Day Sales Trend</CardTitle>
          </CardHeader>
          <CardContent>
            <AreaChart
              ariaLabel="30-day daily revenue"
              data={chart30d}
              formatValue={(v) => formatCurrency(v, currency, locale)}
            />
          </CardContent>
        </Card>
      </div>

      {monthlyReport && (
        <Card id="monthly-report-card">
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle>Monthly Report</CardTitle>
            <select
              id="dash-month-picker"
              aria-label="Select month"
              value={resolvedSelectedMonth}
              onChange={(e) => onSelectMonth?.(e.target.value)}
              className="min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm font-medium text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
            >
              {resolvedMonthOptions.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </CardHeader>
          <CardContent className="flex flex-col gap-5">
            <div className={cn('grid grid-cols-1 gap-3 sm:grid-cols-2', canViewCostPrice && 'md:grid-cols-3')}>
              <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Revenue</p>
                <p className="mt-1 tabular-nums text-xl font-bold">
                  {monthlyReport.loading ? '…' : formatCurrency(monthlyReport.revenue, currency, locale)}
                </p>
              </div>
              <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Sales</p>
                <p className="mt-1 tabular-nums text-xl font-bold">
                  {monthlyReport.loading ? '…' : String(monthlyReport.count)}
                </p>
              </div>
              {canViewCostPrice && (
                <div className="rounded-xl border border-border bg-muted/35 p-3.5">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Gross Profit</p>
                  <p className="mt-1 tabular-nums text-xl font-bold text-status-success-fg">
                    {monthlyReport.loading
                      ? '…'
                      : `${formatCurrency(monthlyReport.grossProfit, currency, locale)} (${monthlyReport.marginPct}%)`}
                  </p>
                </div>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-sm font-semibold text-foreground">Top 5 Products</h3>
              {monthlyReport.loading ? (
                <p className="text-sm text-muted-foreground">Loading monthly product rankings…</p>
              ) : monthlyReport.top5.length === 0 ? (
                <p className="text-sm text-muted-foreground">No sales recorded for this month.</p>
              ) : (
                <ol className="flex flex-col divide-y divide-border rounded-xl border border-border">
                  {monthlyReport.top5.map((prod, idx) => (
                    <li key={prod.itemId || `${prod.name}-${idx}`} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-bold text-primary-soft-fg">
                          {idx + 1}
                        </span>
                        <span className="truncate font-medium">{prod.name}</span>
                      </span>
                      <span className="shrink-0 tabular-nums font-semibold">
                        {formatCurrency(prod.revenue, currency, locale)}
                      </span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <CardTitle>Low Stock Watchlist</CardTitle>
          <Button type="button" variant="outline" size="sm" onClick={onOpenInventory}>
            Manage Inventory
          </Button>
        </CardHeader>
        <CardContent>
          {lowStockItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">No items are currently below their low-stock threshold.</p>
          ) : (
            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {lowStockItems.slice(0, 9).map((item) => {
                const s = getInventoryStockTotal(item);
                const th = getInventoryThreshold(item);
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    <Badge variant={s <= 0 ? 'danger' : s < th ? 'warning' : 'success'} className="tabular-nums">
                      {s} {item.unit || 'pcs'}
                    </Badge>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
