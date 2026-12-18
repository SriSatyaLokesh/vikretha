import { useEffect, useMemo, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type { BatchEntryInput } from '@/lib/batches';
import {
  computeBatchTotals,
  getInventoryStockTotal,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { DirtyGuardDialog } from '@/components/common/DirtyGuardDialog';

interface NewBatchRowDraft {
  uid: string;
  itemId: string;
  sizeKey: string;
  qty: string;
  unitCost: string;
}

let _batchRowSeq = 0;
function nextRowUid(): string {
  _batchRowSeq += 1;
  return `batch-row-${_batchRowSeq}`;
}

export interface NewBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: InventoryItemRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onCreateBatch: (input: {
    date: string;
    label: string;
    entries: BatchEntryInput[];
    skipInventoryUpdate: boolean;
  }) => Promise<void>;
}

/** Modal for receiving a new stock batch with multi-row item & optional size allocation. */
export function NewBatchDialog({
  open,
  onOpenChange,
  items,
  canViewCostPrice,
  currency,
  locale,
  onCreateBatch,
}: NewBatchDialogProps) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [label, setLabel] = useState('');
  const [rows, setRows] = useState<NewBatchRowDraft[]>(() => [
    { uid: nextRowUid(), itemId: '', sizeKey: '', qty: '', unitCost: '' },
  ]);
  const [dirty, setDirty] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDate(new Date().toISOString().slice(0, 10));
      setLabel('');
      setRows([{ uid: nextRowUid(), itemId: '', sizeKey: '', qty: '', unitCost: '' }]);
      setDirty(false);
      setDirtyConfirmOpen(false);
      setErr('');
      setSaving(false);
    }
  }, [open]);

  const sortedItems = useMemo(
    () => [...items].sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''))),
    [items],
  );

  const itemsById = useMemo(() => {
    const map = new Map<string, InventoryItemRecord>();
    for (const it of items) map.set(it.id, it);
    return map;
  }, [items]);

  const collectedEntries = useMemo<BatchEntryInput[]>(() => {
    const out: BatchEntryInput[] = [];
    for (const row of rows) {
      const inv = itemsById.get(row.itemId);
      if (!inv) continue;
      const qty = Number.parseInt(row.qty, 10);
      const rawCost = Number.parseFloat(row.unitCost);
      const unitCost = canViewCostPrice ? rawCost : Number(inv.purchase_price || 0);
      if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(unitCost) || unitCost < 0) continue;
      const sizeKey = row.sizeKey || null;
      const sizeLabel = sizeKey ? inv.sizes?.[sizeKey]?.label || sizeKey : null;
      out.push({
        item_id: inv.id,
        name: sizeLabel ? `${inv.name || ''} (${sizeLabel})` : String(inv.name || ''),
        size_key: sizeKey,
        qty_bought: qty,
        unit_cost: unitCost,
        selling_price_at_purchase: Number(inv.price || 0),
      });
    }
    return out;
  }, [canViewCostPrice, itemsById, rows]);

  const totals = useMemo(() => computeBatchTotals(collectedEntries), [collectedEntries]);

  function requestClose() {
    if (saving) return;
    if (dirty) {
      setDirtyConfirmOpen(true);
      return;
    }
    onOpenChange(false);
  }

  function handleItemChange(uid: string, nextItemId: string) {
    const inv = itemsById.get(nextItemId);
    const sizeEntries =
      inv?.hasSizes && inv.sizes && typeof inv.sizes === 'object' ? Object.keys(inv.sizes) : [];
    setRows((prev) =>
      prev.map((r) => {
        if (r.uid !== uid) return r;
        const nextCost =
          canViewCostPrice && inv?.purchase_price != null && !r.unitCost
            ? String(inv.purchase_price)
            : r.unitCost;
        return {
          ...r,
          itemId: nextItemId,
          sizeKey: sizeEntries.length > 0 ? sizeEntries[0] : '',
          unitCost: nextItemId ? nextCost : r.unitCost,
        };
      }),
    );
    setDirty(true);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    setErr('');

    if (!date) {
      setErr('Please select a batch date.');
      return;
    }

    for (const row of rows) {
      if (!row.itemId) continue;
      const q = Number.parseInt(row.qty, 10);
      if (!Number.isFinite(q) || q <= 0) {
        setErr('Enter a positive quantity for each selected item.');
        return;
      }
      if (canViewCostPrice) {
        const c = Number.parseFloat(row.unitCost);
        if (!Number.isFinite(c) || c < 0) {
          setErr('Unit cost must be 0 or more.');
          return;
        }
      }
    }

    if (collectedEntries.length === 0 && !label.trim()) {
      setErr('Enter a Batch Label or add at least one item.');
      return;
    }

    setSaving(true);
    try {
      await onCreateBatch({
        date,
        label: label.trim(),
        entries: collectedEntries,
        skipInventoryUpdate: collectedEntries.length === 0,
      });
      setDirty(false);
      onOpenChange(false);
    } catch (error) {
      setErr((error as Error).message || 'Failed to save batch.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next) requestClose();
          else onOpenChange(true);
        }}
      >
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Receive Stock Batch</DialogTitle>
            <DialogDescription>
              Record incoming stock items and update inventory quantities.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-4">
            <div className="grid gap-3 sm:grid-cols-[1fr_1.4fr]">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="nb-date">Batch Date *</Label>
                <Input
                  id="nb-date"
                  type="date"
                  required
                  value={date}
                  onChange={(e) => {
                    setDate(e.target.value);
                    setDirty(true);
                  }}
                />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="nb-label">Batch Label / Supplier (optional)</Label>
                <Input
                  id="nb-label"
                  type="text"
                  placeholder="e.g. Morning Wholesale"
                  value={label}
                  onChange={(e) => {
                    setLabel(e.target.value);
                    setDirty(true);
                  }}
                />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Batch Items
                </span>
              </div>

              <div className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-0.5">
                {rows.map((row, idx) => {
                  const inv = itemsById.get(row.itemId);
                  const sizeEntries =
                    inv?.hasSizes && inv.sizes && typeof inv.sizes === 'object'
                      ? Object.entries(inv.sizes)
                      : [];
                  const hasItemSizes = sizeEntries.length > 0;

                  return (
                    <div
                      key={row.uid}
                      className="grid grid-cols-1 gap-2 rounded-lg border border-border bg-muted/30 p-2.5 sm:grid-cols-[1fr_auto] sm:items-center"
                    >
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                        <div className={hasItemSizes ? 'sm:col-span-5' : 'sm:col-span-6'}>
                          <select
                            aria-label={`Batch item ${idx + 1}`}
                            className="h-9 w-full rounded-lg border border-input bg-card px-2.5 text-sm text-card-foreground"
                            value={row.itemId}
                            onChange={(e) => handleItemChange(row.uid, e.target.value)}
                          >
                            <option value="">Select item...</option>
                            {sortedItems.map((it) => (
                              <option key={it.id} value={it.id}>
                                {it.name} (Stk: {getInventoryStockTotal(it)})
                              </option>
                            ))}
                          </select>
                        </div>

                        {hasItemSizes && (
                          <div className="sm:col-span-3">
                            <select
                              aria-label={`Item size ${idx + 1}`}
                              className="h-9 w-full rounded-lg border border-input bg-card px-2 text-sm text-card-foreground"
                              value={row.sizeKey}
                              onChange={(e) => {
                                const nextSize = e.target.value;
                                setRows((prev) =>
                                  prev.map((r) => (r.uid === row.uid ? { ...r, sizeKey: nextSize } : r)),
                                );
                                setDirty(true);
                              }}
                            >
                              {sizeEntries.map(([k, s]) => (
                                <option key={k} value={k}>
                                  {s?.label || k}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}

                        <div className={canViewCostPrice ? (hasItemSizes ? 'sm:col-span-2' : 'sm:col-span-3') : (hasItemSizes ? 'sm:col-span-4' : 'sm:col-span-6')}>
                          <Input
                            aria-label={`Item quantity ${idx + 1}`}
                            type="number"
                            min={1}
                            step={1}
                            placeholder="Qty"
                            className="h-9 tabular-nums"
                            value={row.qty}
                            onChange={(e) => {
                              const nextQty = e.target.value;
                              setRows((prev) =>
                                prev.map((r) => (r.uid === row.uid ? { ...r, qty: nextQty } : r)),
                              );
                              setDirty(true);
                            }}
                          />
                        </div>

                        {canViewCostPrice && (
                          <div className={hasItemSizes ? 'sm:col-span-2' : 'sm:col-span-3'}>
                            <Input
                              aria-label={`Unit cost ${idx + 1}`}
                              type="number"
                              min={0}
                              step="0.01"
                              placeholder="Unit Cost"
                              className="h-9 tabular-nums"
                              value={row.unitCost}
                              onChange={(e) => {
                                const nextCost = e.target.value;
                                setRows((prev) =>
                                  prev.map((r) =>
                                    r.uid === row.uid ? { ...r, unitCost: nextCost } : r,
                                  ),
                                );
                                setDirty(true);
                              }}
                            />
                          </div>
                        )}
                      </div>

                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Remove item row ${idx + 1}`}
                        disabled={rows.length <= 1}
                        onClick={() => {
                          if (rows.length <= 1) return;
                          setRows((prev) => prev.filter((r) => r.uid !== row.uid));
                          setDirty(true);
                        }}
                      >
                        <Trash2 className="size-4 text-destructive" />
                      </Button>
                    </div>
                  );
                })}
              </div>

              <div>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setRows((prev) => [
                      ...prev,
                      { uid: nextRowUid(), itemId: '', sizeKey: '', qty: '', unitCost: '' },
                    ]);
                    setDirty(true);
                  }}
                >
                  <Plus className="size-4" />
                  Add Item Row
                </Button>
              </div>
            </div>

            {canViewCostPrice && (
              <div className="grid grid-cols-3 gap-2 rounded-lg border border-border bg-muted/40 p-3 text-center">
                <div>
                  <div className="text-xs text-muted-foreground">Total Cost</div>
                  <div className="text-sm font-bold tabular-nums">
                    {formatCurrency(totals.total_cost, currency, locale)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Projected Revenue</div>
                  <div className="text-sm font-bold tabular-nums">
                    {formatCurrency(totals.projected_revenue, currency, locale)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-muted-foreground">Projected Profit</div>
                  <div
                    className={`text-sm font-bold tabular-nums ${
                      totals.projected_profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'
                    }`}
                  >
                    {totals.projected_profit < 0 ? '-' : ''}
                    {formatCurrency(Math.abs(totals.projected_profit), currency, locale)}
                  </div>
                </div>
              </div>
            )}

            {err && (
              <Alert variant="destructive">
                <AlertDescription>{err}</AlertDescription>
              </Alert>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={requestClose}>
                Cancel
              </Button>
              <Button type="submit" disabled={saving} data-dialog-primary="true">
                {saving ? 'Saving Batch...' : 'Save Batch & Update Stock'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <DirtyGuardDialog
        open={dirtyConfirmOpen}
        onOpenChange={setDirtyConfirmOpen}
        onConfirmDiscard={() => {
          setDirtyConfirmOpen(false);
          setDirty(false);
          onOpenChange(false);
        }}
      />
    </>
  );
}

export interface EditBatchQtyDialogProps {
  batch: PurchaseBatchRecord | null;
  itemIdx: number | null;
  inventoryItems: InventoryItemRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onClose: () => void;
  onSave: (params: {
    batchDoc: PurchaseBatchRecord;
    itemIdx: number;
    newQtyBought: number;
    newUnitCost?: number;
  }) => Promise<void>;
}

/** Modal to adjust bought quantity and unit cost for a single batch line item. */
export function EditBatchQtyDialog({
  batch,
  itemIdx,
  inventoryItems,
  canViewCostPrice,
  currency,
  onClose,
  onSave,
}: EditBatchQtyDialogProps) {
  const entry = batch && itemIdx != null ? (batch.items || [])[itemIdx] ?? null : null;
  const isOpen = Boolean(batch && entry && itemIdx != null);

  const [boughtVal, setBoughtVal] = useState('');
  const [costVal, setCostVal] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const oldBought = Number(entry?.qty_bought || 0);
  const qtySold = Number(entry?.qty_sold || 0);
  const oldCost = Number(entry?.unit_cost || 0);

  useEffect(() => {
    if (isOpen && entry) {
      setBoughtVal(String(Number(entry.qty_bought || 0)));
      setCostVal(String(Number(entry.unit_cost || 0)));
      setErr('');
      setSaving(false);
    }
  }, [entry, isOpen]);

  const invItem = useMemo(
    () => (entry?.item_id ? inventoryItems.find((it) => it.id === entry.item_id) : undefined),
    [entry?.item_id, inventoryItems],
  );

  const parsedBought = Number.parseInt(boughtVal, 10);
  const isValidQty = Number.isFinite(parsedBought) && parsedBought >= qtySold;
  const delta = isValidQty ? parsedBought - oldBought : 0;
  const newRemaining = isValidQty ? parsedBought - qtySold : 0;
  const curInvStock = invItem
    ? entry?.size_key && invItem.sizes?.[entry.size_key]
      ? Number(invItem.sizes[entry.size_key].stock || 0)
      : Number(invItem.stock ?? getInventoryStockTotal(invItem))
    : null;
  const deltaText =
    delta === 0
      ? 'No stock change'
      : delta > 0
        ? `+${delta} to inventory`
        : `${delta} from inventory`;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!batch || itemIdx == null || !entry || saving) return;
    setErr('');

    const nextBought = Number.parseInt(boughtVal, 10);
    if (!Number.isFinite(nextBought) || nextBought < qtySold) {
      setErr(`Bought quantity must be at least ${qtySold} (already sold).`);
      return;
    }

    let nextCost: number | undefined;
    if (canViewCostPrice) {
      const parsedCost = Number.parseFloat(costVal);
      if (!Number.isFinite(parsedCost) || parsedCost < 0) {
        setErr('Unit cost must be 0 or more.');
        return;
      }
      nextCost = parsedCost;
    }

    setSaving(true);
    try {
      await onSave({
        batchDoc: batch,
        itemIdx,
        newQtyBought: nextBought,
        newUnitCost: nextCost,
      });
      onClose();
    } catch (error) {
      setErr((error as Error).message || 'Failed to update batch quantity.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit Batch Qty — {entry?.name || 'Item'}</DialogTitle>
          <DialogDescription>
            Batch: <strong className="text-foreground">{batch?.label || batch?.batch_id || batch?.id}</strong>
            {entry?.size_key ? (
              <>
                {' '}
                · Size: <strong className="text-foreground">{entry.size_key}</strong>
              </>
            ) : null}{' '}
            · Already sold: <strong className="text-foreground">{qtySold}</strong>
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="edit-batch-bought">Bought Quantity (min {qtySold})</Label>
            <Input
              id="edit-batch-bought"
              type="number"
              min={qtySold}
              step={1}
              className="tabular-nums"
              value={boughtVal}
              onChange={(e) => setBoughtVal(e.target.value)}
            />
          </div>

          {canViewCostPrice && (
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="edit-batch-cost">Unit Cost ({currency})</Label>
              <Input
                id="edit-batch-cost"
                type="number"
                min={0}
                step="0.01"
                className="tabular-nums"
                value={costVal}
                onChange={(e) => setCostVal(e.target.value)}
              />
            </div>
          )}

          <div className="rounded-lg border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {isValidQty ? (
              <>
                New batch remaining: <strong className="text-foreground">{newRemaining}</strong> ·{' '}
                {deltaText}
                {curInvStock != null && (
                  <>
                    {' '}
                    (Item stock: {curInvStock} →{' '}
                    <strong className="text-foreground">{Math.max(0, curInvStock + delta)}</strong>)
                  </>
                )}
              </>
            ) : (
              `Enter a quantity of ${qtySold} or more.`
            )}
          </div>

          {err && (
            <Alert variant="destructive">
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} data-dialog-primary="true">
              {saving ? 'Saving...' : 'Save Changes'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export interface TagItemsToBatchDialogProps {
  batch: PurchaseBatchRecord | null;
  items: InventoryItemRecord[];
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onClose: () => void;
  onTagItems: (params: {
    batchDoc: PurchaseBatchRecord;
    entries: BatchEntryInput[];
  }) => Promise<void>;
}

/** Modal to tag existing inventory items onto an open batch without changing item stock. */
export function TagItemsToBatchDialog({
  batch,
  items,
  batches,
  canViewCostPrice,
  currency,
  locale,
  onClose,
  onTagItems,
}: TagItemsToBatchDialogProps) {
  const isOpen = Boolean(batch);
  const [searchQ, setSearchQ] = useState('');
  const [showAll, setShowAll] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [drafts, setDrafts] = useState<Record<string, { qty: string; unitCost: string }>>({});
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const allocatedByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const b of batches) {
      if (b.status === 'sold_out') continue;
      for (const bi of b.items || []) {
        const rem = Number(
          bi.qty_remaining != null
            ? bi.qty_remaining
            : Number(bi.qty_bought || 0) - Number(bi.qty_sold || 0),
        );
        if (rem > 0 && bi.item_id) {
          map.set(bi.item_id, (map.get(bi.item_id) || 0) + rem);
        }
      }
    }
    return map;
  }, [batches]);

  useEffect(() => {
    if (isOpen && batch) {
      setSearchQ('');
      setShowAll(false);
      setSelectedIds(new Set());
      setDrafts({});
      setErr('');
      setSaving(false);
    }
  }, [batch, isOpen]);

  const existingIds = useMemo(
    () => new Set((batch?.items || []).map((it) => it.item_id).filter(Boolean)),
    [batch],
  );

  const filteredItems = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return [...items]
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')))
      .filter((it) => {
        if (existingIds.has(it.id)) return false;
        if (!showAll && it.batch_id) return false;
        if (q) {
          const nameMatch = String(it.name || '').toLowerCase().includes(q);
          const barcodeMatch = String(it.barcode || '').toLowerCase().includes(q);
          if (!nameMatch && !barcodeMatch) return false;
        }
        return true;
      });
  }, [existingIds, items, searchQ, showAll]);

  function getItemDefaults(item: InventoryItemRecord) {
    const stock = getInventoryStockTotal(item);
    const allocated = allocatedByItem.get(item.id) || 0;
    const unallocated = Math.max(0, stock - allocated);
    const defaultQty = unallocated > 0 ? unallocated : stock;
    return {
      stock,
      allocated,
      qty: drafts[item.id]?.qty ?? String(defaultQty),
      unitCost: drafts[item.id]?.unitCost ?? String(Number(item.purchase_price || 0)),
    };
  }

  async function handleSubmit() {
    if (!batch || saving) return;
    setErr('');

    const entries: BatchEntryInput[] = [];
    for (const item of items) {
      if (!selectedIds.has(item.id)) continue;
      const d = getItemDefaults(item);
      const qty = Number.parseInt(d.qty, 10);
      if (!Number.isFinite(qty) || qty <= 0) continue;
      const unitCost = canViewCostPrice
        ? Number.parseFloat(d.unitCost) || 0
        : Number(item.purchase_price || 0);
      entries.push({
        item_id: item.id,
        name: String(item.name || ''),
        size_key: null,
        qty_bought: qty,
        unit_cost: Math.max(0, unitCost),
        selling_price_at_purchase: Number(item.price || 0),
      });
    }

    if (entries.length === 0) {
      setErr('Select at least one item with Qty > 0.');
      return;
    }

    setSaving(true);
    try {
      await onTagItems({ batchDoc: batch, entries });
      onClose();
    } catch (error) {
      setErr((error as Error).message || 'Failed to tag items.');
    } finally {
      setSaving(false);
    }
  }

  const batchTitle = batch?.label || batch?.batch_id || batch?.id || '';

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && !saving && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Tag Items → {batchTitle}</DialogTitle>
          <DialogDescription>
            Link existing inventory items to this batch without changing their stock count.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              type="search"
              aria-label="Search items to tag"
              placeholder="Search items..."
              className="flex-1 min-w-44"
              value={searchQ}
              onChange={(e) => setSearchQ(e.target.value)}
            />
            <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <Checkbox
                checked={showAll}
                onCheckedChange={(v) => setShowAll(Boolean(v))}
              />
              <span>Show all items (including already tagged)</span>
            </label>
          </div>

          <div className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-0.5">
            {filteredItems.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                No untagged items found.
              </p>
            ) : (
              filteredItems.map((it) => {
                const d = getItemDefaults(it);
                const checked = selectedIds.has(it.id);
                return (
                  <div
                    key={it.id}
                    className={`grid items-center gap-2.5 rounded-lg border border-border bg-muted/20 p-2.5 ${
                      canViewCostPrice
                        ? 'grid-cols-[auto_1fr_76px_92px]'
                        : 'grid-cols-[auto_1fr_76px]'
                    }`}
                  >
                    <Checkbox
                      aria-label={`Select ${it.name}`}
                      checked={checked}
                      onCheckedChange={(val) => {
                        setSelectedIds((prev) => {
                          const next = new Set(prev);
                          if (val) next.add(it.id);
                          else next.delete(it.id);
                          return next;
                        });
                      }}
                    />
                    <div className="min-w-0">
                      <div className="truncate text-sm font-medium">{it.name}</div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        Stock: {d.stock} · Allocated: {d.allocated}/{d.stock} · Sell:{' '}
                        {formatCurrency(Number(it.price || 0), currency, locale)}
                      </div>
                    </div>
                    <Input
                      type="number"
                      min={1}
                      step={1}
                      aria-label={`Tag quantity for ${it.name}`}
                      title="Qty"
                      className="h-8 px-2 text-xs tabular-nums"
                      value={d.qty}
                      onChange={(e) => {
                        const val = e.target.value;
                        setDrafts((prev) => ({
                          ...prev,
                          [it.id]: {
                            qty: val,
                            unitCost: prev[it.id]?.unitCost ?? d.unitCost,
                          },
                        }));
                      }}
                    />
                    {canViewCostPrice && (
                      <Input
                        type="number"
                        min={0}
                        step="0.01"
                        aria-label={`Unit cost for ${it.name}`}
                        title="Unit Cost"
                        className="h-8 px-2 text-xs tabular-nums"
                        value={d.unitCost}
                        onChange={(e) => {
                          const val = e.target.value;
                          setDrafts((prev) => ({
                            ...prev,
                            [it.id]: {
                              qty: prev[it.id]?.qty ?? d.qty,
                              unitCost: val,
                            },
                          }));
                        }}
                      />
                    )}
                  </div>
                );
              })
            )}
          </div>

          {err && (
            <Alert variant="destructive">
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={saving}
            data-dialog-primary="true"
            onClick={() => void handleSubmit()}
          >
            {saving ? 'Tagging...' : 'Tag Selected Items to Batch'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface DeleteBatchDialogProps {
  batch: PurchaseBatchRecord | null;
  onClose: () => void;
  onConfirmDelete: (params: {
    batchDoc: PurchaseBatchRecord;
    deleteItems: boolean;
  }) => Promise<void>;
}

/** Confirmation modal for deleting a batch with optional inventory item removal/re-WAC. */
export function DeleteBatchDialog({
  batch,
  onClose,
  onConfirmDelete,
}: DeleteBatchDialogProps) {
  const isOpen = Boolean(batch);
  const [deleteItems, setDeleteItems] = useState(false);
  const [err, setErr] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setDeleteItems(false);
      setErr('');
      setDeleting(false);
    }
  }, [batch, isOpen]);

  const batchTitle = batch?.label || batch?.batch_id || batch?.id || '';
  const itemCount = (batch?.items || []).length;

  async function handleConfirm() {
    if (!batch || deleting) return;
    setErr('');
    setDeleting(true);
    try {
      await onConfirmDelete({ batchDoc: batch, deleteItems });
      onClose();
    } catch (error) {
      setErr((error as Error).message || 'Failed to delete batch.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <Dialog open={isOpen} onOpenChange={(next) => !next && !deleting && onClose()}>
      <DialogContent className="sm:max-w-md" hideClose>
        <DialogHeader>
          <DialogTitle>Delete Batch — {batchTitle}</DialogTitle>
          <DialogDescription>
            Are you sure you want to delete batch <strong>{batchTitle}</strong>
            {batch?.date ? ` (${batch.date})` : ''} with <strong>{itemCount}</strong> line{' '}
            {itemCount === 1 ? 'item' : 'items'}?
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-col gap-3">
          <label className="flex cursor-pointer items-start gap-2.5 rounded-lg border border-border bg-muted/30 p-3">
            <Checkbox
              id="del-batch-delete-items"
              checked={deleteItems}
              onCheckedChange={(v) => setDeleteItems(Boolean(v))}
              className="mt-0.5"
            />
            <span className="flex flex-col gap-1 text-sm leading-snug">
              <span className="font-semibold">Also delete items from inventory</span>
              <span className="text-xs text-muted-foreground">
                Unchecked (default): items are detagged and remain in inventory.
                <br />
                Checked: exclusive items are deleted; items shared with other batches have this
                batch&apos;s remaining stock subtracted and WAC recalculated.
              </span>
            </span>
          </label>

          {err && (
            <Alert variant="destructive">
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={deleting}>
            Cancel
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={deleting}
            onClick={() => void handleConfirm()}
          >
            {deleting ? 'Deleting...' : 'Delete Batch'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export interface BatchModalsProps {
  items: InventoryItemRecord[];
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  newBatchOpen: boolean;
  onNewBatchOpenChange: (open: boolean) => void;
  onCreateBatch: NewBatchDialogProps['onCreateBatch'];
  editTarget: { batch: PurchaseBatchRecord; itemIdx: number } | null;
  onCloseEditTarget: () => void;
  onEditBatchQty: EditBatchQtyDialogProps['onSave'];
  tagTarget: PurchaseBatchRecord | null;
  onCloseTagTarget: () => void;
  onTagItems: TagItemsToBatchDialogProps['onTagItems'];
  deleteTarget: PurchaseBatchRecord | null;
  onCloseDeleteTarget: () => void;
  onDeleteBatch: DeleteBatchDialogProps['onConfirmDelete'];
}

/** Convenience wrapper bundling all four batch management modals. */
export function BatchModals({
  items,
  batches,
  canViewCostPrice,
  currency,
  locale,
  newBatchOpen,
  onNewBatchOpenChange,
  onCreateBatch,
  editTarget,
  onCloseEditTarget,
  onEditBatchQty,
  tagTarget,
  onCloseTagTarget,
  onTagItems,
  deleteTarget,
  onCloseDeleteTarget,
  onDeleteBatch,
}: BatchModalsProps) {
  return (
    <>
      <NewBatchDialog
        open={newBatchOpen}
        onOpenChange={onNewBatchOpenChange}
        items={items}
        canViewCostPrice={canViewCostPrice}
        currency={currency}
        locale={locale}
        onCreateBatch={onCreateBatch}
      />
      <EditBatchQtyDialog
        batch={editTarget?.batch ?? null}
        itemIdx={editTarget?.itemIdx ?? null}
        inventoryItems={items}
        canViewCostPrice={canViewCostPrice}
        currency={currency}
        locale={locale}
        onClose={onCloseEditTarget}
        onSave={onEditBatchQty}
      />
      <TagItemsToBatchDialog
        batch={tagTarget}
        items={items}
        batches={batches}
        canViewCostPrice={canViewCostPrice}
        currency={currency}
        locale={locale}
        onClose={onCloseTagTarget}
        onTagItems={onTagItems}
      />
      <DeleteBatchDialog
        batch={deleteTarget}
        onClose={onCloseDeleteTarget}
        onConfirmDelete={onDeleteBatch}
      />
    </>
  );
}
