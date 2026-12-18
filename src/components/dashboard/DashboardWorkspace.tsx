import { AlertTriangle, IndianRupee, PlusCircle, ReceiptText, TrendingUp } from 'lucide-react';
import type { InventoryItemRecord } from '@/lib/costing';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { AreaChart, type ChartPoint } from '@/components/charts/AreaChart';
import { StatCard } from '@/components/common/StatCard';

export interface DashboardWorkspaceProps {
  todayRevenue: number;
  todayCount: number;
  todayProfit: number;
  monthRevenue: number;
  lowStockItems: InventoryItemRecord[];
  chart7d: ChartPoint[];
  chart30d: ChartPoint[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onOpenBilling: () => void;
  onOpenInventory: () => void;
}

function getStock(item: InventoryItemRecord): number {
  if (item.hasSizes && item.sizes) {
    return Object.values(item.sizes).reduce((s, v) => s + Number(v.stock || 0), 0);
  }
  return Number(item.stock ?? 0);
}

function getThreshold(item: InventoryItemRecord): number {
  const raw = item.threshold ?? item.lowStockThreshold ?? 5;
  return Number(raw);
}

export function DashboardWorkspace({
  todayRevenue,
  todayCount,
  todayProfit,
  monthRevenue,
  lowStockItems,
  chart7d,
  chart30d,
  canViewCostPrice,
  currency,
  locale,
  onOpenBilling,
  onOpenInventory,
}: DashboardWorkspaceProps) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Live sales pulse and inventory alerts</p>
        </div>
        <Button type="button" onClick={onOpenBilling}>
          <PlusCircle className="size-4" />
          New Sale
        </Button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Today Revenue"
          value={formatCurrency(todayRevenue, currency, locale)}
          hint={`${todayCount} bills today`}
          icon={IndianRupee}
        />
        <StatCard
          label="This Month"
          value={formatCurrency(monthRevenue, currency, locale)}
          icon={ReceiptText}
        />
        {canViewCostPrice && (
          <StatCard
            label="Today Profit"
            value={formatCurrency(todayProfit, currency, locale)}
            tone="success"
            icon={TrendingUp}
          />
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
                const s = getStock(item);
                const th = getThreshold(item);
                return (
                  <li
                    key={item.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm"
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    <Badge variant={s <= 0 ? 'danger' : s <= th ? 'warning' : 'success'} className="tabular-nums">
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
