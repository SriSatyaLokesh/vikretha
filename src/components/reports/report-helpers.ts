import type { BatchAllocation, PurchaseBatchRecord } from '@/lib/costing';
import type { ExportableSaleItem, ExportableSaleRecord } from '@/lib/export-xlsx';
import type { KaathaSettlement, LineDiscountMode, PaymentStatus } from '@/lib/sale-math';
import { getLocalDateKey } from '@/lib/utils';

export type DatePresetKey = 'today' | 'yesterday' | 'week' | 'month' | 'last30';

export interface ExtendedSaleItem extends ExportableSaleItem {
  barcode?: string;
  unit?: string;
  size_label?: string | null;
  size_key?: string | null;
  purchase_price?: number;
  line_gross?: number;
  discount_mode?: LineDiscountMode | null;
  discount_value?: number;
  discount_amount?: number;
  discount_pct?: number;
  line_total?: number;
  line_cost?: number;
  line_profit?: number;
  adhoc?: boolean;
  batch_allocations?: BatchAllocation[];
}

export interface ExtendedSaleRecord extends ExportableSaleRecord {
  docId?: string;
  sale_id?: string;
  customer_id?: string | null;
  item_discount_total?: number;
  overall_discount?: number;
  payment_status?: PaymentStatus;
  amount_paid?: number;
  amount_due?: number;
  note?: string | null;
  settlements?: KaathaSettlement[];
  editedAt?: unknown;
  editedBy?: string | null;
  originalTotal?: number;
  amendedTotal?: number;
  items?: ExtendedSaleItem[];
}

export function getSaleDocId(s: ExtendedSaleRecord): string {
  return s.docId || s.saleId || s.sale_id || '';
}

export function getSaleDisplayId(s: ExtendedSaleRecord): string {
  return s.saleId || s.sale_id || s.docId || '';
}

export function toDateObj(ts: unknown): Date | null {
  if (!ts) return null;
  if (ts instanceof Date) return Number.isNaN(ts.getTime()) ? null : ts;
  if (typeof ts === 'object') {
    const obj = ts as { toDate?: () => Date; seconds?: number };
    if (typeof obj.toDate === 'function') {
      const d = obj.toDate();
      return Number.isNaN(d.getTime()) ? null : d;
    }
    if (typeof obj.seconds === 'number') {
      const d = new Date(obj.seconds * 1000);
      return Number.isNaN(d.getTime()) ? null : d;
    }
  }
  if (typeof ts === 'string' || typeof ts === 'number') {
    const d = new Date(ts);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  return null;
}

export function getTimestampSeconds(ts: unknown): number {
  const d = toDateObj(ts);
  return d ? Math.floor(d.getTime() / 1000) : 0;
}

export function formatShortDate(ts: unknown, locale: string): string {
  const d = toDateObj(ts);
  if (!d) return '—';
  return d.toLocaleDateString(locale, { dateStyle: 'short' });
}

export function formatShortTime(ts: unknown, locale: string): string {
  const d = toDateObj(ts);
  if (!d) return '';
  return d.toLocaleTimeString(locale, { timeStyle: 'short' });
}

export function formatMediumDateTime(ts: unknown, locale: string): string {
  const d = toDateObj(ts);
  if (!d) return '—';
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatShortDateTime(ts: unknown, locale: string): string {
  const d = toDateObj(ts);
  if (!d) return '—';
  return d.toLocaleString(locale, { dateStyle: 'short', timeStyle: 'short' });
}

export function getSaleCost(s: ExtendedSaleRecord): number {
  if (s?.cogs != null) return +(Number(s.cogs) || 0).toFixed(2);
  return +(
    (s?.items || []).reduce((sum, it) => {
      const qty = Number(it.qty ?? it.quantity ?? 0);
      const pp = Number(it.purchase_price || 0);
      return sum + qty * pp;
    }, 0)
  ).toFixed(2);
}

export function getSaleProfit(s: ExtendedSaleRecord): number {
  if (s?.gross_profit != null) return +(Number(s.gross_profit) || 0).toFixed(2);
  return +(Number(s?.total || 0) - getSaleCost(s)).toFixed(2);
}

export function getSaleItemCount(s: ExtendedSaleRecord): number {
  return (s?.items || []).reduce((sum, it) => sum + Number(it.quantity ?? it.qty ?? 0), 0);
}

export function getSaleBatchIds(s: ExtendedSaleRecord): Set<string> {
  const ids = new Set<string>();
  for (const it of s?.items || []) {
    for (const alloc of it.batch_allocations || []) {
      if (alloc.batch_doc_id) ids.add(String(alloc.batch_doc_id));
      if (alloc.batch_id) ids.add(String(alloc.batch_id));
    }
  }
  return ids;
}

export interface BatchMetrics {
  soldCost: number;
  soldPrice: number;
  earnedProfit: number;
  totalCost: number;
  projectedProfit: number;
  remainingCost: number;
}

export function getBatchMetrics(b: PurchaseBatchRecord): BatchMetrics {
  const items = Array.isArray(b?.items) ? b.items : [];
  const soldCost =
    b?.realized_cogs != null
      ? +(Number(b.realized_cogs) || 0).toFixed(2)
      : +items
          .reduce((s, it) => s + Number(it.qty_sold || 0) * Number(it.unit_cost || 0), 0)
          .toFixed(2);
  const soldPrice =
    b?.realized_revenue != null
      ? +(Number(b.realized_revenue) || 0).toFixed(2)
      : +items.reduce((s, it) => s + Number(it.realized_revenue || 0), 0).toFixed(2);
  const earnedProfit =
    b?.realized_profit != null
      ? +(Number(b.realized_profit) || 0).toFixed(2)
      : +(soldPrice - soldCost).toFixed(2);
  const totalCost = +(Number(b?.total_cost || 0)).toFixed(2);
  const projectedProfit = +(Number(b?.projected_profit || 0)).toFixed(2);
  const remainingCost = +items
    .reduce((s, it) => {
      const rem = Number(
        it.qty_remaining != null
          ? it.qty_remaining
          : Number(it.qty_bought || 0) - Number(it.qty_sold || 0),
      );
      return s + Math.max(0, rem) * Number(it.unit_cost || 0);
    }, 0)
    .toFixed(2);
  return { soldCost, soldPrice, earnedProfit, totalCost, projectedProfit, remainingCost };
}

export function computeDatePresetRange(preset: DatePresetKey): { from: string; to: string } {
  const now = new Date();
  if (preset === 'today') {
    const d = getLocalDateKey(now);
    return { from: d, to: d };
  }
  if (preset === 'yesterday') {
    const y = new Date(now);
    y.setDate(now.getDate() - 1);
    const d = getLocalDateKey(y);
    return { from: d, to: d };
  }
  if (preset === 'week') {
    const start = new Date(now);
    start.setDate(now.getDate() - now.getDay());
    return { from: getLocalDateKey(start), to: getLocalDateKey(now) };
  }
  if (preset === 'month') {
    return {
      from: getLocalDateKey(new Date(now.getFullYear(), now.getMonth(), 1)),
      to: getLocalDateKey(now),
    };
  }
  const start = new Date(now);
  start.setDate(now.getDate() - 30);
  return { from: getLocalDateKey(start), to: getLocalDateKey(now) };
}
