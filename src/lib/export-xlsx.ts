import { getInventoryThreshold, type InventoryItemRecord } from './costing';

export interface ExportableSaleItem {
  name?: string;
  item_id?: string | null;
  qty?: number;
  quantity?: number;
  price?: number;
}

export interface SalePaymentBreakdown {
  cash: number;
  upi: number;
  card: number;
  kaatha: number;
}

export interface ExportableSaleRecord {
  saleId: string;
  total: number;
  subtotal?: number;
  item_discount_total?: number;
  overall_discount?: number;
  discount?: number;
  cogs?: number;
  gross_profit?: number;
  profit_margin_pct?: number;
  payment_mode?: string;
  payment_split?: { cash?: number; upi?: number; card?: number; kaatha?: number } | null;
  payment_status?: 'paid' | 'partial' | 'unpaid';
  amount_paid?: number;
  amount_due?: number;
  note?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  items?: ExportableSaleItem[];
  timestamp?: { toDate?: () => Date; seconds?: number } | Date | null;
}

export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (!str) return '';
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

/**
 * Reconcile cash / upi / card amounts for a sale, scaling or adjusting
 * split-payment rounding pennies so components sum cleanly to `sale.total`.
 */
export function getSalePaymentBreakdown(sale: {
  total?: number;
  payment_mode?: string;
  payment_split?: { cash?: number; upi?: number; card?: number; kaatha?: number } | null;
  amount_paid?: number;
  amount_due?: number;
}): SalePaymentBreakdown {
  const total = +Number(sale.total || 0).toFixed(2);
  if (total <= 0) return { cash: 0, upi: 0, card: 0, kaatha: 0 };

  const mode = String(sale.payment_mode || 'cash')
    .trim()
    .toLowerCase();

  if (mode === 'upi') return { cash: 0, upi: total, card: 0, kaatha: 0 };
  if (mode === 'card') return { cash: 0, upi: 0, card: total, kaatha: 0 };
  if (mode === 'cash') return { cash: total, upi: 0, card: 0, kaatha: 0 };

  if (mode === 'kaatha') {
    const split = sale.payment_split || {};
    const cash = Math.max(0, +Number(split.cash || 0).toFixed(2));
    const upi = Math.max(0, +Number(split.upi || 0).toFixed(2));
    const card = Math.max(0, +Number(split.card || 0).toFixed(2));
    const paidSum = +(cash + upi + card).toFixed(2);
    const due =
      sale.amount_due != null
        ? Math.max(0, +Number(sale.amount_due).toFixed(2))
        : Math.max(0, +(total - paidSum).toFixed(2));
    return { cash, upi, card, kaatha: due };
  }

  if (mode === 'split' && sale.payment_split) {
    const rawCash = Math.max(0, +Number(sale.payment_split.cash || 0).toFixed(2));
    const rawUpi = Math.max(0, +Number(sale.payment_split.upi || 0).toFixed(2));
    const rawCard = Math.max(0, +Number(sale.payment_split.card || 0).toFixed(2));
    const rawSum = +(rawCash + rawUpi + rawCard).toFixed(2);

    if (rawSum > 0) {
      if (Math.abs(rawSum - total) <= 0.01) {
        const diff = +(total - rawSum).toFixed(2);
        if (rawCash >= rawUpi && rawCash >= rawCard) {
          return { cash: +(rawCash + diff).toFixed(2), upi: rawUpi, card: rawCard, kaatha: 0 };
        }
        if (rawUpi >= rawCard) {
          return { cash: rawCash, upi: +(rawUpi + diff).toFixed(2), card: rawCard, kaatha: 0 };
        }
        return { cash: rawCash, upi: rawUpi, card: +(rawCard + diff).toFixed(2), kaatha: 0 };
      }
      const scale = total / rawSum;
      const c = +(rawCash * scale).toFixed(2);
      const u = +(rawUpi * scale).toFixed(2);
      const k = +(total - c - u).toFixed(2);
      return { cash: c, upi: u, card: k, kaatha: 0 };
    }
  }

  return { cash: total, upi: 0, card: 0, kaatha: 0 };
}

function formatSaleDate(ts: ExportableSaleRecord['timestamp']): string {
  if (!ts) return '';
  if (ts instanceof Date) return ts.toISOString().slice(0, 10);
  if (typeof ts.toDate === 'function') return ts.toDate().toISOString().slice(0, 10);
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000).toISOString().slice(0, 10);
  return '';
}

export function buildSalesExportRows(
  sales: ExportableSaleRecord[],
  options: { includePii: boolean; includeProfit: boolean },
): Array<Record<string, string | number>> {
  return sales.map((s) => {
    const dateVal = formatSaleDate(s.timestamp);
    const items = s.items || [];
    const itemsSummary = items
      .map((i) => `${i.name || i.item_id || ''} x${i.qty ?? i.quantity ?? 1}`)
      .join(', ');
    const totalQty = items.reduce((sum, i) => sum + Number(i.qty ?? i.quantity ?? 0), 0);
    const totalVal = Number(s.total || 0);
    const subtotalVal = Number(s.subtotal ?? totalVal);
    const discountVal = Number(s.discount || 0);
    const payment = getSalePaymentBreakdown(s);

    const row: Record<string, string | number> = {
      'Bill ID': sanitizeSpreadsheetCell(s.saleId),
      Date: sanitizeSpreadsheetCell(dateVal),
      Customer: sanitizeSpreadsheetCell(s.customer_name || 'Walk-in'),
      'Payment Mode': sanitizeSpreadsheetCell((s.payment_mode || 'cash').toUpperCase()),
      'Payment Status': sanitizeSpreadsheetCell((s.payment_status || (payment.kaatha > 0 ? 'partial' : 'paid')).toUpperCase()),
      Items: sanitizeSpreadsheetCell(itemsSummary),
      Qty: totalQty,
      Subtotal: subtotalVal,
      'Item Discounts': Number(s.item_discount_total || 0),
      'Extra Discount': Number(s.overall_discount || 0),
      Discount: discountVal,
      Total: totalVal,
      Cash: payment.cash,
      UPI: payment.upi,
      Card: payment.card,
      'Kaatha Due': payment.kaatha,
      Note: sanitizeSpreadsheetCell(s.note || ''),
    };

    if (options.includePii) {
      row['Customer Phone'] = sanitizeSpreadsheetCell(s.customer_phone || '');
    }
    if (options.includeProfit) {
      const cogsVal = Number(s.cogs || 0);
      const profitVal = Number(s.gross_profit || 0);
      const marginStr =
        s.profit_margin_pct != null
          ? `${s.profit_margin_pct}%`
          : totalVal > 0
            ? `${Math.round((profitVal / totalVal) * 1000) / 10}%`
            : '0%';
      row.COGS = cogsVal;
      row['Gross Profit'] = profitVal;
      row['Margin %'] = sanitizeSpreadsheetCell(marginStr);
    }
    return row;
  });
}

export function buildInventoryExportRows(
  items: InventoryItemRecord[],
  options: { includeCost: boolean },
): Array<Record<string, string | number>> {
  const dataRows: Array<Record<string, string | number>> = [];

  for (const item of items || []) {
    const threshold = getInventoryThreshold(item);

    const pushRow = (
      barcode: string,
      color: string,
      size: string,
      priceVal: number,
      costVal: number,
      stockVal: number,
    ) => {
      const status = threshold > 0 && stockVal < threshold ? 'Low Stock' : 'OK';
      const row: Record<string, string | number> = {
        ID: sanitizeSpreadsheetCell(item.id),
        Name: sanitizeSpreadsheetCell(item.name || ''),
        Barcode: sanitizeSpreadsheetCell(barcode || ''),
        Type: sanitizeSpreadsheetCell(item.type || ''),
        Brand: sanitizeSpreadsheetCell(item.brand || ''),
        Color: sanitizeSpreadsheetCell(color || ''),
        Size: sanitizeSpreadsheetCell(size || ''),
        Unit: sanitizeSpreadsheetCell(item.unit || ''),
        Price: Number(priceVal || 0),
      };
      if (options.includeCost) {
        row['Purchase Cost'] = Number(costVal || 0);
      }
      row.Stock = Number(stockVal || 0);
      row.Threshold = threshold;
      row.Status = sanitizeSpreadsheetCell(status);
      dataRows.push(row);
    };

    if (item.has_colors && Array.isArray(item.variants) && item.variants.length > 0) {
      for (const v of item.variants) {
        const variantStock = Number(v.qty ?? v.stock ?? 0);
        pushRow(
          v.barcode || item.barcode || '',
          v.color || '',
          v.size || '',
          Number(v.price ?? item.price ?? 0),
          Number(v.purchase_price ?? item.purchase_price ?? 0),
          variantStock,
        );
      }
    } else if (item.hasSizes && item.sizes && typeof item.sizes === 'object' && Object.keys(item.sizes).length > 0) {
      for (const [sizeKey, sv] of Object.entries(item.sizes)) {
        const sizeStock = Number(sv?.stock ?? 0);
        pushRow(
          sv?.barcode || item.barcode || '',
          sv?.color || item.color || '',
          sv?.label || sizeKey || '',
          Number(sv?.price ?? item.price ?? 0),
          Number(sv?.purchase_price ?? item.purchase_price ?? 0),
          sizeStock,
        );
      }
    } else {
      pushRow(
        item.barcode || '',
        item.color || '',
        '',
        Number(item.price ?? 0),
        Number(item.purchase_price ?? 0),
        Number(item.stock ?? 0),
      );
    }
  }

  dataRows.sort((a, b) => String(a.Name).localeCompare(String(b.Name)));
  return dataRows;
}

export async function exportSalesToExcel(
  sales: ExportableSaleRecord[],
  options: { shopName: string; includePii: boolean; includeProfit: boolean; filenameOverride?: string },
): Promise<void> {
  const XLSX = await import('xlsx');
  const rows = buildSalesExportRows(sales, {
    includePii: options.includePii,
    includeProfit: options.includeProfit,
  });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Sales');
  const safeName = options.shopName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'vikretha';
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = options.filenameOverride || `${safeName}-sales-${dateStr}.xlsx`;
  XLSX.writeFile(wb, filename);
}

export async function exportInventoryToExcel(
  items: InventoryItemRecord[],
  options: { shopName: string; includeCost: boolean; filenameOverride?: string },
): Promise<void> {
  const XLSX = await import('xlsx');
  const rows = buildInventoryExportRows(items, { includeCost: options.includeCost });
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
  const safeName = options.shopName.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'vikretha';
  const dateStr = new Date().toISOString().slice(0, 10);
  const filename = options.filenameOverride || `${safeName}-inventory-${dateStr}.xlsx`;
  XLSX.writeFile(wb, filename);
}
