import { useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { ChevronDown, Package, PackagePlus, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import {
  applyGst,
  calculateUnitMargin,
  computeWAC,
  getInventoryStockTotal,
  getInventoryThreshold,
  getItemBatchBreakdown,
  isInventoryLowStock,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import type { BatchEntryInput } from '@/lib/batches';
import { DataTable } from '@/components/common/DataTable';
import { BatchModals } from './BatchModals';
import { ItemBatchBreakdownDialog } from './ItemBatchBreakdownDialog';
import { ItemFormDialog } from './ItemFormDialog';
import { QuickBatchDialog } from './QuickBatchDialog';
import { StockByBatchesTab } from './StockByBatchesTab';
import type { InventoryItemFormValues, QuickBatchResult } from './types';

export type { InventoryItemFormValues, PendingRestockPayload, QuickBatchResult } from './types';

export interface InventoryWorkspaceProps {
  items: InventoryItemRecord[];
  batches?: PurchaseBatchRecord[];
  canEdit: boolean;
  canDelete: boolean;
  canViewCostPrice: boolean;
  canManageBatches?: boolean;
  currency: string;
  locale: string;
  purchaseGstPct?: number;
  sellingGstPct?: number;
  activeTab?: 'items' | 'batches';
  onTabChange?: (tab: 'items' | 'batches') => void;
  batchesContent?: ReactNode;
  onSaveItem: (values: InventoryItemFormValues) => Promise<void>;
  onRestockItem: (
    item: InventoryItemRecord,
    addedQty: number,
    newUnitCost: number,
    logToBatch?: { enabled: boolean; targetBatchId: string },
  ) => Promise<void>;
  onDeleteItem: (item: InventoryItemRecord) => Promise<void>;
  onQuickCreateBatch?: (input: { date: string; label: string }) => Promise<QuickBatchResult>;
  onOpenNewBatch?: () => void;
  onCreateNewBatch?: (input: {
    date: string;
    label: string;
    entries: BatchEntryInput[];
    skipInventoryUpdate: boolean;
  }) => Promise<void>;
  onEditBatchQty?: (params: {
    batchDoc: PurchaseBatchRecord;
    itemIdx: number;
    newQtyBought: number;
    newUnitCost?: number;
  }) => Promise<void>;
  onTagItemsToBatch?: (params: {
    batchDoc: PurchaseBatchRecord;
    entries: BatchEntryInput[];
  }) => Promise<void>;
  onDeleteBatch?: (params: {
    batchDoc: PurchaseBatchRecord;
    deleteItems: boolean;
  }) => Promise<void>;
}

interface FilterOption {
  value: string;
  label: string;
}

function MultiSelectFilter({
  triggerId,
  defaultLabel,
  pluralLabel,
  ariaLabel,
  options,
  selected,
  onChange,
}: {
  triggerId: string;
  defaultLabel: string;
  pluralLabel: string;
  ariaLabel: string;
  options: FilterOption[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const buttonLabel = useMemo(() => {
    if (selected.size === 0) return defaultLabel;
    if (selected.size === 1) {
      const only = Array.from(selected)[0];
      return options.find((o) => o.value === only)?.label || only;
    }
    return `${pluralLabel} (${selected.size})`;
  }, [defaultLabel, options, pluralLabel, selected]);

  function handleMenuKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const container = menuRef.current;
    if (!container) return;
    const focusables = Array.from(
      container.querySelectorAll<HTMLElement>('button, [role="checkbox"]'),
    );
    if (focusables.length === 0) return;
    const currentIdx = focusables.indexOf(document.activeElement as HTMLElement);

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
      triggerRef.current?.focus();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      focusables[(currentIdx + 1) % focusables.length]?.focus();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      focusables[(currentIdx - 1 + focusables.length) % focusables.length]?.focus();
    } else if (e.key === 'Home') {
      e.preventDefault();
      focusables[0]?.focus();
    } else if (e.key === 'End') {
      e.preventDefault();
      focusables[focusables.length - 1]?.focus();
    }
  }

  return (
    <div className="inline-flex items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            ref={triggerRef}
            id={triggerId}
            type="button"
            variant={selected.size > 0 ? 'secondary' : 'outline'}
            size="sm"
            aria-label={ariaLabel}
            className="h-9 justify-between gap-1.5 font-normal"
          >
            <span className="max-w-44 truncate">{buttonLabel}</span>
            <ChevronDown className="size-3.5 text-muted-foreground" />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          ref={menuRef}
          align="start"
          className="w-60 p-2"
          onKeyDown={handleMenuKeyDown}
        >
          {selected.size > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="mb-1 h-8 w-full justify-start text-xs text-primary"
              onClick={() => onChange(new Set())}
            >
              Clear ({selected.size})
            </Button>
          )}
          {options.length === 0 ? (
            <p className="px-2 py-1.5 text-xs text-muted-foreground">No options</p>
          ) : (
            <div className="flex max-h-60 flex-col gap-0.5 overflow-y-auto">
              {options.map((opt) => {
                const checked = selected.has(opt.value);
                return (
                  <label
                    key={opt.value}
                    className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted"
                  >
                    <Checkbox
                      checked={checked}
                      onCheckedChange={(val) => {
                        const next = new Set(selected);
                        if (val) next.add(opt.value);
                        else next.delete(opt.value);
                        onChange(next);
                      }}
                    />
                    <span className="truncate">{opt.label}</span>
                  </label>
                );
              })}
            </div>
          )}
        </PopoverContent>
      </Popover>
      {selected.size > 0 && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={`Clear ${pluralLabel.toLowerCase()} filter`}
          onClick={() => {
            onChange(new Set());
            triggerRef.current?.focus();
          }}
        >
          <X className="size-3.5" />
        </Button>
      )}
    </div>
  );
}

function getVariantLabel(item: InventoryItemRecord): string | null {
  if (item.has_colors && Array.isArray(item.variants) && item.variants.length > 0) {
    if (item.has_sizes) {
      const colorCount = new Set(item.variants.map((v) => v.color)).size;
      const sizeCount = new Set(item.variants.map((v) => v.size)).size;
      return `${colorCount} colors × ${sizeCount} sizes`;
    }
    return `${item.variants.length} colors`;
  }
  if (item.hasSizes && item.sizes && Object.keys(item.sizes).length > 0) {
    return `${Object.keys(item.sizes).length} sizes`;
  }
  return null;
}

export function InventoryWorkspace({
  items,
  batches = [],
  canEdit,
  canDelete,
  canViewCostPrice,
  canManageBatches = false,
  currency,
  locale,
  purchaseGstPct = 5,
  sellingGstPct = 5,
  activeTab = 'items',
  onTabChange,
  batchesContent,
  onSaveItem,
  onRestockItem,
  onDeleteItem,
  onQuickCreateBatch,
  onOpenNewBatch,
  onCreateNewBatch,
  onEditBatchQty,
  onTagItemsToBatch,
  onDeleteBatch,
}: InventoryWorkspaceProps) {
  const [internalTab, setInternalTab] = useState<'items' | 'batches'>(activeTab);
  const currentTab = onTabChange ? activeTab : internalTab;

  const [search, setSearch] = useState('');
  const [sortMode, setSortMode] = useState<'name' | 'lowstock'>('name');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');
  const [batchFilter, setBatchFilter] = useState<Set<string>>(() => new Set());
  const [typeFilter, setTypeFilter] = useState<Set<string>>(() => new Set());
  const [brandFilter, setBrandFilter] = useState<Set<string>>(() => new Set());
  const [priceMin, setPriceMin] = useState('');
  const [priceMax, setPriceMax] = useState('');

  // Add/Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<InventoryItemRecord | null>(null);

  // Batch breakdown & toolbar quick batch modal state
  const [breakdownTarget, setBreakdownTarget] = useState<InventoryItemRecord | null>(null);
  const [toolbarQuickBatchOpen, setToolbarQuickBatchOpen] = useState(false);

  // Fallback standalone BatchModals state (used when batchesContent is not supplied)
  const [localNewBatchOpen, setLocalNewBatchOpen] = useState(false);
  const [localEditTarget, setLocalEditTarget] = useState<{
    batch: PurchaseBatchRecord;
    itemIdx: number;
  } | null>(null);
  const [localTagTarget, setLocalTagTarget] = useState<PurchaseBatchRecord | null>(null);
  const [localDeleteTarget, setLocalDeleteTarget] = useState<PurchaseBatchRecord | null>(null);

  // Standalone Restock Modal state (only available when canEdit && canViewCostPrice)
  const [restockTarget, setRestockTarget] = useState<InventoryItemRecord | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockCost, setRestockCost] = useState('');
  const [includeGst, setIncludeGst] = useState(false);
  const [gstPct, setGstPct] = useState(() => String(purchaseGstPct));
  const [restockLogBatch, setRestockLogBatch] = useState(true);
  const [restockBatchId, setRestockBatchId] = useState('__new__');
  const [restockQuickBatchOpen, setRestockQuickBatchOpen] = useState(false);
  const [restockErr, setRestockErr] = useState('');
  const [restocking, setRestocking] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<InventoryItemRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const openBatches = useMemo(
    () => batches.filter((b) => b.status !== 'sold_out'),
    [batches],
  );

  const batchOptions = useMemo<FilterOption[]>(() => {
    const opts = batches.map((b) => ({
      value: b.id,
      label: b.label ? `${b.label} (${b.date || ''})` : `${b.batch_id || b.id} (${b.date || ''})`,
    }));
    opts.push({ value: '__unbatched__', label: 'Unbatched / Opening stock' });
    return opts;
  }, [batches]);

  const typeOptions = useMemo<FilterOption[]>(() => {
    const vals = Array.from(new Set(items.map((it) => String(it.type || '').trim()).filter(Boolean))).sort();
    return vals.map((t) => ({ value: t, label: t }));
  }, [items]);

  const brandOptions = useMemo<FilterOption[]>(() => {
    const vals = Array.from(new Set(items.map((it) => String(it.brand || '').trim()).filter(Boolean))).sort();
    return vals.map((b) => ({ value: b, label: b }));
  }, [items]);

  const maxCatalogPrice = useMemo(
    () => Math.ceil(items.reduce((m, it) => Math.max(m, Number(it.price ?? 0)), 0)),
    [items],
  );

  // Map itemId -> breakdown once for badge rendering + batch filtering
  const breakdownByItemId = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getItemBatchBreakdown>>();
    if (!canManageBatches) return map;
    for (const it of items) {
      map.set(it.id, getItemBatchBreakdown(it, batches));
    }
    return map;
  }, [batches, canManageBatches, items]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const minVal = priceMin.trim() !== '' ? Number.parseFloat(priceMin) : Number.NaN;
    const maxVal = priceMax.trim() !== '' ? Number.parseFloat(priceMax) : Number.NaN;

    const list = items.filter((it) => {
      const s = getInventoryStockTotal(it);
      const low = isInventoryLowStock(it);
      if (stockFilter === 'out' && s > 0) return false;
      if (stockFilter === 'low' && (s <= 0 || !low)) return false;
      if (q) {
        const nameMatch = String(it.name || '').toLowerCase().includes(q);
        const barcodeMatch = String(it.barcode || '').toLowerCase().includes(q);
        if (!nameMatch && !barcodeMatch) return false;
      }
      if (typeFilter.size > 0 && !typeFilter.has(String(it.type || '').trim())) return false;
      if (brandFilter.size > 0 && !brandFilter.has(String(it.brand || '').trim())) return false;
      if (canManageBatches && batchFilter.size > 0) {
        const bd = breakdownByItemId.get(it.id) || getItemBatchBreakdown(it, batches);
        const matchesUnbatched = batchFilter.has('__unbatched__') && bd.unbatchedQty > 0;
        const matchesBatch = bd.rows.some((r) => batchFilter.has(r.batchId));
        if (!matchesUnbatched && !matchesBatch) return false;
      }
      const p = Number(it.price ?? 0);
      if (Number.isFinite(minVal) && minVal >= 0 && p < minVal) return false;
      if (Number.isFinite(maxVal) && maxVal >= 0 && p > maxVal) return false;
      return true;
    });

    list.sort((a, b) => {
      if (sortMode === 'lowstock') {
        const aLow = isInventoryLowStock(a) ? 0 : 1;
        const bLow = isInventoryLowStock(b) ? 0 : 1;
        if (aLow !== bLow) return aLow - bLow;
      }
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    return list;
  }, [
    batchFilter,
    batches,
    brandFilter,
    breakdownByItemId,
    canManageBatches,
    items,
    priceMax,
    priceMin,
    search,
    sortMode,
    stockFilter,
    typeFilter,
  ]);

  const hasAnyFilter =
    batchFilter.size > 0 ||
    typeFilter.size > 0 ||
    brandFilter.size > 0 ||
    priceMin.trim() !== '' ||
    priceMax.trim() !== '' ||
    stockFilter !== 'all';

  function openNewModal() {
    setEditingItem(null);
    setFormOpen(true);
  }

  function openEditModal(item: InventoryItemRecord) {
    setEditingItem(item);
    setFormOpen(true);
  }

  function openRestockModal(item: InventoryItemRecord) {
    setRestockTarget(item);
    setRestockQty('');
    setRestockCost(String(item.purchase_price ?? ''));
    setIncludeGst(false);
    setGstPct(String(purchaseGstPct));
    setRestockLogBatch(true);
    const existingBatchId = String(item.batch_id || '');
    setRestockBatchId(
      existingBatchId && openBatches.some((b) => b.id === existingBatchId) ? existingBatchId : '__new__',
    );
    setRestockErr('');
  }

  function handleResetFilters() {
    setBatchFilter(new Set());
    setTypeFilter(new Set());
    setBrandFilter(new Set());
    setPriceMin('');
    setPriceMax('');
    setStockFilter('all');
  }

  const columns = useMemo<ColumnDef<InventoryItemRecord, unknown>[]>(() => {
    const cols: ColumnDef<InventoryItemRecord, unknown>[] = [
      {
        accessorKey: 'name',
        header: 'Name',
        cell: ({ row }) => {
          const item = row.original;
          const low = isInventoryLowStock(item);
          return (
            <div className="flex flex-col gap-0.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="font-semibold">{item.name}</span>
                {low && <Badge variant="danger">Low</Badge>}
                {!item.has_colors && item.color && (
                  <Badge variant="outline" className="text-[11px]">
                    {item.color}
                  </Badge>
                )}
              </div>
              {item.barcode && (
                <span className="tabular-nums text-xs text-muted-foreground">#{item.barcode}</span>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'type',
        header: 'Type',
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.type || '—'}</span>,
      },
      {
        accessorKey: 'brand',
        header: 'Brand',
        cell: ({ row }) => <span className="text-muted-foreground">{row.original.brand || '—'}</span>,
      },
      {
        id: 'stock',
        header: 'Stock',
        accessorFn: (row) => getInventoryStockTotal(row),
        cell: ({ row }) => {
          const item = row.original;
          const total = getInventoryStockTotal(item);
          const low = isInventoryLowStock(item);
          const variantLabel = getVariantLabel(item);
          const bd = canManageBatches ? breakdownByItemId.get(item.id) : undefined;
          const batchCount = bd?.rows.length || 0;

          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <Badge
                variant={total <= 0 ? 'danger' : low ? 'warning' : 'success'}
                className="tabular-nums"
              >
                {total} {item.unit || 'pcs'}
              </Badge>
              {variantLabel && (
                <Badge variant="secondary" className="text-[11px]">
                  {variantLabel}
                </Badge>
              )}
              {canManageBatches && batchCount > 0 && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setBreakdownTarget(item);
                  }}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/20 focus-visible:outline-2 focus-visible:outline-ring"
                  title="View stock by batch"
                >
                  <Package className="size-3" />
                  {batchCount} {batchCount === 1 ? 'batch' : 'batches'}
                </button>
              )}
            </div>
          );
        },
      },
      {
        accessorKey: 'price',
        header: 'Sell Price',
        cell: ({ row }) => (
          <span className="tabular-nums font-medium">
            {formatCurrency(Number(row.original.price || 0), currency, locale)}
          </span>
        ),
      },
    ];

    if (canViewCostPrice) {
      cols.push(
        {
          accessorKey: 'purchase_price',
          header: 'Purchase Cost',
          cell: ({ row }) => (
            <span className="tabular-nums text-muted-foreground">
              {formatCurrency(Number(row.original.purchase_price || 0), currency, locale)}
            </span>
          ),
        },
        {
          id: 'margin',
          header: 'Margin',
          cell: ({ row }) => {
            const { marginPct } = calculateUnitMargin(
              Number(row.original.price || 0),
              Number(row.original.purchase_price || 0),
            );
            return <span className="tabular-nums">{marginPct}%</span>;
          },
        },
      );
    }

    cols.push({
      accessorKey: 'unit',
      header: 'Unit',
      cell: ({ row }) => <span className="text-muted-foreground">{row.original.unit || 'pcs'}</span>,
    });

    if (canEdit || canDelete) {
      cols.push({
        id: 'actions',
        header: 'Actions',
        enableSorting: false,
        cell: ({ row }) => {
          const item = row.original;
          return (
            <div className="flex items-center gap-1">
              {canEdit && canViewCostPrice && !item.hasSizes && !item.has_colors && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Restock ${item.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    openRestockModal(item);
                  }}
                >
                  <PackagePlus className="size-4" />
                </Button>
              )}
              {canEdit && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Edit ${item.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(item);
                  }}
                >
                  <Pencil className="size-4" />
                </Button>
              )}
              {canDelete && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Delete ${item.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setDeleteTarget(item);
                  }}
                >
                  <Trash2 className="size-4 text-destructive" />
                </Button>
              )}
            </div>
          );
        },
      });
    }

    return cols;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [breakdownByItemId, canDelete, canEdit, canManageBatches, canViewCostPrice, currency, locale]);

  const itemsPane = (
    <div className="flex flex-col gap-3.5">
      {/* Primary Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="inv-search"
            type="search"
            aria-label="Search inventory items"
            placeholder="Search items..."
            data-search-focus="true"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            aria-label="Sort inventory"
            value={sortMode}
            onValueChange={(v) => {
              if (v) setSortMode(v as 'name' | 'lowstock');
            }}
          >
            <ToggleGroupItem value="name">Name</ToggleGroupItem>
            <ToggleGroupItem value="lowstock">Low Stock</ToggleGroupItem>
          </ToggleGroup>

          <ToggleGroup
            type="single"
            aria-label="Filter by stock status"
            value={stockFilter}
            onValueChange={(v) => {
              if (v) setStockFilter(v as 'all' | 'low' | 'out');
            }}
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            <ToggleGroupItem value="low">Low</ToggleGroupItem>
            <ToggleGroupItem value="out">Out</ToggleGroupItem>
          </ToggleGroup>

          {canManageBatches && (onOpenNewBatch || onCreateNewBatch || onQuickCreateBatch) && (
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (onOpenNewBatch) onOpenNewBatch();
                else if (onCreateNewBatch) setLocalNewBatchOpen(true);
                else setToolbarQuickBatchOpen(true);
              }}
            >
              <Package className="size-4" />
              + New Batch
            </Button>
          )}

          {canEdit && (
            <Button type="button" data-shortcut-add="true" onClick={openNewModal}>
              <Plus className="size-4" />
              Add Item
            </Button>
          )}
        </div>
      </div>

      {/* Multi-Filter Bar */}
      <div className="flex flex-wrap items-center gap-2">
        {canManageBatches && (
          <MultiSelectFilter
            triggerId="inv-batch-filter-btn"
            defaultLabel="All Batches"
            pluralLabel="Batches"
            ariaLabel="Filter by batch"
            options={batchOptions}
            selected={batchFilter}
            onChange={setBatchFilter}
          />
        )}

        <MultiSelectFilter
          triggerId="inv-type-filter-btn"
          defaultLabel="All Types"
          pluralLabel="Types"
          ariaLabel="Filter by type"
          options={typeOptions}
          selected={typeFilter}
          onChange={setTypeFilter}
        />

        <MultiSelectFilter
          triggerId="inv-brand-filter-btn"
          defaultLabel="All Brands"
          pluralLabel="Brands"
          ariaLabel="Filter by brand"
          options={brandOptions}
          selected={brandFilter}
          onChange={setBrandFilter}
        />

        <div className="inline-flex items-center gap-1.5">
          <Input
            id="inv-price-min"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            aria-label="Minimum price"
            placeholder={`Min ${currency}0`}
            className="h-9 w-28 tabular-nums"
            value={priceMin}
            onChange={(e) => setPriceMin(e.target.value)}
          />
          <span className="text-muted-foreground">–</span>
          <Input
            id="inv-price-max"
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            aria-label="Maximum price"
            placeholder={`Max ${currency}${maxCatalogPrice}`}
            className="h-9 w-28 tabular-nums"
            value={priceMax}
            onChange={(e) => setPriceMax(e.target.value)}
          />
          {(priceMin.trim() !== '' || priceMax.trim() !== '') && (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Clear price filter"
              onClick={() => {
                setPriceMin('');
                setPriceMax('');
              }}
            >
              <X className="size-3.5" />
            </Button>
          )}
        </div>

        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!hasAnyFilter}
          onClick={handleResetFilters}
        >
          Reset
        </Button>
      </div>

      {/* Table + Mobile Cards */}
      <DataTable
        columns={columns}
        data={filtered}
        emptyTitle="No matching inventory items"
        emptyDescription="Add an item or adjust your search and filters."
        mobileCardRenderer={(item) => {
          const s = getInventoryStockTotal(item);
          const low = isInventoryLowStock(item);
          const variantLabel = getVariantLabel(item);
          const bd = canManageBatches ? breakdownByItemId.get(item.id) : undefined;
          const batchCount = bd?.rows.length || 0;
          const margin = canViewCostPrice
            ? calculateUnitMargin(Number(item.price || 0), Number(item.purchase_price || 0))
            : null;

          return (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="truncate font-semibold">{item.name}</p>
                    {low && <Badge variant="danger">Low</Badge>}
                  </div>
                  {item.barcode && (
                    <p className="tabular-nums text-xs text-muted-foreground">#{item.barcode}</p>
                  )}
                  {!item.has_colors && item.color && (
                    <Badge variant="outline" className="mt-1 text-[11px]">
                      {item.color}
                    </Badge>
                  )}
                  {(item.type || item.brand) && (
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {[item.type, item.brand].filter(Boolean).join(' · ')}
                    </p>
                  )}
                  <p className="mt-1 tabular-nums text-sm text-primary">
                    {formatCurrency(Number(item.price || 0), currency, locale)} / {item.unit || 'pcs'}
                    {canViewCostPrice && margin && (
                      <span className="ml-1.5 text-xs text-muted-foreground">
                        · Cost: {formatCurrency(Number(item.purchase_price || 0), currency, locale)} (
                        {margin.marginPct}%)
                      </span>
                    )}
                  </p>
                </div>

                <div className="flex flex-col items-end gap-1">
                  <Badge variant={s <= 0 ? 'danger' : low ? 'warning' : 'success'} className="tabular-nums">
                    {s} {item.unit || 'pcs'}
                  </Badge>
                  {variantLabel && (
                    <Badge variant="secondary" className="text-[11px]">
                      {variantLabel}
                    </Badge>
                  )}
                  {canManageBatches && batchCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setBreakdownTarget(item)}
                      className="inline-flex cursor-pointer items-center gap-1 rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary hover:bg-primary/20"
                    >
                      <Package className="size-3" />
                      {batchCount} {batchCount === 1 ? 'batch' : 'batches'}
                    </button>
                  )}
                </div>
              </div>

              {(canEdit || canDelete) && (
                <div className="flex items-center justify-end gap-1 border-t border-border pt-2">
                  {canEdit && canViewCostPrice && !item.hasSizes && !item.has_colors && (
                    <Button type="button" variant="outline" size="sm" onClick={() => openRestockModal(item)}>
                      Restock
                    </Button>
                  )}
                  {canEdit && (
                    <Button type="button" variant="outline" size="sm" onClick={() => openEditModal(item)}>
                      Edit
                    </Button>
                  )}
                  {canDelete && (
                    <Button type="button" variant="destructive" size="sm" onClick={() => setDeleteTarget(item)}>
                      Delete
                    </Button>
                  )}
                </div>
              )}
            </div>
          );
        }}
      />
    </div>
  );

  const rawRestockCost = Number.parseFloat(restockCost) || 0;
  const effectiveRestockUnitCost = includeGst
    ? applyGst(rawRestockCost, Number.parseFloat(gstPct) || 0)
    : rawRestockCost;

  return (
    <div className="flex flex-col gap-4">
      {canManageBatches ? (
        <Tabs
          value={currentTab}
          onValueChange={(v) => {
            const next = v as 'items' | 'batches';
            setInternalTab(next);
            onTabChange?.(next);
          }}
        >
          <TabsList aria-label="Inventory sections">
            <TabsTrigger value="items">Items</TabsTrigger>
            <TabsTrigger value="batches">Stock by Batches</TabsTrigger>
          </TabsList>
          <TabsContent value="items">{itemsPane}</TabsContent>
          <TabsContent value="batches">
            {batchesContent || (
              <StockByBatchesTab
                batches={batches}
                canViewCostPrice={canViewCostPrice}
                currency={currency}
                locale={locale}
                onOpenNewBatch={() => {
                  if (onOpenNewBatch) onOpenNewBatch();
                  else if (onCreateNewBatch) setLocalNewBatchOpen(true);
                  else if (onQuickCreateBatch) setToolbarQuickBatchOpen(true);
                }}
                onEditBatchQty={(batch, itemIdx) => setLocalEditTarget({ batch, itemIdx })}
                onTagItems={(batch) => setLocalTagTarget(batch)}
                onDeleteBatch={(batch) => setLocalDeleteTarget(batch)}
              />
            )}
          </TabsContent>
        </Tabs>
      ) : (
        itemsPane
      )}

      {/* Add / Edit Item Dialog */}
      <ItemFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        editingItem={editingItem}
        items={items}
        batches={batches}
        canViewCostPrice={canViewCostPrice}
        canManageBatches={canManageBatches}
        currency={currency}
        locale={locale}
        purchaseGstPct={purchaseGstPct}
        sellingGstPct={sellingGstPct}
        onSaveItem={onSaveItem}
        onQuickCreateBatch={onQuickCreateBatch}
      />

      {/* Item Batch Breakdown Modal */}
      <ItemBatchBreakdownDialog
        item={breakdownTarget}
        batches={batches}
        canViewCostPrice={canViewCostPrice}
        currency={currency}
        locale={locale}
        onClose={() => setBreakdownTarget(null)}
      />

      {/* Toolbar Quick Batch Modal */}
      {onQuickCreateBatch && (
        <QuickBatchDialog
          open={toolbarQuickBatchOpen}
          onOpenChange={setToolbarQuickBatchOpen}
          onCreateBatch={onQuickCreateBatch}
        />
      )}

      {/* Standalone Batch Modals (when batchesContent is not managed externally) */}
      {canManageBatches && !batchesContent && (
        <BatchModals
          items={items}
          batches={batches}
          canViewCostPrice={canViewCostPrice}
          currency={currency}
          locale={locale}
          newBatchOpen={localNewBatchOpen}
          onNewBatchOpenChange={setLocalNewBatchOpen}
          onCreateBatch={async (input) => {
            if (onCreateNewBatch) {
              await onCreateNewBatch(input);
            } else if (onQuickCreateBatch) {
              await onQuickCreateBatch({ date: input.date, label: input.label });
            }
          }}
          editTarget={localEditTarget}
          onCloseEditTarget={() => setLocalEditTarget(null)}
          onEditBatchQty={async (params) => {
            if (onEditBatchQty) await onEditBatchQty(params);
          }}
          tagTarget={localTagTarget}
          onCloseTagTarget={() => setLocalTagTarget(null)}
          onTagItems={async (params) => {
            if (onTagItemsToBatch) await onTagItemsToBatch(params);
          }}
          deleteTarget={localDeleteTarget}
          onCloseDeleteTarget={() => setLocalDeleteTarget(null)}
          onDeleteBatch={async (params) => {
            if (onDeleteBatch) await onDeleteBatch(params);
          }}
        />
      )}

      {/* Standalone Restock Dialog (only when canEdit && canViewCostPrice) */}
      {canEdit && canViewCostPrice && (
        <Dialog open={Boolean(restockTarget)} onOpenChange={(next) => !next && setRestockTarget(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Restock {restockTarget?.name}</DialogTitle>
              <DialogDescription>Add incoming units and update moving weighted average cost.</DialogDescription>
            </DialogHeader>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="restock-qty">Incoming Quantity</Label>
                <Input
                  id="restock-qty"
                  type="number"
                  min="1"
                  value={restockQty}
                  onChange={(e) => setRestockQty(e.target.value)}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="restock-cost">Unit Purchase Cost ({currency})</Label>
                <Input
                  id="restock-cost"
                  type="number"
                  min="0"
                  step="any"
                  value={restockCost}
                  onChange={(e) => setRestockCost(e.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id="restock-gst"
                  checked={includeGst}
                  onCheckedChange={(v) => setIncludeGst(Boolean(v))}
                />
                <Label htmlFor="restock-gst" className="cursor-pointer">
                  Add GST to unit cost (%)
                </Label>
                {includeGst && (
                  <Input
                    aria-label="GST percentage"
                    type="number"
                    min="0"
                    className="w-20"
                    value={gstPct}
                    onChange={(e) => setGstPct(e.target.value)}
                  />
                )}
              </div>
              {restockTarget && (Number.parseFloat(restockQty) || 0) > 0 && (
                <p className="tabular-nums text-xs text-muted-foreground">
                  New WAC:{' '}
                  {formatCurrency(
                    computeWAC(
                      getInventoryStockTotal(restockTarget),
                      Number(restockTarget.purchase_price || 0),
                      Number.parseFloat(restockQty) || 0,
                      effectiveRestockUnitCost,
                    ),
                    currency,
                    locale,
                  )}
                </p>
              )}

              {canManageBatches && (
                <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-2.5">
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="restock-log-batch"
                      checked={restockLogBatch}
                      onCheckedChange={(v) => setRestockLogBatch(Boolean(v))}
                    />
                    <Label htmlFor="restock-log-batch" className="cursor-pointer text-xs">
                      Log restock to purchase batch
                    </Label>
                  </div>
                  {restockLogBatch && (
                    <div className="flex items-center gap-2">
                      <select
                        aria-label="Restock batch"
                        className="h-9 flex-1 rounded-lg border border-input bg-card px-2.5 text-xs text-card-foreground"
                        value={restockBatchId}
                        onChange={(e) => setRestockBatchId(e.target.value)}
                      >
                        <option value="__new__">
                          + New batch for today (Restock: {restockTarget?.name})
                        </option>
                        {openBatches.map((b) => (
                          <option key={b.id} value={b.id}>
                            {b.label
                              ? `${b.label} (${b.date || ''})`
                              : `${b.batch_id || b.id} (${b.date || ''})`}
                          </option>
                        ))}
                      </select>
                      {onQuickCreateBatch && (
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setRestockQuickBatchOpen(true)}
                        >
                          + New
                        </Button>
                      )}
                    </div>
                  )}
                </div>
              )}

              {restockErr && (
                <Alert variant="destructive">
                  <AlertDescription>{restockErr}</AlertDescription>
                </Alert>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                disabled={restocking}
                data-dialog-primary="true"
                onClick={async () => {
                  if (!restockTarget || restocking) return;
                  const qty = Number.parseFloat(restockQty);
                  if (!Number.isFinite(qty) || qty <= 0) {
                    setRestockErr('Enter a positive restock quantity.');
                    return;
                  }
                  setRestocking(true);
                  setRestockErr('');
                  try {
                    await onRestockItem(
                      restockTarget,
                      qty,
                      effectiveRestockUnitCost,
                      canManageBatches
                        ? { enabled: restockLogBatch, targetBatchId: restockBatchId }
                        : undefined,
                    );
                    setRestockTarget(null);
                  } catch (err) {
                    setRestockErr((err as Error).message || 'Restock failed.');
                  } finally {
                    setRestocking(false);
                  }
                }}
              >
                {restocking ? 'Restocking...' : 'Confirm Restock'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {onQuickCreateBatch && (
        <QuickBatchDialog
          open={restockQuickBatchOpen}
          onOpenChange={setRestockQuickBatchOpen}
          onCreateBatch={onQuickCreateBatch}
          onCreated={(created) => {
            setRestockBatchId(created.id);
            setRestockLogBatch(true);
          }}
        />
      )}

      {/* Delete Confirmation Dialog */}
      <Dialog open={Boolean(deleteTarget)} onOpenChange={(next) => !next && setDeleteTarget(null)}>
        <DialogContent className="sm:max-w-md" hideClose>
          <DialogHeader>
            <DialogTitle>Delete {deleteTarget?.name}?</DialogTitle>
            <DialogDescription>This permanently removes the item from your inventory catalog.</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setDeleteTarget(null)}>
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={async () => {
                if (!deleteTarget || deleting) return;
                setDeleting(true);
                try {
                  await onDeleteItem(deleteTarget);
                  setDeleteTarget(null);
                } finally {
                  setDeleting(false);
                }
              }}
            >
              {deleting ? 'Deleting...' : 'Delete Item'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
