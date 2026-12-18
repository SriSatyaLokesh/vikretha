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
  purchase_price?: number;
  stock?: number;
  unit: string;
  barcode: string;
  threshold: number;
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

function getThreshold(item: InventoryItemRecord): number {
  const val = item.threshold ?? item.lowStockThreshold ?? 5;
  const num = Number(val);
  return Number.isFinite(num) ? num : 5;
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
  const [editingItem, setEditingItem] = useState<InventoryItemRecord | null>(null);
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
  const [saving, setSaving] = useState(false);

  // Restock Modal state
  const [restockTarget, setRestockTarget] = useState<InventoryItemRecord | null>(null);
  const [restockQty, setRestockQty] = useState('');
  const [restockCost, setRestockCost] = useState('');
  const [includeGst, setIncludeGst] = useState(false);
  const [gstPct, setGstPct] = useState('18');
  const [restockErr, setRestockErr] = useState('');
  const [restocking, setRestocking] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<InventoryItemRecord | null>(null);
  const [deleting, setDeleting] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return items.filter((it) => {
      const s = getStock(it);
      const low = getThreshold(it);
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
    setEditingItem(null);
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
    setEditingItem(item);
    setName(String(item.name || ''));
    setPrice(String(item.price ?? ''));
    setCost(String(item.purchase_price ?? ''));
    setStock(String(getStock(item)));
    setUnit(String(item.unit || 'pcs'));
    setBarcode(String(item.barcode || ''));
    setThreshold(String(getThreshold(item)));
    setDirty(false);
    setFormErr('');
    setFormOpen(true);
  }

  async function handleSave() {
    if (saving) return;
    const cleanName = name.trim();
    const sellNum = Number.parseFloat(price);
    const costNum = Number.parseFloat(cost);
    const stockNum = stock.trim() === '' ? 0 : Number.parseFloat(stock);
    const parsedThreshold = Number.parseFloat(threshold);
    const thresholdNum = Number.isFinite(parsedThreshold) && parsedThreshold >= 0 ? parsedThreshold : 5;
    const cleanBarcode = barcode.trim();

    if (!cleanName) {
      setFormErr('Item name is required.');
      return;
    }
    if (!Number.isFinite(sellNum) || sellNum <= 0) {
      setFormErr('Selling price must be greater than 0.');
      return;
    }
    if (!editingItem?.hasSizes && (!Number.isFinite(stockNum) || stockNum < 0)) {
      setFormErr('Stock must be 0 or greater.');
      return;
    }
    if (canViewCostPrice && cost.trim() !== '' && (!Number.isFinite(costNum) || costNum < 0)) {
      setFormErr('Purchase cost cannot be negative.');
      return;
    }
    if (cleanBarcode && isBarcodeDuplicate(items, cleanBarcode, editingItem?.id || null)) {
      setFormErr(`Barcode "${cleanBarcode}" is already used by another item.`);
      return;
    }

    setFormErr('');
    setSaving(true);
    try {
      const payload: InventoryItemFormValues = {
        id: editingItem?.id,
        name: cleanName,
        price: sellNum,
        unit: unit.trim() || 'pcs',
        barcode: cleanBarcode,
        threshold: thresholdNum,
      };
      if (!editingItem?.hasSizes) {
        payload.stock = stockNum;
      }
      if (canViewCostPrice) {
        payload.purchase_price = Number.isFinite(costNum) ? costNum : 0;
      } else if (!editingItem) {
        payload.purchase_price = 0;
      }
      await onSaveItem(payload);
      setDirty(false);
      setFormOpen(false);
    } catch (err) {
      setFormErr((err as Error).message || 'Could not save inventory item.');
    } finally {
      setSaving(false);
    }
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
          const low = getThreshold(row.original);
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
                {!row.original.hasSizes && (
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
                      setRestockErr('');
                    }}
                  >
                    <PackagePlus className="size-4" />
                  </Button>
                )}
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
                onClick={() => setDeleteTarget(row.original)}
              >
                <Trash2 className="size-4 text-destructive" />
              </Button>
            )}
          </div>
        ),
      });
    }

    return cols;
  }, [canViewCostPrice, canEdit, canDelete, currency, locale]);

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
          const low = getThreshold(item);
          return (
            <div className="flex flex-col gap-2 rounded-xl border border-border bg-card p-3.5">
              <div className="flex items-center justify-between gap-3">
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
              {(canEdit || canDelete) && (
                <div className="flex items-center justify-end gap-1 border-t border-border pt-2">
                  {canEdit && !item.hasSizes && (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setRestockTarget(item);
                        setRestockQty('');
                        setRestockCost(String(item.purchase_price ?? ''));
                        setIncludeGst(false);
                        setRestockErr('');
                      }}
                    >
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
            <DialogTitle>{editingItem ? 'Edit Item' : 'Add Inventory Item'}</DialogTitle>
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
                disabled={Boolean(editingItem?.hasSizes)}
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
            <Button type="button" disabled={saving} onClick={() => void handleSave()}>
              {saving ? 'Saving...' : 'Save Item'}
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
              onClick={async () => {
                if (!restockTarget || restocking) return;
                const qty = Number.parseFloat(restockQty);
                if (!Number.isFinite(qty) || qty <= 0) {
                  setRestockErr('Enter a positive restock quantity.');
                  return;
                }
                const rawCost = Number.parseFloat(restockCost) || 0;
                const unitCost = canViewCostPrice
                  ? includeGst
                    ? applyGst(rawCost, Number.parseFloat(gstPct) || 0)
                    : rawCost
                  : Number(restockTarget.purchase_price || 0);
                setRestocking(true);
                setRestockErr('');
                try {
                  await onRestockItem(restockTarget, qty, unitCost);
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
