import { useEffect, useId, useMemo, useState } from 'react';
import { ChevronDown, ChevronUp, PackagePlus, Plus, X } from 'lucide-react';
import {
  applyGst,
  calculateUnitMargin,
  computeWAC,
  getInventoryStockTotal,
  getInventoryThreshold,
  isBarcodeDuplicate,
  slugifySizeKey,
  type InventoryItemRecord,
  type InventorySizeEntry,
  type InventoryVariant,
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
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group';
import { DirtyGuardDialog } from '@/components/common/DirtyGuardDialog';
import { ItemBatchBreakdownContent } from './ItemBatchBreakdownDialog';
import { QuickBatchDialog } from './QuickBatchDialog';
import type { InventoryItemFormValues, PendingRestockPayload, QuickBatchResult } from './types';

interface ColorSizeSubRow {
  uid: string;
  size: string;
  qty: string;
}

interface ColorVariantRow {
  uid: string;
  color: string;
  qty: string;
  sizes: ColorSizeSubRow[];
}

interface SizeVariantRow {
  uid: string;
  label: string;
  color: string;
  width: string;
  psi: string;
  stock: string;
}

let _rowSeq = 0;
function nextUid(prefix: string): string {
  _rowSeq += 1;
  return `${prefix}-${_rowSeq}`;
}

export interface ItemFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editingItem: InventoryItemRecord | null;
  items: InventoryItemRecord[];
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  canManageBatches: boolean;
  currency: string;
  locale: string;
  purchaseGstPct: number;
  sellingGstPct: number;
  onSaveItem: (values: InventoryItemFormValues) => Promise<void>;
  onQuickCreateBatch?: (input: { date: string; label: string }) => Promise<QuickBatchResult>;
}

export function ItemFormDialog({
  open,
  onOpenChange,
  editingItem,
  items,
  batches,
  canViewCostPrice,
  canManageBatches,
  currency,
  locale,
  purchaseGstPct,
  sellingGstPct,
  onSaveItem,
  onQuickCreateBatch,
}: ItemFormDialogProps) {
  const brandDatalistId = useId();
  const typeDatalistId = useId();

  const [name, setName] = useState('');
  const [brand, setBrand] = useState('');
  const [type, setType] = useState('');
  const [barcode, setBarcode] = useState('');
  const [barcodeBlurErr, setBarcodeBlurErr] = useState(false);

  const [unitType, setUnitType] = useState<'pieces' | 'other'>('pieces');
  const [customUnit, setCustomUnit] = useState('');
  const [color, setColor] = useState('');

  const [hasColors, setHasColors] = useState(false);
  const [hasColorsSizes, setHasColorsSizes] = useState(false);
  const [colorRows, setColorRows] = useState<ColorVariantRow[]>([]);

  const [hasSizes, setHasSizes] = useState(false);
  const [sizeRows, setSizeRows] = useState<SizeVariantRow[]>([]);

  const [stock, setStock] = useState('');
  const [price, setPrice] = useState('');
  const [sellingGstApplied, setSellingGstApplied] = useState(false);
  const [cost, setCost] = useState('');
  const [purchaseGstApplied, setPurchaseGstApplied] = useState(false);
  const [threshold, setThreshold] = useState('5');
  const [batchId, setBatchId] = useState('');

  // Embedded Restock Assistant (Edit mode + cost_price.view)
  const [restockOpen, setRestockOpen] = useState(false);
  const [restockAddQty, setRestockAddQty] = useState('');
  const [restockBatchCost, setRestockBatchCost] = useState('');
  const [restockGstApplied, setRestockGstApplied] = useState(false);
  const [restockLogBatch, setRestockLogBatch] = useState(true);
  const [restockBatchId, setRestockBatchId] = useState('__new__');
  const [pendingRestock, setPendingRestock] = useState<PendingRestockPayload | null>(null);

  // Quick Batch Modal target ('item' | 'restock' | null)
  const [quickBatchTarget, setQuickBatchTarget] = useState<'item' | 'restock' | null>(null);

  const [dirty, setDirty] = useState(false);
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);
  const [formErr, setFormErr] = useState('');
  const [saving, setSaving] = useState(false);

  const brandSuggestions = useMemo(
    () => Array.from(new Set(items.map((it) => String(it.brand || '').trim()).filter(Boolean))).sort(),
    [items],
  );
  const typeSuggestions = useMemo(
    () => Array.from(new Set(items.map((it) => String(it.type || '').trim()).filter(Boolean))).sort(),
    [items],
  );
  const openBatches = useMemo(
    () => batches.filter((b) => b.status !== 'sold_out'),
    [batches],
  );
  const selectableBatches = useMemo(
    () => (openBatches.length > 0 ? openBatches : batches),
    [openBatches, batches],
  );

  // Reset / pre-populate when dialog opens
  useEffect(() => {
    if (!open) return;
    setFormErr('');
    setBarcodeBlurErr(false);
    setSaving(false);
    setDirty(false);
    setRestockOpen(false);
    setRestockAddQty('');
    setRestockBatchCost('');
    setRestockGstApplied(false);
    setRestockLogBatch(true);
    setPendingRestock(null);

    if (editingItem) {
      setName(String(editingItem.name || ''));
      setBrand(String(editingItem.brand || ''));
      setType(String(editingItem.type || ''));
      setBarcode(String(editingItem.barcode || ''));
      setColor(String(editingItem.color || ''));

      const inferredUnitType: 'pieces' | 'other' =
        editingItem.unitType === 'pieces' || editingItem.unitType === 'other'
          ? editingItem.unitType
          : !editingItem.unit || editingItem.unit === 'pcs'
            ? 'pieces'
            : 'other';
      setUnitType(inferredUnitType);
      setCustomUnit(inferredUnitType === 'other' ? String(editingItem.unit || '') : '');

      if (editingItem.has_colors && Array.isArray(editingItem.variants)) {
        setHasColors(true);
        const nestedSizes = Boolean(editingItem.has_sizes);
        setHasColorsSizes(nestedSizes);
        setHasSizes(false);
        setSizeRows([]);
        if (nestedSizes) {
          const grouped = new Map<string, ColorSizeSubRow[]>();
          for (const v of editingItem.variants) {
            const colKey = String(v.color || '');
            const arr = grouped.get(colKey) || [];
            arr.push({
              uid: nextUid('cs'),
              size: String(v.size || ''),
              qty: String(v.qty ?? v.stock ?? 0),
            });
            grouped.set(colKey, arr);
          }
          setColorRows(
            Array.from(grouped.entries()).map(([col, sizes]) => ({
              uid: nextUid('cr'),
              color: col,
              qty: '0',
              sizes,
            })),
          );
        } else {
          setColorRows(
            editingItem.variants.map((v) => ({
              uid: nextUid('cr'),
              color: String(v.color || ''),
              qty: String(v.qty ?? v.stock ?? 0),
              sizes: [],
            })),
          );
        }
        setStock(String(getInventoryStockTotal(editingItem)));
      } else if (editingItem.hasSizes && editingItem.sizes) {
        setHasColors(false);
        setHasColorsSizes(false);
        setColorRows([]);
        setHasSizes(true);
        setSizeRows(
          Object.values(editingItem.sizes).map((s) => ({
            uid: nextUid('sz'),
            label: String(s.label || ''),
            color: String(s.color || ''),
            width: String(s.width || ''),
            psi: String(s.psi || ''),
            stock: String(s.stock ?? 0),
          })),
        );
        setStock(String(getInventoryStockTotal(editingItem)));
      } else {
        setHasColors(false);
        setHasColorsSizes(false);
        setColorRows([]);
        setHasSizes(false);
        setSizeRows([]);
        setStock(String(editingItem.stock ?? 0));
      }

      if (editingItem.selling_gst_applied && editingItem.selling_base_price != null) {
        setPrice(String(editingItem.selling_base_price));
        setSellingGstApplied(true);
      } else {
        setPrice(editingItem.price != null ? String(editingItem.price) : '');
        setSellingGstApplied(false);
      }

      if (editingItem.purchase_gst_applied && editingItem.purchase_base_price != null) {
        setCost(String(editingItem.purchase_base_price));
        setPurchaseGstApplied(true);
      } else if (editingItem.purchase_price != null) {
        setCost(String(editingItem.purchase_price));
        setPurchaseGstApplied(false);
      } else {
        setCost('');
        setPurchaseGstApplied(false);
      }

      setThreshold(String(getInventoryThreshold(editingItem)));
      const existingBatchId = String(editingItem.batch_id || '');
      setBatchId(selectableBatches.some((b) => b.id === existingBatchId) ? existingBatchId : '');
      setRestockBatchId(
        existingBatchId && openBatches.some((b) => b.id === existingBatchId) ? existingBatchId : '__new__',
      );
    } else {
      setName('');
      setBrand('');
      setType('');
      setBarcode('');
      setUnitType('pieces');
      setCustomUnit('');
      setColor('');
      setHasColors(false);
      setHasColorsSizes(false);
      setColorRows([]);
      setHasSizes(false);
      setSizeRows([]);
      setStock('');
      setPrice('');
      setSellingGstApplied(false);
      setCost('');
      setPurchaseGstApplied(false);
      setThreshold('5');
      setBatchId(selectableBatches[0]?.id || '');
      setRestockBatchId('__new__');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editingItem?.id]);

  // Effective prices & margin preview
  const rawSellNum = Number.parseFloat(price);
  const effectiveSell =
    Number.isFinite(rawSellNum) && rawSellNum > 0
      ? sellingGstApplied
        ? applyGst(rawSellNum, sellingGstPct)
        : Math.round(rawSellNum * 100) / 100
      : NaN;

  const rawCostNum = Number.parseFloat(cost);
  const effectiveCost =
    Number.isFinite(rawCostNum) && rawCostNum >= 0
      ? purchaseGstApplied
        ? applyGst(rawCostNum, purchaseGstPct)
        : Math.round(rawCostNum * 100) / 100
      : null;

  const marginInfo =
    canViewCostPrice && effectiveSell > 0 && effectiveCost !== null && effectiveCost >= 0
      ? calculateUnitMargin(effectiveSell, effectiveCost)
      : null;

  // Restock Assistant previews
  const restockQtyNum = Number.parseInt(restockAddQty, 10);
  const restockRawCostNum = Number.parseFloat(restockBatchCost);
  const effectiveRestockCost =
    Number.isFinite(restockRawCostNum) && restockRawCostNum >= 0
      ? restockGstApplied
        ? applyGst(restockRawCostNum, purchaseGstPct)
        : Math.round(restockRawCostNum * 100) / 100
      : NaN;
  const curStockNum = Number.parseInt(stock, 10) || 0;
  const curCostNum = effectiveCost ?? 0;
  const canApplyRestock =
    Number.isFinite(restockQtyNum) &&
    restockQtyNum > 0 &&
    Number.isFinite(effectiveRestockCost) &&
    effectiveRestockCost >= 0;
  const previewNextWac = canApplyRestock
    ? computeWAC(curStockNum, curCostNum, restockQtyNum, effectiveRestockCost)
    : 0;

  function handleApplyRestock() {
    if (!canApplyRestock) return;
    const nextStock = curStockNum + restockQtyNum;
    setStock(String(nextStock));
    setCost(String(previewNextWac));
    setPurchaseGstApplied(false);
    if (restockLogBatch && canManageBatches) {
      setPendingRestock({
        qty: restockQtyNum,
        unit_cost: effectiveRestockCost,
        targetBatchId: restockBatchId || '__new__',
      });
    } else {
      setPendingRestock(null);
    }
    setDirty(true);
    setRestockOpen(false);
    setRestockAddQty('');
    setRestockBatchCost('');
    setRestockGstApplied(false);
  }

  async function handleSave() {
    if (saving) return;
    const cleanName = editingItem ? String(editingItem.name || '').trim() : name.trim();
    const thresholdNum = Number.parseInt(threshold, 10);
    const cleanBarcode = barcode.trim();

    if (!editingItem && !cleanName) {
      setFormErr('Item name is required.');
      return;
    }
    if (!Number.isFinite(effectiveSell) || effectiveSell <= 0) {
      setFormErr('Selling price must be greater than 0.');
      return;
    }
    if (Number.isNaN(thresholdNum) || thresholdNum < 0) {
      setFormErr('Threshold must be 0 or greater.');
      return;
    }
    if (canViewCostPrice && cost.trim() !== '' && (effectiveCost === null || effectiveCost < 0)) {
      setFormErr('Purchase cost cannot be negative.');
      return;
    }
    if (cleanBarcode && isBarcodeDuplicate(items, cleanBarcode, editingItem?.id || null)) {
      setFormErr(`Barcode "${cleanBarcode}" is already used by another item.`);
      return;
    }

    let finalUnit = 'pcs';
    let finalStock = 0;
    let finalHasSizes = false;
    let finalSizes: Record<string, InventorySizeEntry> | undefined;
    let finalVariants: InventoryVariant[] | null = null;

    if (hasColors) {
      finalUnit = 'pcs';
      finalHasSizes = false;
      if (colorRows.length === 0) {
        setFormErr('Add at least one color variant.');
        return;
      }
      finalVariants = [];
      if (hasColorsSizes) {
        for (const cr of colorRows) {
          const colorName = cr.color.trim();
          if (!colorName) {
            setFormErr('Each color row must have a color name.');
            return;
          }
          if (cr.sizes.length === 0) {
            setFormErr(`Color "${colorName}" must have at least one size.`);
            return;
          }
          for (const sr of cr.sizes) {
            const sizeName = sr.size.trim();
            const sizeQty = Number.parseInt(sr.qty, 10);
            if (!sizeName) {
              setFormErr('Each size must have a label.');
              return;
            }
            if (Number.isNaN(sizeQty) || sizeQty < 0) {
              setFormErr('Size qty must be 0 or more.');
              return;
            }
            finalVariants.push({ color: colorName, size: sizeName, qty: sizeQty });
          }
        }
      } else {
        for (const cr of colorRows) {
          const colorName = cr.color.trim();
          const colorQty = Number.parseInt(cr.qty, 10);
          if (!colorName) {
            setFormErr('Each color row must have a color name.');
            return;
          }
          if (Number.isNaN(colorQty) || colorQty < 0) {
            setFormErr('Color qty must be 0 or more.');
            return;
          }
          finalVariants.push({ color: colorName, qty: colorQty });
        }
      }
      finalStock = finalVariants.reduce((sum, v) => sum + Number(v.qty || 0), 0);
    } else if (unitType === 'pieces') {
      finalUnit = 'pcs';
      finalHasSizes = hasSizes;
      if (hasSizes) {
        if (sizeRows.length === 0) {
          setFormErr('Add at least one size variant.');
          return;
        }
        finalSizes = {};
        for (const sr of sizeRows) {
          const lbl = sr.label.trim();
          const col = sr.color.trim();
          const wid = sr.width.trim();
          const psi = sr.psi.trim();
          const stk = Number.parseInt(sr.stock, 10);
          if (!lbl) {
            setFormErr('Each size must have a label.');
            return;
          }
          if (Number.isNaN(stk) || stk < 0) {
            setFormErr('Size stock must be 0 or more.');
            return;
          }
          const key = slugifySizeKey(lbl, col);
          if (finalSizes[key]) {
            setFormErr(`Duplicate size/color combo: "${lbl}${col ? ` · ${col}` : ''}".`);
            return;
          }
          finalSizes[key] = {
            label: lbl,
            color: col || null,
            width: wid || null,
            psi: psi || null,
            stock: stk,
          };
        }
        finalStock = 0;
      } else {
        const parsedStock = stock.trim() === '' ? 0 : Number.parseFloat(stock);
        if (!Number.isFinite(parsedStock) || parsedStock < 0) {
          setFormErr('Stock must be 0 or greater.');
          return;
        }
        finalStock = parsedStock;
      }
    } else {
      finalUnit = customUnit.trim();
      if (!finalUnit) {
        setFormErr('Unit is required.');
        return;
      }
      const parsedStock = stock.trim() === '' ? 0 : Number.parseFloat(stock);
      if (!Number.isFinite(parsedStock) || parsedStock < 0) {
        setFormErr('Stock must be 0 or greater.');
        return;
      }
      finalStock = parsedStock;
      finalHasSizes = false;
    }

    const finalPurchasePrice = canViewCostPrice
      ? effectiveCost
      : editingItem?.purchase_price ?? null;
    const finalSellingGstApplied = sellingGstApplied;
    const finalSellingGstPct = finalSellingGstApplied ? sellingGstPct : 0;
    const finalSellingBasePrice = finalSellingGstApplied
      ? Math.round(rawSellNum * 100) / 100
      : null;

    const finalPurchaseGstApplied = canViewCostPrice
      ? Boolean(purchaseGstApplied && finalPurchasePrice !== null)
      : Boolean(editingItem?.purchase_gst_applied);
    const finalPurchaseGstPct = canViewCostPrice
      ? finalPurchaseGstApplied
        ? purchaseGstPct
        : 0
      : Number(editingItem?.purchase_gst_pct ?? 0);
    const finalPurchaseBasePrice = canViewCostPrice
      ? finalPurchaseGstApplied
        ? Math.round(rawCostNum * 100) / 100
        : null
      : editingItem?.purchase_base_price ?? null;

    setFormErr('');
    setSaving(true);
    try {
      await onSaveItem({
        id: editingItem?.id,
        name: cleanName,
        unitType: hasColors ? 'pieces' : unitType,
        unit: finalUnit,
        price: effectiveSell,
        stock: finalStock,
        threshold: thresholdNum,
        hasSizes: finalHasSizes,
        sizes: finalSizes,
        type: type.trim(),
        brand: brand.trim(),
        color: hasColors ? '' : color.trim(),
        has_colors: hasColors,
        has_sizes: hasColors && hasColorsSizes,
        variants: finalVariants,
        barcode: cleanBarcode,
        purchase_price: finalPurchasePrice,
        selling_gst_applied: finalSellingGstApplied,
        selling_gst_pct: finalSellingGstPct,
        selling_base_price: finalSellingBasePrice,
        purchase_gst_applied: finalPurchaseGstApplied,
        purchase_gst_pct: finalPurchaseGstPct,
        purchase_base_price: finalPurchaseBasePrice,
        costing_method: 'wac',
        batch_id: canManageBatches ? batchId || null : editingItem?.batch_id || null,
        pendingRestock,
      });
      setDirty(false);
      onOpenChange(false);
    } catch (err) {
      setFormErr((err as Error).message || 'Could not save inventory item.');
    } finally {
      setSaving(false);
    }
  }

  const queuedBatchLabel = useMemo(() => {
    if (!pendingRestock) return '';
    if (pendingRestock.targetBatchId === '__new__') return 'New batch';
    const b = openBatches.find((x) => x.id === pendingRestock.targetBatchId);
    return b ? b.label || b.batch_id || b.id : 'Selected batch';
  }, [pendingRestock, openBatches]);

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && dirty) {
            setDirtyConfirmOpen(true);
            return;
          }
          onOpenChange(next);
        }}
      >
        <DialogContent className="sm:w-[calc(100vw-2rem)] sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingItem ? `Edit: ${editingItem.name}` : 'Add Inventory Item'}</DialogTitle>
            <DialogDescription>
              Manage catalog details, variants, GST-inclusive pricing, stock, and batch assignment.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-3.5">
            {/* Name */}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="inv-name">Item Name</Label>
              <Input
                id="inv-name"
                readOnly={Boolean(editingItem)}
                className={editingItem ? 'opacity-65 cursor-not-allowed' : undefined}
                placeholder="Item name"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setDirty(true);
                }}
              />
              {editingItem && (
                <small className="text-xs text-muted-foreground">
                  Name is the item identifier — to rename, delete and re-add.
                </small>
              )}
            </div>

            {/* Brand & Type */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-brand">Brand</Label>
                <Input
                  id="inv-brand"
                  list={brandDatalistId}
                  placeholder="e.g. Nike, Samsung, Local"
                  value={brand}
                  onChange={(e) => {
                    setBrand(e.target.value);
                    setDirty(true);
                  }}
                />
                <datalist id={brandDatalistId}>
                  {brandSuggestions.map((b) => (
                    <option key={b} value={b} />
                  ))}
                </datalist>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-type">Type</Label>
                <Input
                  id="inv-type"
                  list={typeDatalistId}
                  placeholder="e.g. Doors, Windows, Hardware"
                  value={type}
                  onChange={(e) => {
                    setType(e.target.value);
                    setDirty(true);
                  }}
                />
                <datalist id={typeDatalistId}>
                  {typeSuggestions.map((t) => (
                    <option key={t} value={t} />
                  ))}
                </datalist>
              </div>
            </div>

            {/* Barcode & Flat Color */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="inv-barcode">Barcode (Optional)</Label>
                <Input
                  id="inv-barcode"
                  placeholder="e.g. 8901234567890"
                  value={barcode}
                  onChange={(e) => {
                    setBarcode(e.target.value);
                    setBarcodeBlurErr(false);
                    setDirty(true);
                  }}
                  onBlur={() => {
                    const clean = barcode.trim();
                    setBarcodeBlurErr(Boolean(clean && isBarcodeDuplicate(items, clean, editingItem?.id || null)));
                  }}
                />
                {barcodeBlurErr && (
                  <span className="text-xs text-destructive">
                    This barcode is already assigned to another item.
                  </span>
                )}
              </div>
              {!hasColors && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="inv-color">Color</Label>
                  <Input
                    id="inv-color"
                    placeholder="e.g. White, Grey"
                    value={color}
                    onChange={(e) => {
                      setColor(e.target.value);
                      setDirty(true);
                    }}
                  />
                </div>
              )}
            </div>

            {/* Unit segmented toggle */}
            <div className="flex flex-col gap-1.5">
              <Label>Unit</Label>
              <div className="flex flex-wrap items-center gap-2">
                <ToggleGroup
                  type="single"
                  value={unitType}
                  onValueChange={(v) => {
                    if (!v) return;
                    const next = v as 'pieces' | 'other';
                    setUnitType(next);
                    if (next === 'other') {
                      setHasSizes(false);
                    }
                    setDirty(true);
                  }}
                >
                  <ToggleGroupItem value="pieces">Pieces</ToggleGroupItem>
                  <ToggleGroupItem value="other">Other</ToggleGroupItem>
                </ToggleGroup>
                {unitType === 'other' && (
                  <Input
                    id="inv-unit-custom"
                    aria-label="Custom unit"
                    placeholder="e.g. kg / ltr / CG"
                    className="max-w-44"
                    value={customUnit}
                    onChange={(e) => {
                      setCustomUnit(e.target.value);
                      setDirty(true);
                    }}
                  />
                )}
              </div>
            </div>

            {/* Variant Toggles */}
            <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
              <div className="flex items-center gap-2">
                <Checkbox
                  id="inv-has-colors"
                  checked={hasColors}
                  onCheckedChange={(v) => {
                    const checked = Boolean(v);
                    setHasColors(checked);
                    if (!checked) {
                      setHasColorsSizes(false);
                    } else {
                      setHasSizes(false);
                      if (colorRows.length === 0) {
                        setColorRows([{ uid: nextUid('cr'), color: '', qty: '0', sizes: [] }]);
                      }
                    }
                    setDirty(true);
                  }}
                />
                <Label htmlFor="inv-has-colors" className="cursor-pointer">
                  Has Colors
                </Label>
              </div>

              <div className="flex items-center gap-2 pl-6">
                <Checkbox
                  id="inv-has-colors-sizes"
                  disabled={!hasColors}
                  checked={hasColors && hasColorsSizes}
                  onCheckedChange={(v) => {
                    const checked = Boolean(v);
                    setHasColorsSizes(checked);
                    if (checked) {
                      setColorRows((prev) =>
                        prev.map((row) =>
                          row.sizes.length === 0
                            ? { ...row, sizes: [{ uid: nextUid('cs'), size: '', qty: '0' }] }
                            : row,
                        ),
                      );
                    }
                    setDirty(true);
                  }}
                />
                <Label
                  htmlFor="inv-has-colors-sizes"
                  className={hasColors ? 'cursor-pointer' : 'text-muted-foreground'}
                >
                  Has Sizes
                </Label>
              </div>

              {unitType === 'pieces' && !hasColors && (
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="inv-has-sizes"
                    checked={hasSizes}
                    onCheckedChange={(v) => {
                      const checked = Boolean(v);
                      setHasSizes(checked);
                      if (checked && sizeRows.length === 0) {
                        setSizeRows([
                          { uid: nextUid('sz'), label: '', color: '', width: '', psi: '', stock: '0' },
                        ]);
                      }
                      setDirty(true);
                    }}
                  />
                  <Label htmlFor="inv-has-sizes" className="cursor-pointer">
                    Has sizes?
                  </Label>
                </div>
              )}
            </div>

            {/* Color Variants Builder */}
            {hasColors && (
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Color Variants
                </span>
                {colorRows.map((cr) => (
                  <div key={cr.uid} className="flex flex-col gap-2 rounded-lg bg-muted/40 p-2.5">
                    <div className="flex items-center gap-2">
                      <Input
                        aria-label="Color name"
                        placeholder="Color (e.g. Blue, Red)"
                        value={cr.color}
                        onChange={(e) => {
                          const val = e.target.value;
                          setColorRows((prev) =>
                            prev.map((r) => (r.uid === cr.uid ? { ...r, color: val } : r)),
                          );
                          setDirty(true);
                        }}
                      />
                      {!hasColorsSizes && (
                        <Input
                          aria-label="Color quantity"
                          type="number"
                          min="0"
                          placeholder="Qty"
                          className="w-24"
                          value={cr.qty}
                          onChange={(e) => {
                            const val = e.target.value;
                            setColorRows((prev) =>
                              prev.map((r) => (r.uid === cr.uid ? { ...r, qty: val } : r)),
                            );
                            setDirty(true);
                          }}
                        />
                      )}
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove color"
                        onClick={() => {
                          setColorRows((prev) => prev.filter((r) => r.uid !== cr.uid));
                          setDirty(true);
                        }}
                      >
                        <X className="size-4 text-destructive" />
                      </Button>
                    </div>

                    {hasColorsSizes && (
                      <div className="flex flex-col gap-1.5 pl-4">
                        {cr.sizes.map((sr) => (
                          <div key={sr.uid} className="flex items-center gap-2">
                            <Input
                              aria-label="Size label"
                              placeholder="Size (e.g. S, M, L, 38)"
                              value={sr.size}
                              onChange={(e) => {
                                const val = e.target.value;
                                setColorRows((prev) =>
                                  prev.map((r) =>
                                    r.uid === cr.uid
                                      ? {
                                          ...r,
                                          sizes: r.sizes.map((s) =>
                                            s.uid === sr.uid ? { ...s, size: val } : s,
                                          ),
                                        }
                                      : r,
                                  ),
                                );
                                setDirty(true);
                              }}
                            />
                            <Input
                              aria-label="Size quantity"
                              type="number"
                              min="0"
                              placeholder="Qty"
                              className="w-24"
                              value={sr.qty}
                              onChange={(e) => {
                                const val = e.target.value;
                                setColorRows((prev) =>
                                  prev.map((r) =>
                                    r.uid === cr.uid
                                      ? {
                                          ...r,
                                          sizes: r.sizes.map((s) =>
                                            s.uid === sr.uid ? { ...s, qty: val } : s,
                                          ),
                                        }
                                      : r,
                                  ),
                                );
                                setDirty(true);
                              }}
                            />
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-sm"
                              aria-label="Remove size"
                              onClick={() => {
                                setColorRows((prev) =>
                                  prev.map((r) =>
                                    r.uid === cr.uid
                                      ? { ...r, sizes: r.sizes.filter((s) => s.uid !== sr.uid) }
                                      : r,
                                  ),
                                );
                                setDirty(true);
                              }}
                            >
                              <X className="size-3.5 text-destructive" />
                            </Button>
                          </div>
                        ))}
                        <div>
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => {
                              setColorRows((prev) =>
                                prev.map((r) =>
                                  r.uid === cr.uid
                                    ? { ...r, sizes: [...r.sizes, { uid: nextUid('cs'), size: '', qty: '0' }] }
                                    : r,
                                ),
                              );
                              setDirty(true);
                            }}
                          >
                            <Plus className="size-3.5" />
                            + Add Size
                          </Button>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setColorRows((prev) => [
                        ...prev,
                        {
                          uid: nextUid('cr'),
                          color: '',
                          qty: '0',
                          sizes: hasColorsSizes ? [{ uid: nextUid('cs'), size: '', qty: '0' }] : [],
                        },
                      ]);
                      setDirty(true);
                    }}
                  >
                    <Plus className="size-3.5" />
                    + Add Color
                  </Button>
                </div>
              </div>
            )}

            {/* Standalone Size Variants Builder */}
            {!hasColors && unitType === 'pieces' && hasSizes && (
              <div className="flex flex-col gap-2 rounded-lg border border-border p-3">
                <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Size Variants
                </span>
                {sizeRows.map((sr) => (
                  <div
                    key={sr.uid}
                    className="grid grid-cols-[2fr_1fr_1fr_1fr_1fr_auto] items-center gap-1.5 rounded-lg bg-muted/40 p-2"
                  >
                    <Input
                      aria-label="Size label"
                      placeholder="Size (e.g. 8, L, 10x12)"
                      value={sr.label}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSizeRows((prev) =>
                          prev.map((r) => (r.uid === sr.uid ? { ...r, label: val } : r)),
                        );
                        setDirty(true);
                      }}
                    />
                    <Input
                      aria-label="Size color"
                      placeholder="Color"
                      value={sr.color}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSizeRows((prev) =>
                          prev.map((r) => (r.uid === sr.uid ? { ...r, color: val } : r)),
                        );
                        setDirty(true);
                      }}
                    />
                    <Input
                      aria-label="Size width"
                      placeholder="Width"
                      value={sr.width}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSizeRows((prev) =>
                          prev.map((r) => (r.uid === sr.uid ? { ...r, width: val } : r)),
                        );
                        setDirty(true);
                      }}
                    />
                    <Input
                      aria-label="Size PSI"
                      placeholder="PSI"
                      value={sr.psi}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSizeRows((prev) =>
                          prev.map((r) => (r.uid === sr.uid ? { ...r, psi: val } : r)),
                        );
                        setDirty(true);
                      }}
                    />
                    <Input
                      aria-label="Size quantity"
                      type="number"
                      min="0"
                      placeholder="Qty"
                      value={sr.stock}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSizeRows((prev) =>
                          prev.map((r) => (r.uid === sr.uid ? { ...r, stock: val } : r)),
                        );
                        setDirty(true);
                      }}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label="Remove size row"
                      onClick={() => {
                        setSizeRows((prev) => prev.filter((r) => r.uid !== sr.uid));
                        setDirty(true);
                      }}
                    >
                      <X className="size-4 text-destructive" />
                    </Button>
                  </div>
                ))}
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setSizeRows((prev) => [
                        ...prev,
                        { uid: nextUid('sz'), label: '', color: '', width: '', psi: '', stock: '0' },
                      ]);
                      setDirty(true);
                    }}
                  >
                    <Plus className="size-3.5" />
                    + Add size
                  </Button>
                </div>
              </div>
            )}

            {/* Flat Stock & Embedded Restock Assistant */}
            {!hasColors && !hasSizes && (
              <div className="flex flex-col gap-2">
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

                {editingItem && canViewCostPrice && (
                  <div className="flex flex-col gap-2">
                    <div>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        onClick={() => setRestockOpen((o) => !o)}
                      >
                        <PackagePlus className="size-3.5" />
                        {restockOpen ? 'Hide Restock Assistant' : '+ Restock Assistant'}
                        {restockOpen ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                      </Button>
                    </div>

                    {pendingRestock && (
                      <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
                        Queued restock: +{pendingRestock.qty} @{' '}
                        {formatCurrency(pendingRestock.unit_cost, currency, locale)} → {queuedBatchLabel} (click
                        Save Item to apply)
                      </p>
                    )}

                    {restockOpen && (
                      <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-muted/40 p-3">
                        <span className="text-xs font-semibold">
                          Restock & Moving Weighted Average Cost (WAC)
                        </span>
                        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                          <div className="flex flex-col gap-1">
                            <Label htmlFor="restock-assist-qty" className="text-xs">
                              Added Qty (+)
                            </Label>
                            <Input
                              id="restock-assist-qty"
                              type="number"
                              min="1"
                              placeholder="e.g. 5"
                              value={restockAddQty}
                              onChange={(e) => setRestockAddQty(e.target.value)}
                            />
                          </div>
                          <div className="flex flex-col gap-1">
                            <Label htmlFor="restock-assist-cost" className="text-xs">
                              Batch Cost Price ({currency})
                            </Label>
                            <Input
                              id="restock-assist-cost"
                              type="number"
                              min="0"
                              step="0.01"
                              placeholder="e.g. 110"
                              value={restockBatchCost}
                              onChange={(e) => setRestockBatchCost(e.target.value)}
                            />
                            <div className="mt-1 flex items-center gap-2">
                              <Checkbox
                                id="restock-assist-gst"
                                checked={restockGstApplied}
                                onCheckedChange={(v) => setRestockGstApplied(Boolean(v))}
                              />
                              <Label htmlFor="restock-assist-gst" className="cursor-pointer text-xs">
                                Add GST (+{purchaseGstPct}%)
                              </Label>
                            </div>
                            {restockGstApplied && Number.isFinite(effectiveRestockCost) && (
                              <span className="text-xs text-muted-foreground tabular-nums">
                                Final: {formatCurrency(effectiveRestockCost, currency, locale)} (incl.{' '}
                                {purchaseGstPct}% GST)
                              </span>
                            )}
                          </div>
                        </div>

                        <p className="text-xs text-muted-foreground tabular-nums">
                          {canApplyRestock ? (
                            <>
                              Current: <strong>{curStockNum}</strong> @{' '}
                              {formatCurrency(curCostNum, currency, locale)} + Adding:{' '}
                              <strong>{restockQtyNum}</strong> @{' '}
                              {formatCurrency(effectiveRestockCost, currency, locale)} → Result:{' '}
                              <strong>{curStockNum + restockQtyNum}</strong> @{' '}
                              <strong>{formatCurrency(previewNextWac, currency, locale)}</strong>
                            </>
                          ) : (
                            'Enter incoming restock quantity and batch unit cost to compute blended cost.'
                          )}
                        </p>

                        {canManageBatches && (
                          <div className="flex flex-col gap-2">
                            <div className="flex items-center gap-2">
                              <Checkbox
                                id="restock-assist-log-batch"
                                checked={restockLogBatch}
                                onCheckedChange={(v) => setRestockLogBatch(Boolean(v))}
                              />
                              <Label htmlFor="restock-assist-log-batch" className="cursor-pointer text-xs">
                                Log restock to purchase batch
                              </Label>
                            </div>
                            {restockLogBatch && (
                              <div className="flex min-w-0 items-center gap-2">
                                <select
                                  aria-label="Restock Into Batch"
                                  className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-card px-2.5 text-xs text-card-foreground"
                                  value={restockBatchId}
                                  onChange={(e) => setRestockBatchId(e.target.value)}
                                >
                                  <option value="__new__">
                                    + New batch for today (Restock: {editingItem.name})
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
                                    className="shrink-0"
                                    onClick={() => setQuickBatchTarget('restock')}
                                  >
                                    + New
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        <Button
                          type="button"
                          size="sm"
                          disabled={!canApplyRestock}
                          onClick={handleApplyRestock}
                        >
                          Apply Restock
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Pricing + GST + Live Margin */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {canViewCostPrice && (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor="inv-purchase-price">Purchase Cost ({currency})</Label>
                  <Input
                    id="inv-purchase-price"
                    type="number"
                    min="0"
                    step="any"
                    placeholder="0.00"
                    value={cost}
                    onChange={(e) => {
                      setCost(e.target.value);
                      setDirty(true);
                    }}
                  />
                  <div className="flex items-center gap-2">
                    <Checkbox
                      id="inv-purchase-gst-cb"
                      checked={purchaseGstApplied}
                      onCheckedChange={(v) => {
                        setPurchaseGstApplied(Boolean(v));
                        setDirty(true);
                      }}
                    />
                    <Label htmlFor="inv-purchase-gst-cb" className="cursor-pointer text-xs font-normal">
                      Add GST (+{purchaseGstPct}%)
                    </Label>
                  </div>
                  {purchaseGstApplied && (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {effectiveCost !== null && effectiveCost >= 0
                        ? `Final: ${formatCurrency(effectiveCost, currency, locale)} (incl. ${purchaseGstPct}% GST)`
                        : `Enter purchase cost to see +${purchaseGstPct}% GST total`}
                    </span>
                  )}
                </div>
              )}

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
                <div className="flex items-center gap-2">
                  <Checkbox
                    id="inv-selling-gst-cb"
                    checked={sellingGstApplied}
                    onCheckedChange={(v) => {
                      setSellingGstApplied(Boolean(v));
                      setDirty(true);
                    }}
                  />
                  <Label htmlFor="inv-selling-gst-cb" className="cursor-pointer text-xs font-normal">
                    Add GST (+{sellingGstPct}%)
                  </Label>
                </div>
                {sellingGstApplied && (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {Number.isFinite(effectiveSell) && effectiveSell > 0
                      ? `Final: ${formatCurrency(effectiveSell, currency, locale)} (incl. ${sellingGstPct}% GST)`
                      : `Enter selling price to see +${sellingGstPct}% GST total`}
                  </span>
                )}
              </div>
            </div>

            {marginInfo && (
              <div
                className={
                  marginInfo.profit >= 0
                    ? 'inline-flex self-start rounded-md bg-emerald-500/10 px-2.5 py-1 text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums'
                    : 'inline-flex self-start rounded-md bg-destructive/10 px-2.5 py-1 text-xs font-semibold text-destructive tabular-nums'
                }
              >
                Margin: {marginInfo.marginPct}% (Profit:{' '}
                {formatCurrency(marginInfo.profit, currency, locale)}/pc)
              </div>
            )}

            {/* Threshold & Batch Assignment */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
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

              {canManageBatches && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  <Label htmlFor="inv-batch">
                    {canViewCostPrice ? 'Purchase Batch' : 'Stock Batch'}
                  </Label>
                  <div className="flex min-w-0 items-center gap-2">
                    <select
                      id="inv-batch"
                      className="h-11 min-w-0 flex-1 rounded-lg border border-input bg-card px-3 text-sm text-card-foreground"
                      value={batchId}
                      onChange={(e) => {
                        setBatchId(e.target.value);
                        setDirty(true);
                      }}
                    >
                      <option value="">No Batch (Assign later)</option>
                      {selectableBatches.map((b) => (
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
                        className="shrink-0"
                        onClick={() => setQuickBatchTarget('item')}
                      >
                        + New Batch
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Read-only Stock by Batch breakdown (Edit mode) */}
            {editingItem && canManageBatches && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-muted/30 p-3">
                <span className="text-xs font-semibold">Stock by Batch</span>
                <ItemBatchBreakdownContent
                  item={editingItem}
                  batches={batches}
                  canViewCostPrice={canViewCostPrice}
                  currency={currency}
                  locale={locale}
                />
              </div>
            )}
          </div>

          {formErr && (
            <Alert variant="destructive">
              <AlertDescription>{formErr}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                if (dirty) {
                  setDirtyConfirmOpen(true);
                  return;
                }
                onOpenChange(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={saving}
              data-dialog-primary="true"
              onClick={() => void handleSave()}
            >
              {saving ? 'Saving...' : 'Save Item'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {onQuickCreateBatch && (
        <QuickBatchDialog
          open={quickBatchTarget !== null}
          onOpenChange={(next) => !next && setQuickBatchTarget(null)}
          onCreateBatch={onQuickCreateBatch}
          onCreated={(created) => {
            if (quickBatchTarget === 'restock') {
              setRestockBatchId(created.id);
              setBatchId((prev) => prev || created.id);
            } else {
              setBatchId(created.id);
              setDirty(true);
            }
          }}
        />
      )}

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
