import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Package, Pencil, Search, Tag, Trash2 } from 'lucide-react';
import type { PurchaseBatchRecord } from '@/lib/costing';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export interface StockByBatchesTabProps {
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onOpenNewBatch: () => void;
  onEditBatchQty: (batch: PurchaseBatchRecord, itemIdx: number) => void;
  onTagItems: (batch: PurchaseBatchRecord) => void;
  onDeleteBatch: (batch: PurchaseBatchRecord) => void;
}

/** Operational Stock by Batches tab with filtering, expandable batch cards, and row-level actions. */
export function StockByBatchesTab({
  batches,
  canViewCostPrice,
  currency,
  locale,
  onOpenNewBatch,
  onEditBatchQty,
  onTagItems,
  onDeleteBatch,
}: StockByBatchesTabProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'sold_out'>('all');
  const [dateFilter, setDateFilter] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());

  const hasFilters = Boolean(search.trim() || statusFilter !== 'all' || dateFilter);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return batches.filter((b) => {
      if (statusFilter === 'open' && b.status === 'sold_out') return false;
      if (statusFilter === 'sold_out' && b.status !== 'sold_out') return false;
      if (dateFilter && b.date !== dateFilter) return false;
      if (q) {
        const labelMatch = [b.label, b.batch_id, b.id]
          .filter(Boolean)
          .some((val) => String(val).toLowerCase().includes(q));
        const itemMatch = (b.items || []).some((it) =>
          String(it.name || '').toLowerCase().includes(q),
        );
        if (!labelMatch && !itemMatch) return false;
      }
      return true;
    });
  }, [batches, dateFilter, search, statusFilter]);

  function handleReset() {
    setSearch('');
    setStatusFilter('all');
    setDateFilter('');
  }

  function toggleExpanded(batchId: string) {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(batchId)) next.delete(batchId);
      else next.add(batchId);
      return next;
    });
  }

  return (
    <div className="flex flex-col gap-3.5">
      {/* Filter & Action Toolbar */}
      <div className="flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
        <div className="relative flex-1 sm:min-w-52">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="inv-batch-search"
            type="search"
            aria-label="Search batches or items"
            placeholder="Search batch or item..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            id="inv-batch-status"
            aria-label="Filter batches by status"
            className="h-9 rounded-lg border border-input bg-card px-2.5 text-sm text-card-foreground"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as 'all' | 'open' | 'sold_out')}
          >
            <option value="all">All Status</option>
            <option value="open">Open</option>
            <option value="sold_out">Sold Out</option>
          </select>

          <Input
            id="inv-batch-date"
            type="date"
            aria-label="Filter batches by date"
            className="h-9 w-40"
            value={dateFilter}
            onChange={(e) => setDateFilter(e.target.value)}
          />

          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!hasFilters}
            onClick={handleReset}
          >
            Reset
          </Button>

          <Button type="button" size="sm" onClick={onOpenNewBatch}>
            <Package className="size-4" />
            + New Batch
          </Button>
        </div>
      </div>

      {/* Batch Cards List */}
      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border bg-card p-10 text-center">
          <Package className="size-8 text-muted-foreground" />
          <p className="text-sm text-muted-foreground">
            {hasFilters ? (
              'No batches match the selected filters.'
            ) : (
              <>
                No batches recorded yet. Click <strong className="text-foreground">+ New Batch</strong>{' '}
                to create one.
              </>
            )}
          </p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {filtered.map((batch) => {
            const isSoldOut = batch.status === 'sold_out';
            const isExpanded = !collapsedIds.has(batch.id);
            const title = batch.label || batch.batch_id || batch.id;
            const panelId = `batch-panel-${batch.id}`;
            const batchItems = batch.items || [];

            return (
              <div
                key={batch.id}
                className="rounded-xl border border-border bg-card text-card-foreground shadow-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => toggleExpanded(batch.id)}
                    className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 text-left focus-visible:outline-2 focus-visible:outline-ring rounded-md"
                  >
                    {isExpanded ? (
                      <ChevronDown className="size-4 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    )}
                    <span className="truncate text-sm font-semibold">{title}</span>
                    {batch.date && (
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {batch.date}
                      </span>
                    )}
                    <Badge variant={isSoldOut ? 'success' : 'secondary'}>
                      {isSoldOut ? 'Sold Out' : 'Open'}
                    </Badge>
                  </button>

                  <div className="flex flex-wrap items-center gap-2.5 text-sm">
                    {canViewCostPrice && (
                      <span className="tabular-nums text-xs text-muted-foreground">
                        Total Cost:{' '}
                        <strong className="text-foreground">
                          {formatCurrency(Number(batch.total_cost || 0), currency, locale)}
                        </strong>
                      </span>
                    )}
                    <span className="tabular-nums text-xs text-muted-foreground">
                      Sold {Number(batch.sold_qty || 0)}/{Number(batch.total_qty || 0)}
                    </span>

                    {!isSoldOut && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => onTagItems(batch)}
                      >
                        <Tag className="size-3.5" />
                        + Tag Items
                      </Button>
                    )}

                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      aria-label={`Delete ${title}`}
                      onClick={() => onDeleteBatch(batch)}
                    >
                      <Trash2 className="size-3.5" />
                      Delete
                    </Button>
                  </div>
                </div>

                {isExpanded && (
                  <div id={panelId} className="border-t border-border px-4 py-3">
                    {batchItems.length === 0 ? (
                      <p className="text-xs text-muted-foreground">
                        No items in this batch yet — click <strong>+ Tag Items</strong> or add
                        items in the Items tab.
                      </p>
                    ) : (
                      <div className="overflow-x-auto rounded-lg border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Item</TableHead>
                              <TableHead className="text-right">Bought</TableHead>
                              <TableHead className="text-right">Sold</TableHead>
                              <TableHead className="text-right">Remaining</TableHead>
                              {canViewCostPrice && (
                                <TableHead className="text-right">Unit Cost</TableHead>
                              )}
                              <TableHead className="text-right">
                                <span className="sr-only">Actions</span>
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {batchItems.map((it, idx) => {
                              const qtyBought = Number(it.qty_bought || 0);
                              const qtySold = Number(it.qty_sold || 0);
                              const rem = Number(
                                it.qty_remaining != null ? it.qty_remaining : qtyBought - qtySold,
                              );
                              return (
                                <TableRow key={`${batch.id}-${it.item_id || idx}-${it.size_key || 'flat'}-${idx}`}>
                                  <TableCell>
                                    <span className="font-medium">{it.name || '—'}</span>
                                    {it.size_key && (
                                      <span className="ml-1.5 text-xs text-muted-foreground">
                                        ({it.size_key})
                                      </span>
                                    )}
                                  </TableCell>
                                  <TableCell className="text-right tabular-nums">{qtyBought}</TableCell>
                                  <TableCell className="text-right tabular-nums">{qtySold}</TableCell>
                                  <TableCell className="text-right font-semibold tabular-nums">
                                    {rem}
                                  </TableCell>
                                  {canViewCostPrice && (
                                    <TableCell className="text-right tabular-nums">
                                      {formatCurrency(Number(it.unit_cost || 0), currency, locale)}
                                    </TableCell>
                                  )}
                                  <TableCell className="text-right">
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="sm"
                                      aria-label={`Edit qty for ${it.name || 'item'}`}
                                      onClick={() => onEditBatchQty(batch, idx)}
                                    >
                                      <Pencil className="size-3.5" />
                                      Edit Qty
                                    </Button>
                                  </TableCell>
                                </TableRow>
                              );
                            })}
                          </TableBody>
                        </Table>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
