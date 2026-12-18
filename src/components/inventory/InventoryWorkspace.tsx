import { useMemo, useState } from 'react';
import type { ColumnDef } from '@tanstack/react-table';
import { PackagePlus, Pencil, Plus, Search, Trash2 } from 'lucide-react';
import {
  applyGst,
  calculateUnitMargin,
  computeWAC,
  isBarcodeDuplicate,
  type InventoryItemRecord,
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { DataTable } from '@/components/common/DataTable';
import { DirtyGuardDialog } from '@/components/common/DirtyGuardDialog';

export interface InventoryItemFormValues {
  id?: string;
  name: string;
  price: number;
  purchase_price: number;
  stock: number;
  unit: string;
  barcode: string;
  lowStockThreshold: number;
}

export interface InventoryWorkspaceProps {
  items: InventoryItemRecord[];
  canEdit: boolean;
  canDelete: boolean;
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onSaveItem: (values: InventoryItemFormValues) => Promise<void>;
  onRestockItem: (item: InventoryItemRecord, addedQty: number, newUnitCost: number) => Promise<void>;
  onDeleteItem: (item: InventoryItemRecord) => Promise<void>;
}

function getStock(item: InventoryItemRecord): number {
  if (item.hasSizes && item.sizes) {
    return Object.values(item.sizes).reduce((s, v) => s + Number(v.stock || 0), 0);
  }
  return Number(item.stock ?? 0);
}

export function InventoryWorkspace({
  items,
  canEdit,
  canDelete,
  canViewCostPrice,
  currency,
  locale,
  onSaveItem,
  onRestockItem,
  onDeleteItem,
}: InventoryWorkspaceProps) {
  const [search, setSearch] = useState('');
  const [stockFilter, setStockFilter] = useState<'all' | 'low' | 'out'>('all');

  // Add/Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [name, setName] = useState('');
  const [price, setPrice] = useState('');
  const [cost, setCost] = useState('');
  const [stock, setStock] = useState('');
  const [unit, setUnit] = useState('pcs');
  const [barcode, setBarcode] = useState('');
  const [threshold, setThreshold] = useState('5');
  const [dirty, setDirty] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [formErr, setFormErr] = useState('');

  // Restock Modal state
  const [restockTarget, setRestockTarget] = useState<InventoryItemRecord | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockCost, setRestockCost] = useState('');
  const [includeGst, setIncludeGst] = useState(false);
  const [gstPct, setGstPct] = useState('18');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const s = getStock(it);
      const low = Number(it.lowStockThreshold ?? 5);
      if (stockFilter === 'out' && s > 0) return false;
      if (stockFilter === 'low' && (s <= 0 || s > low)) return false;
      if (!q) return true;
      return (
        String(it.name || '').toLowerCase().includes(q) ||
        String(it.barcode || '').toLowerCase().includes(q)
      );
    });
  }, [items, search, stockFilter]);

  function openNewModal() {
    setEditingId(undefined);
    setName('');
    setPrice('');
    setCost('');
    setStock('');
    setUnit('pcs');
    setBarcode('');
    setThreshold('5');
    setDirty(false);
    setFormErr('');
    setFormOpen(true);
  }

  function openEditModal(item: InventoryItemRecord) {
    setEditingId(item.id);
    setName(String(item.name || ''));
    setPrice(String(item.price ?? ''));
    setCost(String(item.purchase_price ?? ''));
    setStock(String(getStock(item)));
    setUnit(String(item.unit || 'pcs'));
    setBarcode(String(item.barcode || ''));
    setThreshold(String(item.lowStockThreshold ?? 5));
    setDirty(false);
    setFormErr('');
    setFormOpen(true);
  }

  async function handleSave() {
    const cleanName = name.trim();
    const sellNum = Number.parseFloat(price) || 0;
    const costNum = Number.parseFloat(cost) || 0;
    const stockNum = Number.parseFloat(stock) || 0;
    const thresholdNum = Number.parseFloat(threshold) || 5;
    const cleanBarcode = barcode.trim();

    if (!cleanName) {
      setFormErr('Item name is required.');
      return;
    }
    if (cleanBarcode && isBarcodeDuplicate(items, cleanBarcode, editingId || null)) {
      setFormErr(`Barcode "${cleanBarcode}" is already used by another item.`);
      return;
    }

    setFormErr('');
    await onSaveItem({
      id: editingId,
      name: cleanName,
      price: sellNum,
      purchase_price: costNum,
      stock: stockNum,
      unit: unit.trim() || 'pcs',
      barcode: cleanBarcode,
      lowStockThreshold: thresholdNum,
    });
    setDirty(false);
    setFormOpen(false);
  }

  const columns = useMemo<ColumnDef<InventoryItemRecord, unknown>[]>(() => {
    const cols: ColumnDef<InventoryItemRecord, unknown>[] = [
      {
        accessorKey: 'name',
        header: 'Item',
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-semibold">{row.original.name}</span>
            {row.original.barcode && (
              <span className="tabular-nums text-xs text-muted-foreground">#{row.original.barcode}</span>
            )}
          </div>
        ),
      },
      {
        id: 'stock',
        header: 'Stock',
        accessorFn: (row) => getStock(row),
        cell: ({ row }) => {
          const s = getStock(row.original);
          const low = Number(row.original.lowStockThreshold ?? 5);
          return (
            <Badge variant={s <= 0 ? 'danger' : s <= low ? 'warning' : 'success'} className="tabular-nums">
              {s} {row.original.unit || 'pcs'}
            </Badge>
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

    if (canEdit || canDelete) {
      cols.push({
        id: 'actions',
        header: 'Actions',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-1">
            {canEdit && (
              <>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Restock ${row.original.name}`}
                  onClick={() => {
                    setRestockTarget(row.original);
                    setRestockQty('');
                    setRestockCost(String(row.original.purchase_price ?? ''));
                    setIncludeGst(false);
                  }}
                >
                  <PackagePlus className="size-4" />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`Edit ${row.original.name}`}
                  onClick={() => openEditModal(row.original)}
                >
                  <Pencil className="size-4" />
                </Button>
              </>
            )}
            {canDelete && (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label={`Delete ${row.original.name}`}
                onClick={() => void onDeleteItem(row.original)}
              >
                <Trash2 className="size-4 text-destructive" />
              </Button>
            )}
          </div>
        ),
      });
    }

    return cols;
  }, [canViewCostPrice, canEdit, canDelete, currency, locale, onDeleteItem]);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 sm:max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            aria-label="Search inventory"
            placeholder="Search items or barcode..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="pl-9"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup
            type="single"
            value={stockFilter}
            onValueChange={(v) => {
              if (v) setStockFilter(v as 'all' | 'low' | 'out');
            }}
          >
            <ToggleGroupItem value="all">All</ToggleGroupItem>
            <ToggleGroupItem value="low">Low Stock</ToggleGroupItem>
            <ToggleGroupItem value="out">Out</ToggleGroupItem>
          </ToggleGroup>

          {canEdit && (
            <Button type="button" onClick={openNewModal}>
              <Plus className="size-4" />
              Add Item
            </Button>
          )}
        </div>
      </div>

      <DataTable
        columns={columns}
        data={filtered}
        emptyTitle="No matching inventory items"
        emptyDescription="Add an item or adjust your search and stock filters."
        mobileCardRenderer={(item) => {
          const s = getStock(item);
          const low = Number(item.lowStockThreshold ?? 5);
          return (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-card p-3.5">
              <div className="min-w-0 flex-1">
                <p className="truncate font-semibold">{item.name}</p>
                <p className="tabular-nums text-sm text-primary">
                  {formatCurrency(Number(item.price || 0), currency, locale)}
                </p>
              </div>
              <Badge variant={s <= 0 ? 'danger' : s <= low ? 'warning' : 'success'} className="tabular-nums">
                {s} {item.unit || 'pcs'}
              </Badge>
            </div>
          );
        }}
      />

      {/* Add / Edit Item Dialog */}
      <Dialog
        open={formOpen}
        onOpenChange={(next) => {
          if (!next && dirty) {
            setDirtyConfirmOpen(true);
            return;
          }
          setFormOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{editingId ? 'Edit Item' : 'Add Inventory Item'}</DialogTitle>
            <DialogDescription>Manage pricing, stock count, unit, and barcode.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <Label htmlFor="inv-name">Item Name</Label>
              <Input
                id="inv-name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-price">Selling Price ({currency})</Label>
              <Input
                id="inv-price"
                type="number"
                min="0"
                step="any"
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            {canViewCostPrice && (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-cost">Purchase Cost ({currency})</Label>
                <Input
                  id="inv-cost"
                  type="number"
                  min="0"
                  step="any"
                  value={cost}
                  onChange={(e) => {
                    setCost(e.target.value);
                    setDirty(true);
                  }}
                />
              </div>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-stock">Stock</Label>
              <Input
                id="inv-stock"
                type="number"
                min="0"
                step="any"
                value={stock}
                onChange={(e) => {
                  setStock(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-unit">Unit</Label>
              <Input
                id="inv-unit"
                value={unit}
                onChange={(e) => {
                  setUnit(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-barcode">Barcode</Label>
              <Input
                id="inv-barcode"
                value={barcode}
                onChange={(e) => {
                  setBarcode(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-threshold">Low-Stock Alert Threshold</Label>
              <Input
                id="inv-threshold"
                type="number"
                min="0"
                value={threshold}
                onChange={(e) => {
                  setThreshold(e.target.value);
                  setDirty(true);
                }}
              />
            </div>
          </div>

          {formErr && (
            <Alert variant="destructive">
              <AlertDescription>{formErr}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" onClick={() => void handleSave()}>
              Save Item
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Restock Dialog */}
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
            {canViewCostPrice && (
              <>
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
                  <Label htmlFor="restock-gst">Add GST to unit cost (%)</Label>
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
                        getStock(restockTarget),
                        Number(restockTarget.purchase_price || 0),
                        Number.parseFloat(restockQty) || 0,
                        includeGst
                          ? applyGst(Number.parseFloat(restockCost) || 0, Number.parseFloat(gstPct) || 0)
                          : Number.parseFloat(restockCost) || 0,
                      ),
                      currency,
                      locale,
                    )}
                  </p>
                )}
              </>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              onClick={async () => {
                if (!restockTarget) return;
                const qty = Number.parseFloat(restockQty) || 0;
                if (qty <= 0) return;
                const rawCost = Number.parseFloat(restockCost) || 0;
                const unitCost = includeGst ? applyGst(rawCost, Number.parseFloat(gstPct) || 0) : rawCost;
                await onRestockItem(restockTarget, qty, unitCost);
                setRestockTarget(null);
              }}
            >
              Confirm Restock
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DirtyGuardDialog
        open={dirtyConfirmOpen}
        onOpenChange={setDirtyConfirmOpen}
        onConfirmDiscard={() => {
          setDirtyConfirmOpen(false);
          setDirty(false);
          setFormOpen(false);
        }}
      />
    </div>
  );
}
