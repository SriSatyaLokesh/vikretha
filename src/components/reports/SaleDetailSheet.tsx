import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Pencil, Plus, Receipt, Search, Trash2, User } from 'lucide-react';
import type { BatchAllocation, InventoryItemRecord } from '@/lib/costing';
import type { SettlementMode } from '@/lib/sale-math';
import { formatCurrency } from '@/lib/utils';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { InfoPopoverButton } from './InfoPopoverButton';
import {
  formatMediumDateTime,
  formatShortDateTime,
  getSaleDisplayId,
  getSaleDocId,
  type ExtendedSaleItem,
  type ExtendedSaleRecord,
} from './report-helpers';

export interface AmendSaleItemInput {
  name: string;
  qty: number;
  price: number;
  purchase_price: number;
  unit: string;
  size_label: string;
  size_key: string;
  item_id: string;
  adhoc: boolean;
  line_total: number;
  line_cost: number;
  line_profit: number;
  batch_allocations?: BatchAllocation[];
}

export interface AmendSalePayload {
  originalSale: ExtendedSaleRecord;
  items: AmendSaleItemInput[];
  subtotal: number;
  discount: number;
  total: number;
}

export interface SettleKaathaPayload {
  sale: ExtendedSaleRecord;
  amount: number;
  mode: SettlementMode;
  note: string | null;
}

export interface SaleDetailSheetProps {
  sale: ExtendedSaleRecord | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canViewCostPrice: boolean;
  canViewCustomers: boolean;
  canAmendSales: boolean;
  currency: string;
  locale: string;
  onOpenReceipt: (saleId: string) => void;
  onNavigateCustomer?: (customerId: string | null) => void;
  onResolveCustomerId?: (phone: string) => Promise<string | null>;
  onLoadInventory?: () => Promise<InventoryItemRecord[]>;
  onSaveAmendedSale?: (saleDocId: string, payload: AmendSalePayload) => Promise<ExtendedSaleRecord | void>;
  onSettleKaatha?: (saleDocId: string, payload: SettleKaathaPayload) => Promise<ExtendedSaleRecord | void>;
}

interface EditableRow {
  rowKey: string;
  name: string;
  qty: string;
  price: string;
  purchase_price: number;
  unit: string;
  size_label: string;
  size_key: string;
  item_id: string;
  adhoc: boolean;
  batch_allocations?: BatchAllocation[];
}

function toEditableRow(item: ExtendedSaleItem, idx: number): EditableRow {
  return {
    rowKey: `${item.item_id || 'row'}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    name: String(item.name || ''),
    qty: String(item.qty ?? item.quantity ?? 1),
    price: String(item.price ?? 0),
    purchase_price: Number(item.purchase_price || 0),
    unit: String(item.unit || ''),
    size_label: String(item.size_label || ''),
    size_key: String(item.size_key || ''),
    item_id: String(item.item_id || ''),
    adhoc: Boolean(item.adhoc),
    batch_allocations: item.batch_allocations,
  };
}

export function SaleDetailSheet({
  sale,
  open,
  onOpenChange,
  canViewCostPrice,
  canViewCustomers,
  canAmendSales,
  currency,
  locale,
  onOpenReceipt,
  onNavigateCustomer,
  onResolveCustomerId,
  onLoadInventory,
  onSaveAmendedSale,
  onSettleKaatha,
}: SaleDetailSheetProps) {
  const [editOpen, setEditOpen] = useState(false);
  const [editRows, setEditRows] = useState<EditableRow[]>([]);
  const [editDiscount, setEditDiscount] = useState('0');
  const [editError, setEditError] = useState('');
  const [saving, setSaving] = useState(false);

  const [settleOpen, setSettleOpen] = useState(false);
  const [settleAmount, setSettleAmount] = useState('');
  const [settleMode, setSettleMode] = useState<SettlementMode>('cash');
  const [settleNote, setSettleNote] = useState('');
  const [settleErr, setSettleErr] = useState('');
  const [settling, setSettling] = useState(false);

  const [pickerOpen, setPickerOpen] = useState(false);
  const [pickerQuery, setPickerQuery] = useState('');
  const [inventoryItems, setInventoryItems] = useState<InventoryItemRecord[] | null>(null);
  const [inventoryLoading, setInventoryLoading] = useState(false);
  const [pickerVariantItem, setPickerVariantItem] = useState<InventoryItemRecord | null>(null);

  useEffect(() => {
    if (!sale) return;
    setEditOpen(false);
    setPickerOpen(false);
    setPickerQuery('');
    setPickerVariantItem(null);
    setEditError('');
    setEditRows((sale.items || []).map((it, idx) => toEditableRow(it, idx)));
    setEditDiscount(String(sale.discount ?? 0));
    setSettleOpen(false);
    setSettleAmount(sale.amount_due && sale.amount_due > 0 ? String(sale.amount_due) : '');
    setSettleMode('cash');
    setSettleNote('');
    setSettleErr('');
  }, [sale]);

  const editTotals = useMemo(() => {
    const subtotal = editRows.reduce((sum, r) => {
      const q = Number.parseFloat(r.qty) || 0;
      const p = Number.parseFloat(r.price) || 0;
      return sum + q * p;
    }, 0);
    let discount = Number.parseFloat(editDiscount) || 0;
    if (discount < 0) discount = 0;
    if (discount > subtotal) discount = subtotal;
    return {
      subtotal: Math.round(subtotal * 100) / 100,
      discount: Math.round(discount * 100) / 100,
      total: Math.round((subtotal - discount) * 100) / 100,
    };
  }, [editRows, editDiscount]);

  const filteredInventory = useMemo(() => {
    if (!inventoryItems) return [];
    const q = pickerQuery.trim().toLowerCase();
    if (!q) return inventoryItems;
    return inventoryItems.filter(
      (i) =>
        String(i.name || '').toLowerCase().includes(q) ||
        String(i.barcode || '').toLowerCase().includes(q),
    );
  }, [inventoryItems, pickerQuery]);

  async function handleTogglePicker() {
    if (pickerOpen) {
      setPickerOpen(false);
      setPickerVariantItem(null);
      return;
    }
    setPickerOpen(true);
    setPickerVariantItem(null);
    setPickerQuery('');
    if (!inventoryItems && onLoadInventory) {
      setInventoryLoading(true);
      try {
        const items = await onLoadInventory();
        setInventoryItems(items);
      } catch {
        setInventoryItems([]);
      } finally {
        setInventoryLoading(false);
      }
    }
  }

  function appendEditItem(partial: Omit<EditableRow, 'rowKey'>) {
    setEditRows((prev) => [
      ...prev,
      {
        ...partial,
        rowKey: `${partial.item_id || 'custom'}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      },
    ]);
  }

  async function handleSaveEdit() {
    if (!sale || saving || !onSaveAmendedSale) return;
    setEditError('');

    const parsedItems: AmendSaleItemInput[] = [];
    for (const r of editRows) {
      const cleanName = r.name.trim();
      if (!cleanName) continue;
      const qty = Number.parseInt(r.qty, 10);
      const price = Number.parseFloat(r.price);
      if (Number.isNaN(qty) || qty < 1 || Number.isNaN(price) || price < 0) {
        setEditError('Invalid qty or price — must be >= 1 and >= 0 respectively.');
        return;
      }
      const lineTotal = Math.round(qty * price * 100) / 100;
      const lineCost = Math.round(qty * r.purchase_price * 100) / 100;
      const lineProfit = Math.round((lineTotal - lineCost) * 100) / 100;
      parsedItems.push({
        name: cleanName,
        qty,
        price,
        purchase_price: r.purchase_price,
        unit: r.unit,
        size_label: r.size_label,
        size_key: r.size_key,
        item_id: r.item_id,
        adhoc: r.adhoc,
        line_total: lineTotal,
        line_cost: lineCost,
        line_profit: lineProfit,
        ...(r.batch_allocations ? { batch_allocations: r.batch_allocations } : {}),
      });
    }

    if (parsedItems.length === 0) {
      setEditError('At least one item is required.');
      return;
    }

    const subtotal = Math.round(parsedItems.reduce((s, i) => s + i.qty * i.price, 0) * 100) / 100;
    let discount = Number.parseFloat(editDiscount) || 0;
    if (discount < 0) discount = 0;
    if (discount > subtotal) discount = subtotal;
    discount = Math.round(discount * 100) / 100;
    const total = Math.round((subtotal - discount) * 100) / 100;

    setSaving(true);
    try {
      await onSaveAmendedSale(getSaleDocId(sale), {
        originalSale: sale,
        items: parsedItems,
        subtotal,
        discount,
        total,
      });
      setEditOpen(false);
      setPickerOpen(false);
    } catch (e) {
      setEditError((e as Error).message || 'Save failed. Please try again.');
    } finally {
      setSaving(false);
    }
  }

  if (!sale) {
    return (
      <Sheet open={open} onOpenChange={onOpenChange}>
        <SheetContent side="right" className="sm:max-w-xl">
          <SheetHeader>
            <SheetTitle>Sale Details</SheetTitle>
            <SheetDescription>Select a sale to view its details.</SheetDescription>
          </SheetHeader>
        </SheetContent>
      </Sheet>
    );
  }

  const docId = getSaleDocId(sale);
  const displaySaleId = getSaleDisplayId(sale);
  const amountDue = Number(sale.amount_due ?? 0);
  const isCreditDue = amountDue > 0.009;
  const amountPaid =
    sale.amount_paid != null ? Number(sale.amount_paid) : Math.max(0, Number(sale.total || 0) - amountDue);
  const itemDiscTotal = Number(sale.item_discount_total ?? 0);
  const extraDiscTotal = Number(sale.overall_discount ?? 0);
  const settlements = Array.isArray(sale.settlements) ? sale.settlements : [];
  const hasCostInfo =
    canViewCostPrice &&
    ((sale.items || []).some((item) => item.purchase_price != null || item.line_profit != null) ||
      sale.cogs != null);
  const canLinkCustomer = Boolean(
    canViewCustomers && (sale.customer_id || sale.customer_phone) && onNavigateCustomer,
  );
  const colSpanCount = hasCostInfo ? 6 : 4;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="sm:max-w-xl">
        <SheetHeader>
          <SheetTitle className="font-mono">{displaySaleId}</SheetTitle>
          <SheetDescription>{formatMediumDateTime(sale.timestamp, locale)}</SheetDescription>
        </SheetHeader>

        {Boolean(sale.editedAt) && (
          <div className="flex items-start gap-2 rounded-lg border border-status-warning-fg/30 bg-status-warning-bg px-3 py-2 text-xs text-status-warning-fg">
            <Pencil className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
            <span>
              Amended by <strong>{sale.editedBy || '—'}</strong> on{' '}
              {formatShortDateTime(sale.editedAt, locale)} &middot; Original total:{' '}
              <strong>{formatCurrency(sale.originalTotal ?? sale.total, currency, locale)}</strong>
            </span>
          </div>
        )}

        {(sale.customer_name || sale.customer_phone) &&
          (canLinkCustomer ? (
            <button
              type="button"
              onClick={async () => {
                onOpenChange(false);
                const targetId =
                  sale.customer_id ||
                  (sale.customer_phone && onResolveCustomerId
                    ? await onResolveCustomerId(sale.customer_phone)
                    : null);
                onNavigateCustomer?.(targetId || null);
              }}
              className="flex items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-left text-sm transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring"
            >
              <span className="flex min-w-0 items-center gap-2">
                <User className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                <span className="truncate font-medium">{sale.customer_name || 'Customer'}</span>
                {sale.customer_phone && (
                  <span className="tabular-nums text-xs text-muted-foreground">
                    {sale.customer_phone}
                  </span>
                )}
              </span>
              <span className="shrink-0 text-xs font-medium text-primary">→ profile</span>
            </button>
          ) : (
            <div className="flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
              <User className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="font-medium">{sale.customer_name || 'Customer'}</span>
              {sale.customer_phone && (
                <span className="tabular-nums text-xs text-muted-foreground">
                  {sale.customer_phone}
                </span>
              )}
            </div>
          ))}

        {/* Itemized Table */}
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full border-collapse text-xs sm:text-sm">
            <thead className="border-b border-border bg-muted/50 text-left text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2">Item</th>
                <th className="px-2 py-2 text-center">Size</th>
                <th className="px-2 py-2 text-center">Qty</th>
                <th className="px-2 py-2 text-right">Rate</th>
                {hasCostInfo && (
                  <>
                    <th className="px-2 py-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Cost
                        <InfoPopoverButton
                          title="Unit Purchase Cost"
                          description="Purchase price per unit at the time of sale."
                          formula="Item Purchase Price"
                        />
                      </span>
                    </th>
                    <th className="px-2 py-2 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Profit
                        <InfoPopoverButton
                          title="Line Profit"
                          description="Profit earned on this line item."
                          formula="(Sold Price × Qty) − (Purchase Price × Qty)"
                        />
                      </span>
                    </th>
                  </>
                )}
                <th className="px-3 py-2 text-right">Total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {(sale.items || []).map((item, idx) => {
                const qty = Number(item.qty ?? item.quantity ?? 0);
                const price = Number(item.price || 0);
                const lineTotal = item.line_total != null ? Number(item.line_total) : qty * price;
                const unitCost = item.purchase_price != null ? Number(item.purchase_price) : null;
                const lineCost =
                  item.line_cost != null
                    ? Number(item.line_cost)
                    : unitCost != null
                      ? unitCost * qty
                      : null;
                const lineProfit =
                  item.line_profit != null
                    ? Number(item.line_profit)
                    : lineCost != null
                      ? lineTotal - lineCost
                      : null;

                return (
                  <tr key={`${item.item_id || item.name || 'item'}-${idx}`}>
                    <td className="px-3 py-2 font-medium">
                      <div>{item.name || ''}</div>
                      {(item.discount_amount ?? 0) > 0 && (
                        <div className="tabular-nums text-[11px] font-normal text-status-success-fg">
                          Disc: -{formatCurrency(item.discount_amount || 0, currency, locale)}
                          {item.discount_pct ? ` (${item.discount_pct}%)` : ''}
                        </div>
                      )}
                    </td>
                    <td className="px-2 py-2 text-center text-muted-foreground">
                      {item.size_label || '—'}
                    </td>
                    <td className="px-2 py-2 text-center tabular-nums">{qty}</td>
                    <td className="px-2 py-2 text-right tabular-nums">
                      {formatCurrency(price, currency, locale)}
                    </td>
                    {hasCostInfo && (
                      <>
                        <td className="px-2 py-2 text-right tabular-nums text-muted-foreground">
                          {unitCost != null ? formatCurrency(unitCost, currency, locale) : '—'}
                        </td>
                        <td
                          className={
                            (lineProfit || 0) >= 0
                              ? 'px-2 py-2 text-right tabular-nums font-medium text-status-success-fg'
                              : 'px-2 py-2 text-right tabular-nums font-medium text-status-danger-fg'
                          }
                        >
                          {lineProfit != null ? formatCurrency(lineProfit, currency, locale) : '—'}
                        </td>
                      </>
                    )}
                    <td className="px-3 py-2 text-right tabular-nums font-semibold">
                      {formatCurrency(lineTotal, currency, locale)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot className="border-t border-border bg-muted/30 text-xs sm:text-sm">
              <tr>
                <td colSpan={colSpanCount} className="px-3 py-1.5 text-right text-muted-foreground">
                  Subtotal
                </td>
                <td className="px-3 py-1.5 text-right tabular-nums">
                  {formatCurrency(sale.subtotal ?? sale.total, currency, locale)}
                </td>
              </tr>
              {itemDiscTotal > 0 && extraDiscTotal > 0 ? (
                <>
                  <tr>
                    <td colSpan={colSpanCount} className="px-3 py-1 text-right text-status-success-fg">
                      Item Discounts
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums text-status-success-fg">
                      -{formatCurrency(itemDiscTotal, currency, locale)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={colSpanCount} className="px-3 py-1 text-right text-status-success-fg">
                      Extra Discount
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums text-status-success-fg">
                      -{formatCurrency(extraDiscTotal, currency, locale)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={colSpanCount} className="px-3 py-1.5 text-right text-muted-foreground">
                      Total Discount
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      -{formatCurrency(sale.discount || 0, currency, locale)}
                    </td>
                  </tr>
                </>
              ) : Number(sale.discount || 0) > 0 ? (
                <tr>
                  <td colSpan={colSpanCount} className="px-3 py-1.5 text-right text-muted-foreground">
                    Discount
                  </td>
                  <td className="px-3 py-1.5 text-right tabular-nums">
                    -{formatCurrency(sale.discount || 0, currency, locale)}
                  </td>
                </tr>
              ) : null}
              <tr className="font-bold">
                <td colSpan={colSpanCount} className="px-3 py-2 text-right">
                  Total
                </td>
                <td className="px-3 py-2 text-right tabular-nums">
                  {formatCurrency(sale.total, currency, locale)}
                </td>
              </tr>
              {(isCreditDue || sale.payment_mode === 'kaatha') && (
                <>
                  <tr className="text-xs text-muted-foreground">
                    <td colSpan={colSpanCount} className="px-3 py-1 text-right">
                      Paid
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums text-status-success-fg">
                      {formatCurrency(amountPaid, currency, locale)}
                    </td>
                  </tr>
                  <tr className="text-xs font-semibold">
                    <td colSpan={colSpanCount} className="px-3 py-1 text-right">
                      Kaatha Due
                    </td>
                    <td className="px-3 py-1 text-right tabular-nums text-status-warning-fg">
                      {formatCurrency(amountDue, currency, locale)}
                    </td>
                  </tr>
                </>
              )}
              {hasCostInfo && sale.cogs != null && (
                <>
                  <tr className="border-t border-dashed border-border text-xs text-muted-foreground">
                    <td colSpan={colSpanCount} className="px-3 py-1.5 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Total COGS
                        <InfoPopoverButton
                          title="Total Purchase Cost (COGS)"
                          description="Total purchase cost of all items sold in this bill."
                          formula="Σ(Item Purchase Price × Qty)"
                        />
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {formatCurrency(sale.cogs, currency, locale)}
                    </td>
                  </tr>
                  <tr className="text-xs font-semibold text-status-success-fg">
                    <td colSpan={colSpanCount} className="px-3 py-1.5 text-right">
                      <span className="inline-flex items-center justify-end gap-1">
                        Gross Profit
                        <InfoPopoverButton
                          title="Gross Profit"
                          description="Profit earned on this bill after discounts."
                          formula="Bill Total − Total COGS"
                        />
                      </span>
                    </td>
                    <td className="px-3 py-1.5 text-right tabular-nums">
                      {formatCurrency(sale.gross_profit ?? 0, currency, locale)}
                      {sale.profit_margin_pct != null ? ` (${sale.profit_margin_pct}%)` : ''}
                    </td>
                  </tr>
                </>
              )}
            </tfoot>
          </table>
        </div>

        {/* Sale Note & Kaatha Settlement */}
        {sale.note && (
          <div className="rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground">
            <strong className="text-foreground">Sale Note:</strong> {sale.note}
          </div>
        )}

        {(isCreditDue || settlements.length > 0 || sale.payment_mode === 'kaatha') && (
          <div className="flex flex-col gap-2.5 rounded-xl border border-status-warning-fg/30 bg-status-warning-bg/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold uppercase tracking-wide text-foreground">
                  Kaatha Status
                </span>
                <Badge variant={isCreditDue ? 'warning' : 'success'}>
                  {isCreditDue ? (amountPaid > 0 ? 'Partial' : 'Unpaid') : 'Settled'}
                </Badge>
              </div>
              {isCreditDue && onSettleKaatha && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSettleOpen((prev) => !prev);
                    setSettleAmount(String(amountDue));
                    setSettleErr('');
                  }}
                >
                  {settleOpen ? 'Cancel' : 'Record Settlement'}
                </Button>
              )}
            </div>

            {settleOpen && isCreditDue && onSettleKaatha && (
              <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="settle-amount" className="text-xs">
                      Amount ({currency})
                    </Label>
                    <Input
                      id="settle-amount"
                      type="number"
                      min="0.01"
                      max={amountDue}
                      step="0.01"
                      value={settleAmount}
                      onChange={(e) => setSettleAmount(e.target.value)}
                      className="min-h-9 text-xs tabular-nums"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="settle-mode" className="text-xs">
                      Payment Mode
                    </Label>
                    <select
                      id="settle-mode"
                      value={settleMode}
                      onChange={(e) => setSettleMode(e.target.value as SettlementMode)}
                      className="min-h-9 rounded-lg border border-input bg-card px-2.5 py-1 text-xs text-card-foreground focus-visible:outline-2 focus-visible:outline-ring"
                    >
                      <option value="cash">Cash</option>
                      <option value="upi">UPI</option>
                      <option value="card">Card</option>
                    </select>
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="settle-note" className="text-xs">
                    Note (Optional)
                  </Label>
                  <Input
                    id="settle-note"
                    placeholder="e.g. Received via GPay"
                    value={settleNote}
                    onChange={(e) => setSettleNote(e.target.value)}
                    className="min-h-9 text-xs"
                  />
                </div>
                {settleErr && (
                  <Alert variant="destructive">
                    <AlertDescription className="text-xs">{settleErr}</AlertDescription>
                  </Alert>
                )}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setSettleAmount(String(amountDue))}
                  >
                    Fill full due ({formatCurrency(amountDue, currency, locale)})
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={settling}
                    onClick={async () => {
                      const amt = Number.parseFloat(settleAmount);
                      if (Number.isNaN(amt) || amt <= 0) {
                        setSettleErr('Enter a valid amount greater than 0.');
                        return;
                      }
                      if (amt > amountDue + 0.01) {
                        setSettleErr(`Amount cannot exceed due balance (${formatCurrency(amountDue, currency, locale)}).`);
                        return;
                      }
                      setSettleErr('');
                      setSettling(true);
                      try {
                        await onSettleKaatha(docId, {
                          sale,
                          amount: Math.min(amt, amountDue),
                          mode: settleMode,
                          note: settleNote.trim() || null,
                        });
                        setSettleOpen(false);
                        setSettleNote('');
                      } catch (err) {
                        setSettleErr((err as Error).message || 'Could not record settlement.');
                      } finally {
                        setSettling(false);
                      }
                    }}
                  >
                    {settling ? 'Saving…' : 'Save Settlement'}
                  </Button>
                </div>
              </div>
            )}

            {settlements.length > 0 && (
              <div className="flex flex-col gap-1 border-t border-border/60 pt-2">
                <span className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Settlement History
                </span>
                <ul className="flex flex-col gap-1 text-xs">
                  {settlements.map((st, idx) => (
                    <li
                      key={`${st.settled_at}-${idx}`}
                      className="flex items-start justify-between gap-2 rounded-md bg-background/70 px-2.5 py-1.5"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="font-medium text-foreground">
                          {st.mode.toUpperCase()} · {formatShortDateTime(st.settled_at, locale)}
                        </p>
                        {(st.note || st.settled_by) && (
                          <p className="truncate text-[11px] text-muted-foreground">
                            {[st.note, st.settled_by ? `by ${st.settled_by}` : null].filter(Boolean).join(' · ')}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 tabular-nums font-semibold text-status-success-fg">
                        +{formatCurrency(st.amount, currency, locale)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        )}

        {/* Actions */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
            <ArrowLeft className="size-4" />
            Back
          </Button>
          <Button
            type="button"
            onClick={() => {
              onOpenChange(false);
              onOpenReceipt(docId);
            }}
          >
            <Receipt className="size-4" />
            View / Resend Receipt
          </Button>
        </div>

        {/* Inline Edit Bill (sales.amend) */}
        {canAmendSales && (
          <div className="mt-2 flex flex-col gap-3 border-t border-border pt-4">
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-expanded={editOpen}
                onClick={() => {
                  setEditOpen((prev) => !prev);
                  setEditError('');
                }}
              >
                <Pencil className="size-3.5" />
                Edit Bill
              </Button>
            </div>

            {editOpen && (
              <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/20 p-3.5">
                <p className="text-xs font-medium text-status-warning-fg">
                  Changes are permanent and logged. Edit only to correct errors.
                </p>

                <div className="flex flex-col gap-2">
                  <div className="grid grid-cols-[1fr_4.5rem_5.5rem_2.25rem] gap-1.5 text-[11px] font-semibold uppercase text-muted-foreground">
                    <span>Item</span>
                    <span>Qty</span>
                    <span>Price ({currency})</span>
                    <span className="sr-only">Remove</span>
                  </div>
                  {editRows.map((row) => (
                    <div
                      key={row.rowKey}
                      className="grid grid-cols-[1fr_4.5rem_5.5rem_2.25rem] items-center gap-1.5"
                    >
                      <Input
                        aria-label="Edit item name"
                        value={row.name}
                        onChange={(e) =>
                          setEditRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, name: e.target.value } : r,
                            ),
                          )
                        }
                        className="min-h-9 px-2.5 py-1 text-xs"
                      />
                      <Input
                        aria-label="Edit item quantity"
                        type="number"
                        min={1}
                        step={1}
                        value={row.qty}
                        onChange={(e) =>
                          setEditRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, qty: e.target.value } : r,
                            ),
                          )
                        }
                        className="min-h-9 px-2 py-1 text-xs tabular-nums"
                      />
                      <Input
                        aria-label="Edit item price"
                        type="number"
                        min={0}
                        step="0.01"
                        value={row.price}
                        onChange={(e) =>
                          setEditRows((prev) =>
                            prev.map((r) =>
                              r.rowKey === row.rowKey ? { ...r, price: e.target.value } : r,
                            ),
                          )
                        }
                        className="min-h-9 px-2 py-1 text-xs tabular-nums"
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label="Remove row"
                        onClick={() =>
                          setEditRows((prev) => prev.filter((r) => r.rowKey !== row.rowKey))
                        }
                      >
                        <Trash2 className="size-3.5 text-destructive" />
                      </Button>
                    </div>
                  ))}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => void handleTogglePicker()}>
                    <Plus className="size-3.5" />
                    From inventory
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      appendEditItem({
                        name: '',
                        qty: '1',
                        price: '0',
                        purchase_price: 0,
                        unit: '',
                        size_label: '',
                        size_key: '',
                        item_id: '',
                        adhoc: true,
                      });
                      setPickerOpen(false);
                    }}
                  >
                    <Plus className="size-3.5" />
                    Custom item
                  </Button>
                </div>

                {/* Inventory Searchable Picker */}
                {pickerOpen && (
                  <div className="flex flex-col gap-2 rounded-lg border border-border bg-card p-2.5">
                    {pickerVariantItem ? (
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2 border-b border-border pb-1.5">
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => setPickerVariantItem(null)}
                          >
                            <ArrowLeft className="size-3.5" />
                            Back
                          </Button>
                          <span className="truncate text-xs font-semibold">
                            {pickerVariantItem.name}
                          </span>
                        </div>

                        {pickerVariantItem.hasSizes &&
                          pickerVariantItem.sizes &&
                          Object.entries(pickerVariantItem.sizes).map(([sizeKey, sd]) => (
                            <button
                              key={sizeKey}
                              type="button"
                              onClick={() => {
                                appendEditItem({
                                  name: pickerVariantItem.name || '',
                                  qty: '1',
                                  price: String(sd.price ?? pickerVariantItem.price ?? 0),
                                  purchase_price: Number(
                                    sd.purchase_price ?? pickerVariantItem.purchase_price ?? 0,
                                  ),
                                  unit: pickerVariantItem.unit || '',
                                  size_key: sizeKey,
                                  size_label: sd.label || sizeKey,
                                  item_id: pickerVariantItem.id,
                                  adhoc: false,
                                });
                                setPickerOpen(false);
                                setPickerVariantItem(null);
                              }}
                              className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted"
                            >
                              <span>{sd.label || sizeKey}</span>
                              <span className="tabular-nums font-medium">
                                {formatCurrency(
                                  Number(sd.price ?? pickerVariantItem.price ?? 0),
                                  currency,
                                  locale,
                                )}
                              </span>
                            </button>
                          ))}

                        {pickerVariantItem.has_colors &&
                          Array.isArray(pickerVariantItem.variants) &&
                          pickerVariantItem.variants.map((v, vIdx) => {
                            const label = v.size ? `${v.color || ''} / ${v.size}` : v.color || `Variant ${vIdx + 1}`;
                            return (
                              <button
                                key={`${label}-${vIdx}`}
                                type="button"
                                onClick={() => {
                                  appendEditItem({
                                    name: pickerVariantItem.name || '',
                                    qty: '1',
                                    price: String(v.price ?? pickerVariantItem.price ?? 0),
                                    purchase_price: Number(
                                      v.purchase_price ?? pickerVariantItem.purchase_price ?? 0,
                                    ),
                                    unit: pickerVariantItem.unit || '',
                                    size_key: label,
                                    size_label: label,
                                    item_id: pickerVariantItem.id,
                                    adhoc: false,
                                  });
                                  setPickerOpen(false);
                                  setPickerVariantItem(null);
                                }}
                                className="flex items-center justify-between rounded-md px-2.5 py-1.5 text-left text-xs hover:bg-muted"
                              >
                                <span>{label}</span>
                                <span className="tabular-nums font-medium">
                                  {formatCurrency(
                                    Number(v.price ?? pickerVariantItem.price ?? 0),
                                    currency,
                                    locale,
                                  )}
                                </span>
                              </button>
                            );
                          })}
                      </div>
                    ) : (
                      <>
                        <div className="relative">
                          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                          <Input
                            type="search"
                            aria-label="Search inventory"
                            placeholder="Search inventory..."
                            value={pickerQuery}
                            onChange={(e) => setPickerQuery(e.target.value)}
                            className="min-h-9 pl-8 text-xs"
                          />
                        </div>
                        <div className="flex max-h-44 flex-col divide-y divide-border overflow-y-auto">
                          {inventoryLoading ? (
                            <p className="p-2 text-xs text-muted-foreground">Loading...</p>
                          ) : filteredInventory.length === 0 ? (
                            <p className="p-2 text-xs text-muted-foreground">No items found.</p>
                          ) : (
                            filteredInventory.map((inv) => {
                              const hasSizes = Boolean(
                                inv.hasSizes && inv.sizes && Object.keys(inv.sizes).length > 0,
                              );
                              const hasColors = Boolean(
                                inv.has_colors && Array.isArray(inv.variants) && inv.variants.length > 0,
                              );
                              return (
                                <button
                                  key={inv.id}
                                  type="button"
                                  onClick={() => {
                                    if (hasSizes || hasColors) {
                                      setPickerVariantItem(inv);
                                    } else {
                                      appendEditItem({
                                        name: inv.name || '',
                                        qty: '1',
                                        price: String(inv.price ?? 0),
                                        purchase_price: Number(inv.purchase_price ?? 0),
                                        unit: inv.unit || '',
                                        size_label: '',
                                        size_key: '',
                                        item_id: inv.id,
                                        adhoc: false,
                                      });
                                      setPickerOpen(false);
                                    }
                                  }}
                                  className="flex items-center justify-between px-2.5 py-2 text-left text-xs hover:bg-muted"
                                >
                                  <span className="font-medium">{inv.name}</span>
                                  <span className="tabular-nums text-muted-foreground">
                                    {hasSizes || hasColors
                                      ? 'Multiple sizes'
                                      : formatCurrency(Number(inv.price || 0), currency, locale)}
                                  </span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      </>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="rpt-edit-disc" className="text-xs">
                    Discount ({currency})
                  </Label>
                  <Input
                    id="rpt-edit-disc"
                    type="number"
                    min={0}
                    step="0.01"
                    value={editDiscount}
                    onChange={(e) => setEditDiscount(e.target.value)}
                    className="min-h-9 w-28 text-right text-xs tabular-nums"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2 text-xs">
                  <span>
                    Subtotal <strong className="tabular-nums">{formatCurrency(editTotals.subtotal, currency, locale)}</strong>
                  </span>
                  {editTotals.discount > 0 && (
                    <span>
                      Discount{' '}
                      <strong className="tabular-nums text-destructive">
                        −{formatCurrency(editTotals.discount, currency, locale)}
                      </strong>
                    </span>
                  )}
                  <span>
                    Total <strong className="tabular-nums">{formatCurrency(editTotals.total, currency, locale)}</strong>
                  </span>
                </div>

                {editError && (
                  <Alert variant="destructive">
                    <AlertDescription>{editError}</AlertDescription>
                  </Alert>
                )}

                <div className="flex justify-end gap-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={saving}
                    onClick={() => {
                      setEditOpen(false);
                      setEditError('');
                    }}
                  >
                    Cancel
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    disabled={saving || !onSaveAmendedSale}
                    onClick={() => void handleSaveEdit()}
                  >
                    {saving ? 'Saving...' : 'Save changes'}
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}
