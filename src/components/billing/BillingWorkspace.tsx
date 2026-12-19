import { useEffect, useMemo, useRef, useState } from 'react';
import { Minus, Plus, Search, ShoppingCart, Tag, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  findItemByBarcode,
  getInventoryStockTotal,
  getInventoryThreshold,
  type InventoryItemRecord,
  type InventoryVariant,
} from '@/lib/costing';
import { findCustomerByPhone, type CustomerRecord } from '@/lib/customers';
import {
  computeBillTotals,
  computeKaathaPayment,
  type LineDiscountMode,
  type OverallDiscountMode,
  type PaymentMode,
  type PaymentSplit,
  type PaymentStatus,
} from '@/lib/sale-math';
import { normalizeIndianPhone } from '@/lib/receipt-canvas';
import { hasOpenDialog, useHotkeys } from '@/lib/shortcuts';
import { cn, formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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
import { SaleConfirmationView, type CompletedSaleSummary } from './SaleConfirmationView';
import { SaveAdhocPromptDialog, type AdhocPromptItem } from './SaveAdhocPromptDialog';
import { VariantPickerDialog, type VariantSelection } from './VariantPickerDialog';

export type { PaymentMode };

export interface CartLine {
  key: string;
  item_id: string | null;
  name: string;
  price: number;
  purchase_price: number;
  unit: string;
  qty: number;
  size_key?: string | null;
  size_label?: string | null;
  maxStock: number;
  adhoc?: boolean;
  discount_mode?: LineDiscountMode | null;
  discount_raw?: string;
  discount_expanded?: boolean;
}

export interface SubmitSaleItemPayload extends CartLine {
  line_gross: number;
  discount_value: number;
  discount_amount: number;
  discount_pct: number;
  line_total: number;
}

export interface SubmitSalePayload {
  items: SubmitSaleItemPayload[];
  subtotal: number;
  item_discount_total: number;
  overall_discount: number;
  overall_discount_mode: OverallDiscountMode;
  overall_discount_value: number;
  discount: number;
  discount_pct: number;
  total: number;
  payment_mode: PaymentMode;
  payment_split: PaymentSplit | null;
  payment_status: PaymentStatus;
  amount_paid: number;
  amount_due: number;
  customer_name: string | null;
  customer_phone: string | null;
  note: string | null;
}

export interface BillingWorkspaceProps {
  inventory: InventoryItemRecord[];
  customers: CustomerRecord[];
  canViewCustomers: boolean;
  currency: string;
  locale: string;
  kaathaEnabled?: boolean;
  kaathaRequirePhone?: boolean;
  kaathaRequireNote?: boolean;
  onSubmitSale: (payload: SubmitSalePayload) => Promise<string | void>;
  canEditInventory?: boolean;
  onLookupCustomerByPhone?: (
    rawPhone: string,
  ) => Promise<{ id: string; name: string; phone: string } | null>;
  onSaveAdhocToInventory?: (item: { name: string; price: number; stock: number }) => Promise<void>;
  subscribeSaleSync?: (saleId: string, cb: (synced: boolean) => void) => () => void;
  onViewReceipt?: (saleId: string) => void;
  onNewSale?: () => void;
}

function getAvailableStock(item: InventoryItemRecord, sizeKey?: string | null): number {
  if (item.has_colors && Array.isArray(item.variants) && sizeKey) {
    const matched = item.variants.find((v) => {
      const composite = v.size ? `${v.color}/${v.size}` : v.color;
      return composite === sizeKey || v.color === sizeKey;
    });
    return matched ? Math.max(0, Number(matched.qty ?? matched.stock ?? 0)) : 0;
  }
  if (sizeKey && item.sizes && item.sizes[sizeKey]) {
    return Math.max(0, Number(item.sizes[sizeKey].stock ?? 0));
  }
  return Math.max(0, Number(item.stock ?? 0));
}

function itemHasVariants(item: InventoryItemRecord): boolean {
  const hasColors = Boolean(item.has_colors && Array.isArray(item.variants) && item.variants.length > 0);
  const hasSizes = Boolean(item.hasSizes && item.sizes && Object.keys(item.sizes).length > 0);
  return hasColors || hasSizes;
}

function itemMatchesQuery(item: InventoryItemRecord, q: string): boolean {
  if (!q) return true;
  if (String(item.name || '').toLowerCase().includes(q)) return true;
  if (item.barcode && String(item.barcode).toLowerCase().includes(q)) return true;
  if (item.has_colors && Array.isArray(item.variants)) {
    if (item.variants.some((v) => v.barcode && String(v.barcode).toLowerCase().includes(q))) {
      return true;
    }
  }
  if (item.hasSizes && item.sizes) {
    if (Object.values(item.sizes).some((s) => s?.barcode && String(s.barcode).toLowerCase().includes(q))) {
      return true;
    }
  }
  return false;
}

export function BillingWorkspace({
  inventory,
  customers,
  canViewCustomers,
  currency,
  locale,
  kaathaEnabled = false,
  kaathaRequirePhone = false,
  kaathaRequireNote = false,
  onSubmitSale,
  canEditInventory = false,
  onLookupCustomerByPhone,
  onSaveAdhocToInventory,
  subscribeSaleSync,
  onViewReceipt,
  onNewSale,
}: BillingWorkspaceProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  const cartPanelRef = useRef<HTMLElement>(null);

  const [queryText, setQueryText] = useState('');
  const [typeFilter, setTypeFilter] = useState('');
  const [brandFilter, setBrandFilter] = useState('');
  const [activeProductIndex, setActiveProductIndex] = useState(0);

  const [cart, setCart] = useState<CartLine[]>([]);
  const [extraOverallEnabled, setExtraOverallEnabled] = useState(false);
  const [discMode, setDiscMode] = useState<OverallDiscountMode>('pct');
  const [discRaw, setDiscRaw] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [splitCash, setSplitCash] = useState('');
  const [splitUpi, setSplitUpi] = useState('');
  const [splitCard, setSplitCard] = useState('');
  const [saleNote, setSaleNote] = useState('');

  const [custPhone, setCustPhone] = useState('');
  const [custName, setCustName] = useState('');
  const [phoneError, setPhoneError] = useState(false);
  const nameAutofilledRef = useRef(false);
  const custNameRef = useRef('');
  const custPhoneRef = useRef('');
  const phoneLookupSeqRef = useRef(0);

  const [submitErr, setSubmitErr] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  // Variant picker state
  const [variantItem, setVariantItem] = useState<InventoryItemRecord | null>(null);

  // Adhoc modal + dirty guard state
  const [adhocOpen, setAdhocOpen] = useState(false);
  const [adhocName, setAdhocName] = useState('');
  const [adhocPrice, setAdhocPrice] = useState('');
  const [adhocErr, setAdhocErr] = useState('');
  const [dirtyConfirmOpen, setDirtyConfirmOpen] = useState(false);

  // Post-sale ad-hoc save prompt & confirmation state
  const [adhocQueue, setAdhocQueue] = useState<AdhocPromptItem[]>([]);
  const [pendingConfirmation, setPendingConfirmation] = useState<CompletedSaleSummary | null>(null);
  const [completedSale, setCompletedSale] = useState<CompletedSaleSummary | null>(null);

  const adhocDirty = adhocName.trim().length > 0 || adhocPrice.trim().length > 0;

  custNameRef.current = custName;
  custPhoneRef.current = custPhone;

  const availableTypes = useMemo(
    () =>
      Array.from(new Set(inventory.map((p) => String(p.type || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [inventory],
  );
  const availableBrands = useMemo(
    () =>
      Array.from(new Set(inventory.map((p) => String(p.brand || '').trim()).filter(Boolean))).sort((a, b) =>
        a.localeCompare(b),
      ),
    [inventory],
  );

  useEffect(() => {
    if (typeFilter && !availableTypes.includes(typeFilter)) {
      setTypeFilter('');
    }
  }, [availableTypes, typeFilter]);

  useEffect(() => {
    if (brandFilter && !availableBrands.includes(brandFilter)) {
      setBrandFilter('');
    }
  }, [availableBrands, brandFilter]);

  const filteredProducts = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    return inventory.filter((it) => {
      if (typeFilter && String(it.type || '') !== typeFilter) return false;
      if (brandFilter && String(it.brand || '') !== brandFilter) return false;
      return itemMatchesQuery(it, q);
    });
  }, [inventory, queryText, typeFilter, brandFilter]);

  useEffect(() => {
    if (activeProductIndex >= filteredProducts.length) {
      setActiveProductIndex(0);
    }
  }, [activeProductIndex, filteredProducts.length]);

  const billTotals = useMemo(
    () =>
      computeBillTotals({
        lines: cart,
        extraOverallEnabled,
        overallMode: discMode,
        overallRaw: discRaw,
      }),
    [cart, extraOverallEnabled, discMode, discRaw],
  );
  const subtotal = billTotals.grossSubtotal;
  const itemDiscountTotal = billTotals.itemDiscountTotal;
  const itemDiscountPct = billTotals.itemDiscountPct;
  const extraOverallDiscount = billTotals.extraOverallDiscount;
  const discount = billTotals.totalDiscount;
  const totalDiscountPct = billTotals.totalDiscountPct;
  const total = billTotals.total;

  const kaathaPayment = useMemo(
    () => computeKaathaPayment(total, splitCash, splitUpi, splitCard),
    [total, splitCash, splitUpi, splitCard],
  );

  const splitCashNum = Number.parseFloat(splitCash) || 0;
  const splitUpiNum = Number.parseFloat(splitUpi) || 0;
  const splitCardNum = Number.parseFloat(splitCard) || 0;
  const splitSum = +(splitCashNum + splitUpiNum + splitCardNum).toFixed(2);
  const splitDiff = +(total - splitSum).toFixed(2);

  const totalCartItems = useMemo(() => cart.reduce((s, c) => s + c.qty, 0), [cart]);

  function addLineToCart(nextLine: Omit<CartLine, 'qty'>): boolean {
    setSubmitErr('');
    let blocked = false;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === nextLine.key);
      if (idx >= 0) {
        const current = prev[idx];
        if (!current.adhoc && current.qty >= current.maxStock) {
          blocked = true;
          return prev;
        }
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { ...nextLine, qty: 1 }];
    });
    if (blocked) {
      toast.error(`Only ${nextLine.maxStock} in stock`);
      return false;
    }
    return true;
  }

  function handleProductSelect(item: InventoryItemRecord, { showAddedToast = false } = {}) {
    if (itemHasVariants(item)) {
      setVariantItem(item);
      return;
    }
    const maxStock = getAvailableStock(item);
    if (maxStock <= 0) {
      const msg = `"${item.name || 'Item'}" is out of stock.`;
      setSubmitErr(msg);
      toast.error('Item is out of stock');
      return;
    }
    const existing = cart.find((c) => c.key === item.id);
    if (existing && existing.qty >= maxStock) {
      toast.error(`Only ${maxStock} in stock`);
      return;
    }
    addLineToCart({
      key: item.id,
      item_id: item.id,
      name: String(item.name || 'Item'),
      price: Number(item.price || 0),
      purchase_price: Number(item.purchase_price || 0),
      unit: String(item.unit || 'pcs'),
      maxStock,
    });
    if (showAddedToast) {
      toast.success(`Added: ${item.name || 'Item'}`);
    }
  }

  function handleVariantChosen(selection: VariantSelection) {
    if (!variantItem) return;
    const existing = cart.find((c) => c.key === selection.cartKey);
    if (existing && existing.qty >= selection.maxStock) {
      toast.error(`Only ${selection.maxStock} in stock`);
      return;
    }
    addLineToCart({
      key: selection.cartKey,
      item_id: variantItem.id,
      name: String(variantItem.name || 'Item'),
      price: selection.price,
      purchase_price: selection.purchasePrice,
      unit: String(variantItem.unit || 'pcs'),
      size_key: selection.sizeKey,
      size_label: selection.sizeLabel,
      maxStock: selection.maxStock,
    });
    setVariantItem(null);
  }

  function handleSearchSubmit() {
    const q = queryText.trim();
    if (!q) return;
    const barcodeHit = findItemByBarcode(inventory, q);
    if (barcodeHit) {
      const { item } = barcodeHit;
      if (barcodeHit.variantType === 'color_variant' && barcodeHit.variant) {
        const v = barcodeHit.variant as InventoryVariant;
        const color = String(v.color || 'Default').trim() || 'Default';
        const size = String(v.size || '').trim();
        const vStock = Math.max(0, Number(v.qty ?? v.stock ?? 0));
        const sizeKey = size ? `${color}/${size}` : color;
        const sizeLabel = size ? `${color} · ${size}` : color;
        const cartKey = size ? `${item.id}__${color}__${size}` : `${item.id}__${color}`;

        if (vStock <= 0) {
          setSubmitErr(`"${item.name} (${sizeLabel})" is out of stock.`);
          toast.error('Item is out of stock');
          return;
        }
        const existing = cart.find((c) => c.key === cartKey);
        if (existing && existing.qty >= vStock) {
          toast.error(`Only ${vStock} in stock`);
          return;
        }
        addLineToCart({
          key: cartKey,
          item_id: item.id,
          name: String(item.name || 'Item'),
          price: Number(v.price ?? item.price ?? 0),
          purchase_price: Number(v.purchase_price ?? item.purchase_price ?? 0),
          unit: String(item.unit || 'pcs'),
          size_key: sizeKey,
          size_label: sizeLabel,
          maxStock: vStock,
        });
        toast.success(`Added: ${item.name} (${sizeLabel})`);
        setQueryText('');
        setActiveProductIndex(0);
        return;
      }

      if (barcodeHit.variantType === 'size_variant' && barcodeHit.sizeKey && item.sizes?.[barcodeHit.sizeKey]) {
        const sz = item.sizes[barcodeHit.sizeKey];
        const szStock = Math.max(0, Number(sz.stock ?? 0));
        const baseLabel = String(sz.label || barcodeHit.sizeKey).trim() || barcodeHit.sizeKey;
        const sizeLabel = sz.color ? `${baseLabel} · ${sz.color}` : baseLabel;
        const cartKey = `${item.id}::${barcodeHit.sizeKey}`;

        if (szStock <= 0) {
          setSubmitErr(`"${item.name} (${sizeLabel})" is out of stock.`);
          toast.error('Item is out of stock');
          return;
        }
        const existing = cart.find((c) => c.key === cartKey);
        if (existing && existing.qty >= szStock) {
          toast.error(`Only ${szStock} in stock`);
          return;
        }
        addLineToCart({
          key: cartKey,
          item_id: item.id,
          name: String(item.name || 'Item'),
          price: Number(sz.price ?? item.price ?? 0),
          purchase_price: Number(sz.purchase_price ?? item.purchase_price ?? 0),
          unit: String(item.unit || 'pcs'),
          size_key: barcodeHit.sizeKey,
          size_label: sizeLabel,
          maxStock: szStock,
        });
        toast.success(`Added: ${item.name} (${sizeLabel})`);
        setQueryText('');
        setActiveProductIndex(0);
        return;
      }

      handleProductSelect(item, { showAddedToast: true });
      setQueryText('');
      setActiveProductIndex(0);
      return;
    }

    if (filteredProducts.length > 0) {
      const target = filteredProducts[activeProductIndex] || filteredProducts[0];
      if (target) {
        handleProductSelect(target);
        setQueryText('');
        setActiveProductIndex(0);
      }
    }
  }

  function adjustQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((line) => {
          if (line.key !== key) return line;
          const nextQty = line.qty + delta;
          if (nextQty <= 0) return null;
          if (!line.adhoc && nextQty > line.maxStock) {
            toast.error(`Only ${line.maxStock} in stock`);
            return line;
          }
          return { ...line, qty: nextQty };
        })
        .filter((x): x is CartLine => x !== null),
    );
  }

  function updateLineDiscount(
    key: string,
    patch: Partial<Pick<CartLine, 'discount_mode' | 'discount_raw' | 'discount_expanded'>>,
  ) {
    setCart((prev) =>
      prev.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    );
  }

  function resetBillingState() {
    setQueryText('');
    setTypeFilter('');
    setBrandFilter('');
    setActiveProductIndex(0);
    setCart([]);
    setExtraOverallEnabled(false);
    setDiscMode('pct');
    setDiscRaw('');
    setPaymentMode('cash');
    setSplitCash('');
    setSplitUpi('');
    setSplitCard('');
    setSaleNote('');
    setCustPhone('');
    setCustName('');
    setPhoneError(false);
    nameAutofilledRef.current = false;
    setSubmitErr('');
    setAdhocQueue([]);
    setPendingConfirmation(null);
    setCompletedSale(null);
    onNewSale?.();
  }

  async function handleCheckout() {
    if (submittingRef.current) return;
    if (cart.length === 0) {
      setSubmitErr('Add at least one product to the cart.');
      return;
    }
    if (paymentMode === 'kaatha' && !kaathaEnabled) {
      setSubmitErr('Kaatha sales are not enabled for this shop.');
      return;
    }

    const cleanPhone = custPhone.trim();
    const cleanName = custName.trim();
    const cleanNote = saleNote.trim();
    const normalizedPhone = cleanPhone ? normalizeIndianPhone(cleanPhone) : null;
    if (normalizedPhone === false) {
      setSubmitErr('Customer phone must be 10 digits or +91XXXXXXXXXX.');
      return;
    }

    if (paymentMode === 'kaatha') {
      if (!cleanName) {
        setSubmitErr('Customer name is required for Kaatha sales.');
        return;
      }
      if (kaathaRequirePhone && !cleanPhone) {
        setSubmitErr('Customer mobile number is required for Kaatha sales.');
        return;
      }
      if (kaathaRequireNote && !cleanNote) {
        setSubmitErr('Sale note is required for Kaatha sales.');
        return;
      }
    }

    let splitObj: PaymentSplit | null = null;
    let paymentStatus: PaymentStatus = 'paid';
    let amountPaid = total;
    let amountDue = 0;

    if (paymentMode === 'split') {
      splitObj = {
        cash: +(Number.parseFloat(splitCash) || 0).toFixed(2),
        upi: +(Number.parseFloat(splitUpi) || 0).toFixed(2),
        card: +(Number.parseFloat(splitCard) || 0).toFixed(2),
      };
      if (splitObj.cash < 0 || splitObj.upi < 0 || splitObj.card < 0) {
        setSubmitErr('Split amounts cannot be negative.');
        return;
      }
      const currentSplitSum = +(splitObj.cash + splitObj.upi + splitObj.card).toFixed(2);
      if (Math.abs(currentSplitSum - total) > 0.01) {
        setSubmitErr(
          `Split amounts (${formatCurrency(currentSplitSum, currency, locale)}) must equal total (${formatCurrency(
            total,
            currency,
            locale,
          )}).`,
        );
        return;
      }
    } else if (paymentMode === 'kaatha') {
      const k = computeKaathaPayment(total, splitCash, splitUpi, splitCard);
      if (k.overpaid) {
        setSubmitErr(
          `Paid upfront (${formatCurrency(k.paidNow, currency, locale)}) cannot exceed total (${formatCurrency(
            total,
            currency,
            locale,
          )}).`,
        );
        return;
      }
      splitObj = k.split;
      paymentStatus = k.paymentStatus;
      amountPaid = k.paidNow;
      amountDue = k.amountDue;
    }

    for (const line of cart) {
      if (line.adhoc || !line.item_id) continue;
      const inv = inventory.find((p) => p.id === line.item_id);
      const liveMax = inv ? getAvailableStock(inv, line.size_key) : line.maxStock;
      if (line.qty > liveMax) {
        setSubmitErr(`Cannot complete sale: "${line.name}" quantity (${line.qty}) exceeds available stock (${liveMax}).`);
        return;
      }
    }

    setSubmitErr('');
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const enrichedItems: SubmitSaleItemPayload[] = cart.map((line, idx) => {
        const res = billTotals.lineResults[idx];
        return {
          ...line,
          line_gross: res.lineGross,
          discount_mode: res.discountMode,
          discount_value: res.discountValue,
          discount_amount: res.discountAmount,
          discount_pct: res.discountPct,
          line_total: res.lineTotal,
        };
      });

      const resultSaleId = await onSubmitSale({
        items: enrichedItems,
        subtotal,
        item_discount_total: itemDiscountTotal,
        overall_discount: extraOverallDiscount,
        overall_discount_mode: discMode,
        overall_discount_value: billTotals.extraOverallValue,
        discount,
        discount_pct: totalDiscountPct,
        total,
        payment_mode: paymentMode,
        payment_split: splitObj,
        payment_status: paymentStatus,
        amount_paid: amountPaid,
        amount_due: amountDue,
        customer_name: cleanName || null,
        customer_phone: normalizedPhone || null,
        note: cleanNote || null,
      });

      if (typeof resultSaleId === 'string' && resultSaleId.trim().length > 0) {
        const summary: CompletedSaleSummary = {
          saleId: resultSaleId,
          total,
          itemCount: cart.length,
          paymentMode,
          paymentSplit: splitObj,
          paymentStatus,
          amountPaid,
          amountDue,
        };

        const adhocMap = new Map<string, AdhocPromptItem>();
        for (const item of cart) {
          if (item.adhoc) {
            const key = item.name.trim().toLowerCase();
            if (!adhocMap.has(key)) {
              adhocMap.set(key, { name: item.name.trim(), price: item.price });
            }
          }
        }
        const uniqueAdhoc = Array.from(adhocMap.values());

        if (canEditInventory && onSaveAdhocToInventory && uniqueAdhoc.length > 0) {
          setPendingConfirmation(summary);
          setAdhocQueue(uniqueAdhoc);
        } else {
          setCompletedSale(summary);
        }
      }
    } catch (err) {
      setSubmitErr((err as Error).message || 'Could not complete sale.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  function advanceAdhocQueue() {
    setAdhocQueue((prev) => {
      const next = prev.slice(1);
      if (next.length === 0 && pendingConfirmation) {
        setCompletedSale(pendingConfirmation);
        setPendingConfirmation(null);
      }
      return next;
    });
  }

  function getGridColumnsCount(): number {
    if (!gridRef.current) return 1;
    const buttons = Array.from(gridRef.current.querySelectorAll<HTMLButtonElement>('[data-product-card="true"]'));
    if (buttons.length <= 1) return 1;
    const firstTop = buttons[0].getBoundingClientRect().top;
    const rowCount = buttons.filter((b) => Math.abs(b.getBoundingClientRect().top - firstTop) < 8).length;
    return rowCount || 1;
  }

  function moveActiveProduct(key: string, fromIndex: number | null, focusMovedCard: boolean): boolean {
    const totalCount = filteredProducts.length;
    if (totalCount <= 0) return false;
    const cols = getGridColumnsCount();
    const current = fromIndex ?? activeProductIndex;
    let nextIdx = current;

    if (key === 'ArrowRight') {
      nextIdx = (current + 1) % totalCount;
    } else if (key === 'ArrowLeft') {
      nextIdx = (current - 1 + totalCount) % totalCount;
    } else if (key === 'ArrowDown') {
      nextIdx = current + cols < totalCount ? current + cols : current % cols;
    } else if (key === 'ArrowUp') {
      if (current - cols >= 0) {
        nextIdx = current - cols;
      } else {
        const col = current % cols;
        let target = col + Math.floor((totalCount - 1) / cols) * cols;
        if (target >= totalCount) target -= cols;
        nextIdx = Math.max(0, target);
      }
    } else {
      return false;
    }

    setActiveProductIndex(nextIdx);
    if (gridRef.current) {
      const buttons = Array.from(gridRef.current.querySelectorAll<HTMLButtonElement>('[data-product-card="true"]'));
      const targetBtn = buttons[nextIdx];
      if (targetBtn) {
        targetBtn.scrollIntoView?.({ block: 'nearest' });
        if (focusMovedCard) targetBtn.focus();
      }
    }
    return true;
  }

  async function handlePhoneChange(rawValue: string) {
    setCustPhone(rawValue);
    const trimmed = rawValue.trim();
    const norm = trimmed ? normalizeIndianPhone(trimmed) : null;
    setPhoneError(Boolean(trimmed && norm === false));

    const applyMatchedCustomer = (match: { name?: string } | null) => {
      if (match) {
        if (!custNameRef.current.trim() || nameAutofilledRef.current) {
          setCustName(match.name || '');
          nameAutofilledRef.current = true;
        }
      } else if (nameAutofilledRef.current) {
        setCustName('');
        nameAutofilledRef.current = false;
      }
    };

    const localMatch = customers.length > 0 ? findCustomerByPhone(customers, trimmed) : null;
    if (localMatch) {
      applyMatchedCustomer(localMatch);
      return;
    }

    applyMatchedCustomer(null);

    if (trimmed && norm && norm !== false && onLookupCustomerByPhone) {
      const seq = ++phoneLookupSeqRef.current;
      try {
        const hit = await onLookupCustomerByPhone(trimmed);
        if (seq !== phoneLookupSeqRef.current) return;
        if (custPhoneRef.current.trim() !== trimmed) return;
        if (hit) {
          applyMatchedCustomer(hit);
        }
      } catch {
        // Ignore lookup failures
      }
    }
  }

  function handleFillSplitField(target: 'cash' | 'upi' | 'card') {
    const others =
      (target !== 'cash' ? splitCashNum : 0) +
      (target !== 'upi' ? splitUpiNum : 0) +
      (target !== 'card' ? splitCardNum : 0);
    const needed = Math.max(0, +(total - others).toFixed(2));
    const formatted = needed > 0 ? String(needed) : '';
    if (target === 'cash') setSplitCash(formatted);
    else if (target === 'upi') setSplitUpi(formatted);
    else setSplitCard(formatted);
  }

  function handleAutoFillRemaining() {
    if (splitDiff <= 0) return;
    const values = [
      { key: 'cash' as const, val: splitCashNum },
      { key: 'upi' as const, val: splitUpiNum },
      { key: 'card' as const, val: splitCardNum },
    ];
    const emptyTarget = values.find((v) => v.val === 0) || values[2];
    const nextVal = String(+(emptyTarget.val + splitDiff).toFixed(2));
    if (emptyTarget.key === 'cash') setSplitCash(nextVal);
    else if (emptyTarget.key === 'upi') setSplitUpi(nextVal);
    else setSplitCard(nextVal);
  }

  useHotkeys([
    {
      key: '/',
      when: () => !completedSale && !adhocOpen && !variantItem,
      handler: () => searchRef.current?.focus(),
    },
    {
      key: 'Enter',
      ctrlOrMeta: true,
      allowInInput: true,
      when: () => !completedSale && !hasOpenDialog() && !adhocOpen && !variantItem,
      handler: () => {
        void handleCheckout();
      },
    },
    ...[1, 2, 3, 4, 5].map((num) => ({
      key: String(num),
      code: `Digit${num}`,
      alt: true,
      allowInInput: true,
      when: () =>
        !completedSale &&
        !hasOpenDialog() &&
        !adhocOpen &&
        !variantItem &&
        adhocQueue.length === 0 &&
        Boolean(filteredProducts[num - 1]),
      handler: () => {
        const target = filteredProducts[num - 1];
        if (target) {
          setActiveProductIndex(num - 1);
          handleProductSelect(target);
        }
      },
    })),
  ]);

  if (completedSale) {
    return (
      <SaleConfirmationView
        sale={completedSale}
        currency={currency}
        locale={locale}
        subscribeSaleSync={subscribeSaleSync}
        onNewSale={resetBillingState}
        onViewReceipt={onViewReceipt}
      />
    );
  }

  return (
    <div className="flex flex-col gap-3 pb-16 lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-5 lg:gap-y-3 lg:pb-0 xl:grid-cols-[minmax(0,1fr)_430px]">
      {/* Sticky Search Bar (stays pinned on small screens even when scrolled into the cart) */}
      <div className="sticky top-14 z-20 -mx-1 flex flex-col gap-2 border-b border-border/40 bg-background/95 px-1 py-2 backdrop-blur-sm sm:top-16 lg:static lg:col-start-1 lg:row-start-1 lg:mx-0 lg:border-b-0 lg:bg-transparent lg:p-0">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              id="product-search"
              data-search-focus="true"
              aria-label="Search products or scan barcode"
              placeholder="Search products or scan barcode (/)"
              value={queryText}
              onChange={(e) => {
                setQueryText(e.target.value);
                setActiveProductIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                  e.preventDefault();
                  handleSearchSubmit();
                  return;
                }
                if (
                  !e.ctrlKey &&
                  !e.metaKey &&
                  ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)
                ) {
                  if (moveActiveProduct(e.key, null, false)) {
                    e.preventDefault();
                  }
                }
              }}
              className="pl-9"
            />
          </div>
          <Button
            type="button"
            variant="outline"
            data-shortcut-add="true"
            onClick={() => setAdhocOpen(true)}
          >
            + Other item
          </Button>
        </div>

        {/* Mobile quick-add search results so cashiers don't need to scroll back up from the cart */}
        {queryText.trim().length > 0 && (
          <div
            aria-label="Quick add search results"
            className="max-h-52 overflow-y-auto rounded-lg border border-border bg-card shadow-md lg:hidden"
          >
            {filteredProducts.length === 0 ? (
              <p className="px-3 py-2.5 text-xs text-muted-foreground">No matching products.</p>
            ) : (
              <ul className="divide-y divide-border">
                {filteredProducts.slice(0, 6).map((item) => {
                  const stock = getInventoryStockTotal(item);
                  const out = stock <= 0;
                  return (
                    <li key={`quick-${item.id}`}>
                      <button
                        type="button"
                        onClick={() => {
                          handleProductSelect(item, { showAddedToast: true });
                          setQueryText('');
                          setActiveProductIndex(0);
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">{item.name}</p>
                          <p className="tabular-nums text-xs text-muted-foreground">
                            {formatCurrency(Number(item.price || 0), currency, locale)}
                            {item.unit ? `/${item.unit}` : ''}
                            {' · '}
                            {out ? 'Out of stock' : `${stock} in stock`}
                          </p>
                        </div>
                        <span className="shrink-0 text-xs font-semibold text-primary">
                          {itemHasVariants(item) ? 'Select' : '+ Add'}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </div>

      {/* Left: Catalog Filters & Grid */}
      <section className="flex min-w-0 flex-1 flex-col gap-3 lg:col-start-1 lg:row-start-2" aria-label="Product catalog">

        {/* Type & Brand Filters */}
        <div id="billing-filter-row" className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-center">
          <select
            id="billing-type-filter"
            aria-label="Filter by type"
            value={typeFilter}
            onChange={(e) => {
              setTypeFilter(e.target.value);
              setActiveProductIndex(0);
            }}
            className={cn(
              'min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring sm:min-w-36',
              typeFilter && 'has-value border-primary font-medium',
            )}
          >
            <option value="">All Types</option>
            {availableTypes.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <select
            id="billing-brand-filter"
            aria-label="Filter by brand"
            value={brandFilter}
            onChange={(e) => {
              setBrandFilter(e.target.value);
              setActiveProductIndex(0);
            }}
            className={cn(
              'min-h-10 rounded-lg border border-input bg-card px-3 py-1.5 text-sm text-card-foreground focus-visible:outline-2 focus-visible:outline-ring sm:min-w-36',
              brandFilter && 'has-value border-primary font-medium',
            )}
          >
            <option value="">All Brands</option>
            {availableBrands.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </div>

        <div id="product-grid" ref={gridRef} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredProducts.map((item, idx) => {
            const stock = getInventoryStockTotal(item);
            const lowThreshold = getInventoryThreshold(item);
            const out = stock <= 0;
            const low = !out && stock <= lowThreshold;
            const isActive = idx === activeProductIndex;
            const hasVariants = itemHasVariants(item);
            const variantInCart = hasVariants && cart.some((c) => c.item_id === item.id);
            const simpleCartLine = !hasVariants ? cart.find((c) => c.key === item.id) : undefined;
            const inCart = variantInCart || Boolean(simpleCartLine);

            return (
              <div
                key={item.id}
                className={cn(
                  'product-card flex min-h-24 flex-col justify-between gap-2 rounded-xl border bg-card p-3.5 text-left transition-colors',
                  isActive
                    ? 'product-card--active border-primary ring-2 ring-ring/25'
                    : 'border-border hover:border-primary',
                  inCart && 'in-cart border-primary/50',
                  out && 'opacity-65',
                )}
              >
                <button
                  type="button"
                  data-product-card="true"
                  data-index={idx}
                  onClick={() => {
                    setActiveProductIndex(idx);
                    handleProductSelect(item);
                  }}
                  onKeyDown={(e) => {
                    if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                      e.preventDefault();
                      moveActiveProduct(e.key, idx, true);
                    }
                  }}
                  className="flex w-full flex-1 cursor-pointer flex-col items-stretch justify-between gap-2 rounded-lg text-left focus-visible:outline-2 focus-visible:outline-ring"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-semibold text-card-foreground">{item.name}</span>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {idx < 5 && (
                        <kbd
                          title={`Press Alt+${idx + 1} to select`}
                          className="product-card-keybadge hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-muted-foreground sm:inline-block"
                        >
                          Alt+{idx + 1}
                        </kbd>
                      )}
                      <Badge variant={out ? 'danger' : low ? 'warning' : 'success'}>
                        {out ? 'Out' : `${stock} ${item.unit || ''}`.trim()}
                      </Badge>
                    </div>
                  </div>

                  {(item.barcode || (!item.has_colors && item.color)) && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {item.barcode && (
                        <span className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground">
                          <Tag className="size-3" aria-hidden="true" />
                          {item.barcode}
                        </span>
                      )}
                      {!item.has_colors && item.color && (
                        <span className="inline-block rounded border border-border bg-muted/60 px-1.5 py-0.5 text-[11px] text-muted-foreground">
                          {item.color}
                        </span>
                      )}
                    </div>
                  )}

                  <div className="flex items-center justify-between text-sm">
                    <span className="tabular-nums font-bold text-primary">
                      {formatCurrency(Number(item.price || 0), currency, locale)}
                      <span className="ml-0.5 text-xs font-normal text-muted-foreground">/{item.unit || 'pc'}</span>
                    </span>
                    {hasVariants && (
                      <span className="text-xs text-muted-foreground">
                        {variantInCart ? (
                          <span className="font-semibold text-primary">In cart ✓</span>
                        ) : item.has_colors ? (
                          'Select variant'
                        ) : (
                          'Select size'
                        )}
                      </span>
                    )}
                  </div>
                </button>

                {!hasVariants && simpleCartLine && (
                  <div
                    role="group"
                    aria-label={`Card quantity for ${item.name}`}
                    className="flex items-center justify-between gap-2 border-t border-border/60 pt-2"
                  >
                    <span className="text-xs font-medium text-primary">In cart</span>
                    <div className="flex items-center gap-1">
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        className="size-7"
                        aria-label={`Decrease card quantity of ${item.name}`}
                        onClick={() => adjustQty(item.id, -1)}
                      >
                        <Minus className="size-3" />
                      </Button>
                      <span className="tabular-nums w-6 text-center text-xs font-bold">{simpleCartLine.qty}</span>
                      <Button
                        type="button"
                        variant="outline"
                        size="icon-sm"
                        className="size-7"
                        disabled={simpleCartLine.qty >= stock}
                        aria-label={`Add one more ${item.name}`}
                        onClick={() => adjustQty(item.id, 1)}
                      >
                        <Plus className="size-3" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}

          {filteredProducts.length === 0 && (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-card px-6 py-10 text-center text-sm text-muted-foreground">
              {inventory.length === 0
                ? 'No products in inventory yet.'
                : 'No matching products for the current search or filters.'}
            </div>
          )}
        </div>
      </section>

      {/* Mobile sticky cart bar (< lg) */}
      {cart.length > 0 && (
        <div
          id="mobile-cart-bar"
          aria-live="polite"
          className="fixed inset-x-3 bottom-16 z-20 flex items-center justify-between gap-3 rounded-xl border border-primary/30 bg-card px-4 py-2.5 shadow-lg sm:bottom-3 lg:hidden"
        >
          <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
            <span className="tabular-nums">
              {totalCartItems} item{totalCartItems !== 1 ? 's' : ''}
            </span>
            <span aria-hidden="true">·</span>
            <span className="tabular-nums text-primary">{formatCurrency(total, currency, locale)}</span>
          </div>
          <Button
            type="button"
            size="sm"
            onClick={() => cartPanelRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
          >
            View Cart ↓
          </Button>
        </div>
      )}

      {/* Right: Sticky Cashier Cart & Checkout */}
      <aside
        ref={cartPanelRef}
        aria-label="Active bill cart"
        className="w-full shrink-0 lg:sticky lg:top-20 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:w-[400px] xl:w-[430px]"
      >
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShoppingCart className="size-5 text-primary" />
                Current Bill
              </CardTitle>
              <Badge variant="secondary" className="tabular-nums">
                {totalCartItems} items
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="flex flex-col gap-4 pt-4 sm:pt-5">
            {cart.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Select products or scan a barcode to start billing.
              </p>
            ) : (
              <ul className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
                {cart.map((line, idx) => {
                  const lineRes = billTotals.lineResults[idx];
                  const hasLineDisc = Boolean(lineRes && lineRes.discountAmount > 0);
                  const activeMode: LineDiscountMode = line.discount_mode || 'pct';
                  const isExpanded = Boolean(line.discount_expanded);

                  return (
                    <li
                      key={line.key}
                      className="flex flex-col gap-2 rounded-lg border border-border bg-background/60 p-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-foreground">{line.name}</p>
                          {line.size_label && (
                            <p className="truncate text-xs text-muted-foreground">{line.size_label}</p>
                          )}
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="tabular-nums text-muted-foreground">
                              {formatCurrency(line.price, currency, locale)} × {line.qty}
                            </span>
                            {hasLineDisc && lineRes && (
                              <>
                                <span className="tabular-nums text-muted-foreground line-through">
                                  {formatCurrency(lineRes.lineGross, currency, locale)}
                                </span>
                                <span className="tabular-nums font-semibold text-status-success-fg">
                                  {formatCurrency(lineRes.lineTotal, currency, locale)}
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                        <div className="flex items-center gap-1">
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label={`Decrease quantity of ${line.name}`}
                            onClick={() => adjustQty(line.key, -1)}
                          >
                            <Minus className="size-3.5" />
                          </Button>
                          <span className="tabular-nums w-7 text-center text-sm font-semibold">{line.qty}</span>
                          <Button
                            type="button"
                            variant="outline"
                            size="icon-sm"
                            aria-label={`Increase quantity of ${line.name}`}
                            onClick={() => adjustQty(line.key, 1)}
                          >
                            <Plus className="size-3.5" />
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            aria-label={`Remove ${line.name}`}
                            onClick={() => setCart((prev) => prev.filter((c) => c.key !== line.key))}
                          >
                            <Trash2 className="size-3.5 text-destructive" />
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border/50 pt-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateLineDiscount(line.key, {
                              discount_expanded: !isExpanded,
                              discount_mode: line.discount_mode || 'pct',
                            })
                          }
                          className="cursor-pointer text-[11px] font-medium text-primary hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                        >
                          {hasLineDisc && lineRes
                            ? `Disc: -${formatCurrency(lineRes.discountAmount, currency, locale)} (${lineRes.discountPct}%)`
                            : isExpanded
                              ? 'Hide discount'
                              : '+ Item discount / bargain'}
                        </button>
                        {hasLineDisc && (
                          <button
                            type="button"
                            onClick={() =>
                              updateLineDiscount(line.key, {
                                discount_mode: null,
                                discount_raw: '',
                                discount_expanded: false,
                              })
                            }
                            className="cursor-pointer text-[11px] text-muted-foreground hover:text-destructive"
                          >
                            Clear
                          </button>
                        )}
                      </div>

                      {isExpanded && (
                        <div className="flex flex-col gap-1.5 rounded-md bg-muted/50 p-2">
                          <div className="flex items-center gap-1.5">
                            <div className="flex shrink-0 overflow-hidden rounded-md border border-input bg-card">
                              {(
                                [
                                  { id: 'pct', label: '%' },
                                  { id: 'flat', label: currency },
                                  { id: 'final_price', label: 'Final' },
                                ] as const
                              ).map((opt) => (
                                <button
                                  key={opt.id}
                                  type="button"
                                  aria-label={`Discount mode ${opt.label} for ${line.name}`}
                                  onClick={() =>
                                    updateLineDiscount(line.key, {
                                      discount_mode: opt.id,
                                      discount_raw: '',
                                    })
                                  }
                                  className={cn(
                                    'cursor-pointer px-2 py-1 text-[11px] font-semibold transition-colors',
                                    activeMode === opt.id
                                      ? 'bg-primary text-primary-foreground'
                                      : 'text-muted-foreground hover:bg-muted',
                                  )}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                            <Input
                              aria-label={`Discount value for ${line.name}`}
                              type="number"
                              min="0"
                              step="any"
                              placeholder={
                                activeMode === 'pct'
                                  ? '0%'
                                  : activeMode === 'flat'
                                    ? `Off (${currency})`
                                    : `Line total (${lineRes?.lineGross ?? line.price})`
                              }
                              value={line.discount_raw ?? ''}
                              onChange={(e) =>
                                updateLineDiscount(line.key, {
                                  discount_mode: activeMode,
                                  discount_raw: e.target.value,
                                })
                              }
                              className="h-8 min-h-8 text-xs tabular-nums"
                            />
                          </div>
                          {activeMode === 'final_price' && lineRes && (
                            <p className="text-[11px] text-muted-foreground">
                              {line.qty > 1
                                ? `Enter bargained total for all ${line.qty} units (${formatCurrency(lineRes.lineGross, currency, locale)} list)`
                                : `Enter bargained price (list: ${formatCurrency(lineRes.lineGross, currency, locale)})`}
                            </p>
                          )}
                          {hasLineDisc && lineRes && (
                            <p className="tabular-nums text-[11px] font-semibold text-status-success-fg">
                              {formatCurrency(lineRes.discountAmount, currency, locale)} off ({lineRes.discountPct}%)
                              {' · '}Line total: {formatCurrency(lineRes.lineTotal, currency, locale)}
                            </p>
                          )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}

            {/* Discount + Customer */}
            <div className="grid grid-cols-1 gap-3 border-t border-border pt-3">
              <div className="flex flex-col gap-2 rounded-lg border border-border/80 bg-muted/30 p-2.5">
                {itemDiscountTotal > 0 && (
                  <p
                    id="item-discount-summary"
                    className="tabular-nums text-xs font-medium text-status-success-fg"
                  >
                    Item discounts applied: -{formatCurrency(itemDiscountTotal, currency, locale)} ({itemDiscountPct}%)
                  </p>
                )}
                <label
                  htmlFor="extra-overall-discount-checkbox"
                  className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground"
                >
                  <Checkbox
                    id="extra-overall-discount-checkbox"
                    checked={extraOverallEnabled}
                    onCheckedChange={(checked) => {
                      const next = checked === true;
                      setExtraOverallEnabled(next);
                      if (!next) setDiscRaw('');
                    }}
                  />
                  <span>Add extra overall discount</span>
                </label>

                {extraOverallEnabled && (
                  <div className="flex flex-col gap-1 pt-0.5">
                    <Label htmlFor="billing-discount" className="text-xs text-muted-foreground">
                      Extra discount on remaining subtotal ({formatCurrency(billTotals.subtotalAfterItemDisc, currency, locale)})
                    </Label>
                    <div className="flex gap-1.5">
                      <Input
                        id="billing-discount"
                        type="number"
                        min="0"
                        step="any"
                        placeholder="0"
                        value={discRaw}
                        onChange={(e) => setDiscRaw(e.target.value)}
                      />
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setDiscMode((m) => (m === 'pct' ? 'flat' : 'pct'))}
                      >
                        {discMode === 'pct' ? '%' : currency}
                      </Button>
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-cust-phone">
                  Customer Phone{' '}
                  {paymentMode === 'kaatha' && kaathaRequirePhone ? (
                    <span className="text-destructive">*</span>
                  ) : (
                    <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                  )}
                </Label>
                <Input
                  id="billing-cust-phone"
                  type="tel"
                  list={canViewCustomers ? 'billing-phone-suggestions' : undefined}
                  placeholder="10-digit mobile"
                  value={custPhone}
                  required={paymentMode === 'kaatha' && kaathaRequirePhone}
                  aria-invalid={phoneError}
                  aria-describedby={phoneError ? 'phone-err' : undefined}
                  onChange={(e) => void handlePhoneChange(e.target.value)}
                />
                {canViewCustomers && (
                  <datalist id="billing-phone-suggestions">
                    {customers.map((c) => (
                      <option key={c.id} value={c.phone}>
                        {c.name}
                      </option>
                    ))}
                  </datalist>
                )}
                {phoneError && (
                  <p id="phone-err" aria-live="polite" className="text-xs text-destructive">
                    Phone must be 10 digits or start with +91
                  </p>
                )}
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-cust-name">
                Customer Name{' '}
                {paymentMode === 'kaatha' ? (
                  <span className="text-destructive">*</span>
                ) : (
                  <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                )}
              </Label>
              <Input
                id="billing-cust-name"
                placeholder={paymentMode === 'kaatha' ? 'Customer name (required for Kaatha)' : 'Walk-in customer'}
                required={paymentMode === 'kaatha'}
                value={custName}
                onChange={(e) => {
                  setCustName(e.target.value);
                  nameAutofilledRef.current = false;
                }}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-sale-note">
                Sale Note{' '}
                {paymentMode === 'kaatha' && kaathaRequireNote ? (
                  <span className="text-destructive">*</span>
                ) : (
                  <span className="text-xs font-normal text-muted-foreground">(Optional)</span>
                )}
              </Label>
              <Input
                id="billing-sale-note"
                placeholder={
                  paymentMode === 'kaatha'
                    ? 'e.g. Will pay on Friday'
                    : 'Optional reference note for this bill'
                }
                required={paymentMode === 'kaatha' && kaathaRequireNote}
                value={saleNote}
                onChange={(e) => setSaleNote(e.target.value)}
              />
            </div>

            {/* Payment Mode */}
            <div className="flex flex-col gap-2">
              <Label>Payment Mode</Label>
              <ToggleGroup
                type="single"
                value={paymentMode}
                onValueChange={(val) => {
                  if (val) setPaymentMode(val as PaymentMode);
                }}
                className={cn('grid', kaathaEnabled ? 'grid-cols-5' : 'grid-cols-4')}
              >
                <ToggleGroupItem value="cash">Cash</ToggleGroupItem>
                <ToggleGroupItem value="upi">UPI</ToggleGroupItem>
                <ToggleGroupItem value="card">Card</ToggleGroupItem>
                <ToggleGroupItem value="split">Split</ToggleGroupItem>
                {kaathaEnabled && <ToggleGroupItem value="kaatha">Kaatha</ToggleGroupItem>}
              </ToggleGroup>

              {paymentMode === 'kaatha' && kaathaEnabled && (
                <div className="flex flex-col gap-2 rounded-lg border border-status-warning-fg/30 bg-status-warning-bg/25 p-2.5">
                  <p className="text-xs font-medium text-muted-foreground">
                    Paid now (leave blank for full Kaatha)
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="kaatha-cash" className="text-xs">
                        Cash
                      </Label>
                      <Input
                        id="kaatha-cash"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={splitCash}
                        onChange={(e) => setSplitCash(e.target.value)}
                        className="h-9 min-h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="kaatha-upi" className="text-xs">
                        UPI
                      </Label>
                      <Input
                        id="kaatha-upi"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={splitUpi}
                        onChange={(e) => setSplitUpi(e.target.value)}
                        className="h-9 min-h-9 text-xs tabular-nums"
                      />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="kaatha-card" className="text-xs">
                        Card
                      </Label>
                      <Input
                        id="kaatha-card"
                        type="number"
                        min="0"
                        step="0.01"
                        placeholder="0"
                        value={splitCard}
                        onChange={(e) => setSplitCard(e.target.value)}
                        className="h-9 min-h-9 text-xs tabular-nums"
                      />
                    </div>
                  </div>
                  <div
                    id="kaatha-balance"
                    aria-live="polite"
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-1 rounded-md border px-2.5 py-1.5 text-xs font-medium tabular-nums',
                      kaathaPayment.overpaid
                        ? 'border-destructive/30 bg-status-danger-bg/60 text-status-danger-fg'
                        : 'border-status-warning-fg/30 bg-card text-foreground',
                    )}
                  >
                    {kaathaPayment.overpaid ? (
                      <span>
                        Overpaid by {formatCurrency(kaathaPayment.paidNow - total, currency, locale)}
                      </span>
                    ) : (
                      <>
                        <span>
                          Paid now: {formatCurrency(kaathaPayment.paidNow, currency, locale)}
                        </span>
                        <span className="font-semibold text-status-warning-fg">
                          Kaatha due: {formatCurrency(kaathaPayment.amountDue, currency, locale)}
                        </span>
                      </>
                    )}
                  </div>
                </div>
              )}

              {paymentMode === 'split' && (
                <div className="flex flex-col gap-2 pt-1">
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="split-cash" className="text-xs">
                        Cash
                      </Label>
                      <div className="flex gap-1">
                        <Input
                          id="split-cash"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0"
                          value={splitCash}
                          onChange={(e) => setSplitCash(e.target.value)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label="Fill Cash"
                          title="Fill remaining balance into Cash"
                          onClick={() => handleFillSplitField('cash')}
                        >
                          Fill
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <Label htmlFor="split-upi" className="text-xs">
                        UPI
                      </Label>
                      <div className="flex gap-1">
                        <Input
                          id="split-upi"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0"
                          value={splitUpi}
                          onChange={(e) => setSplitUpi(e.target.value)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label="Fill UPI"
                          title="Fill remaining balance into UPI"
                          onClick={() => handleFillSplitField('upi')}
                        >
                          Fill
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-col gap-1">
                      <Label htmlFor="split-card" className="text-xs">
                        Card
                      </Label>
                      <div className="flex gap-1">
                        <Input
                          id="split-card"
                          type="number"
                          min="0"
                          step="0.01"
                          placeholder="0"
                          value={splitCard}
                          onChange={(e) => setSplitCard(e.target.value)}
                        />
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          aria-label="Fill Card"
                          title="Fill remaining balance into Card"
                          onClick={() => handleFillSplitField('card')}
                        >
                          Fill
                        </Button>
                      </div>
                    </div>
                  </div>

                  <div
                    id="split-balance"
                    aria-live="polite"
                    className={cn(
                      'flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-xs font-medium',
                      splitSum > 0 && Math.abs(splitDiff) <= 0.01
                        ? 'border-status-success-fg/30 bg-status-success-bg/60 text-status-success-fg'
                        : splitDiff < -0.01
                          ? 'border-destructive/30 bg-status-danger-bg/60 text-status-danger-fg'
                          : 'border-border bg-muted/50 text-muted-foreground',
                    )}
                  >
                    <span>
                      {splitSum === 0
                        ? `Total to split: ${formatCurrency(total, currency, locale)}`
                        : Math.abs(splitDiff) <= 0.01
                          ? '✓ Split matches total'
                          : splitDiff > 0
                            ? `Remaining: ${formatCurrency(splitDiff, currency, locale)}`
                            : `Over by ${formatCurrency(Math.abs(splitDiff), currency, locale)}`}
                    </span>
                    {splitDiff > 0.01 && (
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        className="h-7 min-h-7 px-2.5 text-xs"
                        onClick={handleAutoFillRemaining}
                      >
                        Auto-fill
                      </Button>
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Totals Summary */}
            <div className="flex flex-col gap-1 rounded-xl bg-muted/60 p-3 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatCurrency(subtotal, currency, locale)}</span>
              </div>
              {itemDiscountTotal > 0 && (
                <div className="flex justify-between text-status-success-fg">
                  <span>Item Discounts ({itemDiscountPct}%)</span>
                  <span className="tabular-nums">-{formatCurrency(itemDiscountTotal, currency, locale)}</span>
                </div>
              )}
              {extraOverallDiscount > 0 && (
                <div className="flex justify-between text-status-success-fg">
                  <span>Extra Discount</span>
                  <span className="tabular-nums">-{formatCurrency(extraOverallDiscount, currency, locale)}</span>
                </div>
              )}
              {itemDiscountTotal > 0 && extraOverallDiscount > 0 && (
                <div className="flex justify-between text-xs font-medium text-status-success-fg">
                  <span>Total Discount ({totalDiscountPct}%)</span>
                  <span className="tabular-nums">-{formatCurrency(discount, currency, locale)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-foreground">
                <span>Total Payable</span>
                <span className="tabular-nums">{formatCurrency(total, currency, locale)}</span>
              </div>
              {paymentMode === 'kaatha' && kaathaEnabled && (
                <>
                  <div className="flex justify-between text-xs text-muted-foreground">
                    <span>Paid Now</span>
                    <span className="tabular-nums">{formatCurrency(kaathaPayment.paidNow, currency, locale)}</span>
                  </div>
                  <div className="flex justify-between text-xs font-semibold text-status-warning-fg">
                    <span>Kaatha Due</span>
                    <span className="tabular-nums">{formatCurrency(kaathaPayment.amountDue, currency, locale)}</span>
                  </div>
                </>
              )}
            </div>

            {submitErr && (
              <Alert variant="destructive">
                <AlertDescription>{submitErr}</AlertDescription>
              </Alert>
            )}

            <Button
              type="button"
              variant="checkout"
              size="lg"
              disabled={submitting}
              onClick={() => void handleCheckout()}
              className="w-full"
            >
              {submitting
                ? 'Saving Sale...'
                : paymentMode === 'kaatha' && kaathaPayment.amountDue > 0.009
                  ? `Complete Kaatha Sale (${formatCurrency(kaathaPayment.amountDue, currency, locale)} due)`
                  : `Complete Sale (${formatCurrency(total, currency, locale)})`}
            </Button>
          </CardContent>
        </Card>
      </aside>

      {/* Variant / Size Picker Dialog */}
      <VariantPickerDialog
        item={variantItem}
        currency={currency}
        locale={locale}
        onClose={() => setVariantItem(null)}
        onSelect={handleVariantChosen}
      />

      {/* Ad-hoc Item Dialog */}
      <Dialog
        open={adhocOpen}
        onOpenChange={(next) => {
          if (!next && adhocDirty) {
            setDirtyConfirmOpen(true);
            return;
          }
          setAdhocOpen(next);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Add Other Item</DialogTitle>
            <DialogDescription>Quickly bill a custom item not listed in inventory.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="adhoc-name">Item name</Label>
              <Input id="adhoc-name" value={adhocName} onChange={(e) => setAdhocName(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor="adhoc-price">Price ({currency})</Label>
              <Input
                id="adhoc-price"
                type="number"
                min="0"
                step="any"
                value={adhocPrice}
                onChange={(e) => setAdhocPrice(e.target.value)}
              />
            </div>
            {adhocErr && (
              <Alert variant="destructive">
                <AlertDescription>{adhocErr}</AlertDescription>
              </Alert>
            )}
          </div>
          <DialogFooter>
            <Button
              type="button"
              data-dialog-primary="true"
              onClick={() => {
                const name = adhocName.trim();
                const price = Number.parseFloat(adhocPrice);
                if (!name || Number.isNaN(price) || price <= 0) {
                  setAdhocErr('Enter a valid item name and positive price.');
                  return;
                }
                addLineToCart({
                  key: `adhoc::${name}::${price}`,
                  item_id: null,
                  name,
                  price,
                  purchase_price: 0,
                  unit: 'pcs',
                  maxStock: 9999,
                  adhoc: true,
                });
                setAdhocName('');
                setAdhocPrice('');
                setAdhocErr('');
                setAdhocOpen(false);
              }}
            >
              Add to Cart
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <DirtyGuardDialog
        open={dirtyConfirmOpen}
        onOpenChange={setDirtyConfirmOpen}
        onConfirmDiscard={() => {
          setDirtyConfirmOpen(false);
          setAdhocName('');
          setAdhocPrice('');
          setAdhocErr('');
          setAdhocOpen(false);
        }}
      />

      {/* Post-sale Ad-hoc Inventory Save Prompt */}
      {onSaveAdhocToInventory && (
        <SaveAdhocPromptDialog
          item={adhocQueue[0] || null}
          currency={currency}
          locale={locale}
          onSave={onSaveAdhocToInventory}
          onSkip={advanceAdhocQueue}
        />
      )}
    </div>
  );
}
