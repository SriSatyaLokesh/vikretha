import { useMemo, useRef, useState } from 'react';
import { Minus, Plus, Search, ShoppingCart, Trash2 } from 'lucide-react';
import {
  findItemByBarcode,
  type InventoryItemRecord,
} from '@/lib/costing';
import type { CustomerRecord } from '@/lib/customers';
import { isValidPhone } from '@/lib/customers';
import { useHotkeys } from '@/lib/shortcuts';
import { cn, formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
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

export type PaymentMode = 'cash' | 'upi' | 'card' | 'split';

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
}

export interface SubmitSalePayload {
  items: CartLine[];
  subtotal: number;
  discount: number;
  total: number;
  payment_mode: PaymentMode;
  payment_split: { cash: number; upi: number; card: number } | null;
  customer_name: string | null;
  customer_phone: string | null;
}

export interface BillingWorkspaceProps {
  inventory: InventoryItemRecord[];
  customers: CustomerRecord[];
  canViewCustomers: boolean;
  currency: string;
  locale: string;
  onSubmitSale: (payload: SubmitSalePayload) => Promise<string | void>;
}

function getAvailableStock(item: InventoryItemRecord, sizeKey?: string | null): number {
  if (sizeKey && item.sizes && item.sizes[sizeKey]) {
    return Number(item.sizes[sizeKey].stock ?? 0);
  }
  return Number(item.stock ?? 0);
}

export function BillingWorkspace({
  inventory,
  customers,
  canViewCustomers,
  currency,
  locale,
  onSubmitSale,
}: BillingWorkspaceProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  const [queryText, setQueryText] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [discMode, setDiscMode] = useState<'pct' | 'flat'>('pct');
  const [discRaw, setDiscRaw] = useState('');
  const [paymentMode, setPaymentMode] = useState<PaymentMode>('cash');
  const [splitCash, setSplitCash] = useState('');
  const [splitUpi, setSplitUpi] = useState('');
  const [splitCard, setSplitCard] = useState('');
  const [custPhone, setCustPhone] = useState('');
  const [custName, setCustName] = useState('');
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

  const adhocDirty = adhocName.trim().length > 0 || adhocPrice.trim().length > 0;

  const filteredProducts = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    if (!q) return inventory;
    return inventory.filter(
      (it) =>
        String(it.name || '').toLowerCase().includes(q) ||
        String(it.barcode || '').toLowerCase().includes(q),
    );
  }, [inventory, queryText]);

  const subtotal = useMemo(
    () => +cart.reduce((sum, line) => sum + line.price * line.qty, 0).toFixed(2),
    [cart],
  );
  const discNum = Number.parseFloat(discRaw) || 0;
  const discount = useMemo(
    () =>
      +(discMode === 'pct'
        ? (subtotal * Math.min(Math.max(discNum, 0), 100)) / 100
        : Math.min(Math.max(discNum, 0), subtotal)).toFixed(2),
    [discMode, discNum, subtotal],
  );
  const total = +(subtotal - discount).toFixed(2);

  function addLineToCart(nextLine: Omit<CartLine, 'qty'>) {
    setSubmitErr('');
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.key === nextLine.key);
      if (idx >= 0) {
        const current = prev[idx];
        if (!current.adhoc && current.qty >= current.maxStock) return prev;
        return prev.map((c, i) => (i === idx ? { ...c, qty: c.qty + 1 } : c));
      }
      return [...prev, { ...nextLine, qty: 1 }];
    });
  }

  function handleProductSelect(item: InventoryItemRecord) {
    if (item.hasSizes && item.sizes && Object.keys(item.sizes).length > 0) {
      setVariantItem(item);
      return;
    }
    const maxStock = getAvailableStock(item);
    if (maxStock <= 0) {
      setSubmitErr(`"${item.name || 'Item'}" is out of stock.`);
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
  }

  function handleSearchSubmit() {
    const q = queryText.trim();
    if (!q) return;
    const barcodeHit = findItemByBarcode(inventory, q);
    if (barcodeHit) {
      if (barcodeHit.sizeKey && barcodeHit.item.sizes?.[barcodeHit.sizeKey]) {
        const sz = barcodeHit.item.sizes[barcodeHit.sizeKey];
        const szStock = Number(sz.stock ?? 0);
        if (szStock <= 0) {
          setSubmitErr(`"${barcodeHit.item.name} (${barcodeHit.sizeKey})" is out of stock.`);
          return;
        }
        addLineToCart({
          key: `${barcodeHit.item.id}::${barcodeHit.sizeKey}`,
          item_id: barcodeHit.item.id,
          name: `${barcodeHit.item.name} (${barcodeHit.sizeKey})`,
          price: Number(sz.price ?? barcodeHit.item.price ?? 0),
          purchase_price: Number(sz.purchase_price ?? barcodeHit.item.purchase_price ?? 0),
          unit: String(barcodeHit.item.unit || 'pcs'),
          size_key: barcodeHit.sizeKey,
          size_label: barcodeHit.sizeKey,
          maxStock: szStock,
        });
      } else {
        handleProductSelect(barcodeHit.item);
      }
      setQueryText('');
      return;
    }
    if (filteredProducts.length > 0) {
      handleProductSelect(filteredProducts[0]);
    }
  }

  function adjustQty(key: string, delta: number) {
    setCart((prev) =>
      prev
        .map((line) => {
          if (line.key !== key) return line;
          const nextQty = line.qty + delta;
          if (nextQty <= 0) return null;
          if (!line.adhoc && nextQty > line.maxStock) return line;
          return { ...line, qty: nextQty };
        })
        .filter((x): x is CartLine => x !== null),
    );
  }

  async function handleCheckout() {
    if (submittingRef.current) return;
    if (cart.length === 0) {
      setSubmitErr('Add at least one product to the cart.');
      return;
    }
    const cleanPhone = custPhone.trim();
    if (cleanPhone && !isValidPhone(cleanPhone)) {
      setSubmitErr('Customer phone must be 10 digits or +91XXXXXXXXXX.');
      return;
    }
    const splitObj =
      paymentMode === 'split'
        ? {
            cash: +(Number.parseFloat(splitCash) || 0).toFixed(2),
            upi: +(Number.parseFloat(splitUpi) || 0).toFixed(2),
            card: +(Number.parseFloat(splitCard) || 0).toFixed(2),
          }
        : null;

    if (splitObj) {
      if (splitObj.cash < 0 || splitObj.upi < 0 || splitObj.card < 0) {
        setSubmitErr('Split amounts cannot be negative.');
        return;
      }
      const splitSum = +(splitObj.cash + splitObj.upi + splitObj.card).toFixed(2);
      if (Math.abs(splitSum - total) > 0.01) {
        setSubmitErr(
          `Split amounts (${formatCurrency(splitSum, currency, locale)}) must equal total (${formatCurrency(
            total,
            currency,
            locale,
          )}).`,
        );
        return;
      }
    }

    setSubmitErr('');
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSubmitSale({
        items: cart,
        subtotal,
        discount,
        total,
        payment_mode: paymentMode,
        payment_split: splitObj,
        customer_name: custName.trim() || null,
        customer_phone: cleanPhone || null,
      });
    } catch (err) {
      setSubmitErr((err as Error).message || 'Could not complete sale.');
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  useHotkeys([
    {
      key: '/',
      handler: () => searchRef.current?.focus(),
    },
    {
      key: 'Enter',
      ctrlOrMeta: true,
      allowInInput: true,
      handler: () => {
        void handleCheckout();
      },
    },
  ]);

  function handleGridArrowKey(idx: number, key: string) {
    if (!gridRef.current) return;
    const buttons = Array.from(gridRef.current.querySelectorAll<HTMLButtonElement>('[data-product-card="true"]'));
    if (buttons.length === 0) return;

    let cols = 1;
    if (buttons.length > 1) {
      const firstTop = buttons[0].getBoundingClientRect().top;
      cols = buttons.filter((b) => Math.abs(b.getBoundingClientRect().top - firstTop) < 8).length || 1;
    }

    let nextIdx = idx;
    if (key === 'ArrowRight') nextIdx = Math.min(buttons.length - 1, idx + 1);
    else if (key === 'ArrowLeft') nextIdx = Math.max(0, idx - 1);
    else if (key === 'ArrowDown') nextIdx = Math.min(buttons.length - 1, idx + cols);
    else if (key === 'ArrowUp') nextIdx = Math.max(0, idx - cols);
    else return;

    buttons[nextIdx]?.focus();
  }

  function handlePhoneBlur() {
    if (!canViewCustomers || !custPhone.trim() || custName.trim()) return;
    const digits = custPhone.replace(/\D/g, '').slice(-10);
    const hit = customers.find((c) => c.phone.replace(/\D/g, '').slice(-10) === digits);
    if (hit?.name) setCustName(hit.name);
  }

  return (
    <div className="flex flex-col gap-5 lg:flex-row lg:items-start">
      {/* Left: Catalog & Search */}
      <section className="flex min-w-0 flex-1 flex-col gap-4" aria-label="Product catalog">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              ref={searchRef}
              aria-label="Search products or scan barcode"
              placeholder="Search products or scan barcode (/)"
              value={queryText}
              onChange={(e) => setQueryText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey) {
                  e.preventDefault();
                  handleSearchSubmit();
                }
              }}
              className="pl-9"
            />
          </div>
          <Button type="button" variant="outline" onClick={() => setAdhocOpen(true)}>
            + Other item
          </Button>
        </div>

        <div ref={gridRef} className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredProducts.map((item, idx) => {
            const stock = item.hasSizes && item.sizes
              ? Object.values(item.sizes).reduce((s, v) => s + Number(v.stock || 0), 0)
              : Number(item.stock ?? 0);
            const lowThreshold = Number(item.lowStockThreshold ?? 5);
            const out = stock <= 0;
            const low = !out && stock <= lowThreshold;

            return (
              <button
                key={item.id}
                type="button"
                data-product-card="true"
                onClick={() => handleProductSelect(item)}
                onKeyDown={(e) => {
                  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
                    e.preventDefault();
                    handleGridArrowKey(idx, e.key);
                  }
                }}
                className={cn(
                  'flex min-h-24 cursor-pointer flex-col justify-between gap-2 rounded-xl border border-border bg-card p-3.5 text-left transition-colors hover:border-primary focus-visible:outline-2 focus-visible:outline-ring',
                  out && 'opacity-65',
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold text-card-foreground">{item.name}</span>
                  <Badge variant={out ? 'danger' : low ? 'warning' : 'success'}>
                    {out ? 'Out' : `${stock} ${item.unit || ''}`.trim()}
                  </Badge>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span className="tabular-nums font-bold text-primary">
                    {formatCurrency(Number(item.price || 0), currency, locale)}
                  </span>
                  {item.hasSizes && <span className="text-xs text-muted-foreground">Select size</span>}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Right: Sticky Cashier Cart & Checkout */}
      <aside aria-label="Active bill cart" className="w-full shrink-0 lg:sticky lg:top-20 lg:w-[400px] xl:w-[430px]">
        <Card>
          <CardHeader className="border-b border-border pb-3">
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-lg">
                <ShoppingCart className="size-5 text-primary" />
                Current Bill
              </CardTitle>
              <Badge variant="secondary" className="tabular-nums">
                {cart.reduce((s, c) => s + c.qty, 0)} items
              </Badge>
            </div>
          </CardHeader>

          <CardContent className="flex flex-col gap-4 pt-4">
            {cart.length === 0 ? (
              <p className="py-6 text-center text-sm text-muted-foreground">
                Select products or scan a barcode to start billing.
              </p>
            ) : (
              <ul className="flex max-h-72 flex-col gap-2 overflow-y-auto pr-1">
                {cart.map((line) => (
                  <li
                    key={line.key}
                    className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/60 p-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-foreground">{line.name}</p>
                      <p className="tabular-nums text-xs text-muted-foreground">
                        {formatCurrency(line.price, currency, locale)} × {line.qty}
                      </p>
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
                  </li>
                ))}
              </ul>
            )}

            {/* Discount + Customer */}
            <div className="grid grid-cols-1 gap-3 border-t border-border pt-3 sm:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-discount">Discount ({discMode === 'pct' ? '%' : currency})</Label>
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
              <div className="flex flex-col gap-1.5">
                <Label htmlFor="billing-cust-phone">Customer Phone</Label>
                <Input
                  id="billing-cust-phone"
                  type="tel"
                  placeholder="10-digit mobile"
                  value={custPhone}
                  onChange={(e) => setCustPhone(e.target.value)}
                  onBlur={handlePhoneBlur}
                />
              </div>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="billing-cust-name">Customer Name (Optional)</Label>
              <Input
                id="billing-cust-name"
                placeholder="Walk-in customer"
                value={custName}
                onChange={(e) => setCustName(e.target.value)}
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
                className="grid grid-cols-4"
              >
                <ToggleGroupItem value="cash">Cash</ToggleGroupItem>
                <ToggleGroupItem value="upi">UPI</ToggleGroupItem>
                <ToggleGroupItem value="card">Card</ToggleGroupItem>
                <ToggleGroupItem value="split">Split</ToggleGroupItem>
              </ToggleGroup>

              {paymentMode === 'split' && (
                <div className="grid grid-cols-3 gap-2 pt-1">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="split-cash" className="text-xs">Cash</Label>
                    <Input id="split-cash" type="number" min="0" value={splitCash} onChange={(e) => setSplitCash(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="split-upi" className="text-xs">UPI</Label>
                    <Input id="split-upi" type="number" min="0" value={splitUpi} onChange={(e) => setSplitUpi(e.target.value)} />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="split-card" className="text-xs">Card</Label>
                    <Input id="split-card" type="number" min="0" value={splitCard} onChange={(e) => setSplitCard(e.target.value)} />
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
              {discount > 0 && (
                <div className="flex justify-between text-status-success-fg">
                  <span>Discount</span>
                  <span className="tabular-nums">-{formatCurrency(discount, currency, locale)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-1.5 text-base font-bold text-foreground">
                <span>Total Payable</span>
                <span className="tabular-nums">{formatCurrency(total, currency, locale)}</span>
              </div>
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
              {submitting ? 'Saving Sale...' : `Complete Sale (${formatCurrency(total, currency, locale)})`}
            </Button>
          </CardContent>
        </Card>
      </aside>

      {/* Variant / Size Picker Dialog */}
      <Dialog open={Boolean(variantItem)} onOpenChange={(next) => !next && setVariantItem(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{variantItem?.name || 'Select Size'}</DialogTitle>
            <DialogDescription>Choose an available size to add to the bill.</DialogDescription>
          </DialogHeader>
          <div className="grid grid-cols-2 gap-2">
            {variantItem?.sizes &&
              Object.entries(variantItem.sizes).map(([sizeKey, entry]) => {
                const stock = Number(entry.stock ?? 0);
                return (
                  <Button
                    key={sizeKey}
                    type="button"
                    variant="outline"
                    disabled={stock <= 0}
                    className="justify-between"
                    onClick={() => {
                      addLineToCart({
                        key: `${variantItem.id}::${sizeKey}`,
                        item_id: variantItem.id,
                        name: `${variantItem.name} (${sizeKey})`,
                        price: Number(entry.price ?? variantItem.price ?? 0),
                        purchase_price: Number(entry.purchase_price ?? variantItem.purchase_price ?? 0),
                        unit: String(variantItem.unit || 'pcs'),
                        size_key: sizeKey,
                        size_label: sizeKey,
                        maxStock: stock,
                      });
                      setVariantItem(null);
                    }}
                  >
                    <span>{sizeKey}</span>
                    <span className="tabular-nums text-xs text-muted-foreground">
                      {formatCurrency(Number(entry.price ?? variantItem.price ?? 0), currency, locale)} ({stock})
                    </span>
                  </Button>
                );
              })}
          </div>
        </DialogContent>
      </Dialog>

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
              Add to Bill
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
    </div>
  );
}
