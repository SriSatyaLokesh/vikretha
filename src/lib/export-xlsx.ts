export interface ExportableSaleRecord {
  saleId: string;
  total: number;
  cogs?: number;
  gross_profit?: number;
  payment_mode?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  items?: Array<{ name: string; qty: number; price: number }>;
  timestamp?: { toDate?: () => Date; seconds?: number } | null;
}

export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  const str = String(value ?? '');
  if (!str) return '';
  return /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
}

export function buildSalesExportRows(
  sales: ExportableSaleRecord[],
  options: { includePii: boolean; includeProfit: boolean },
): Array<Record<string, string | number>> {
  return sales.map((s) => {
    const dateVal = s.timestamp?.toDate
      ? s.timestamp.toDate().toISOString().slice(0, 10)
      : s.timestamp?.seconds
        ? new Date(s.timestamp.seconds * 1000).toISOString().slice(0, 10)
        : '';

    const itemsSummary = (s.items || []).map((i) => `${i.name} x${i.qty}`).join(', ');
    const row: Record<string, string | number> = {
      'Bill ID': sanitizeSpreadsheetCell(s.saleId),
      Date: dateVal,
      Customer: sanitizeSpreadsheetCell(s.customer_name || 'Walk-in'),
      'Payment Mode': sanitizeSpreadsheetCell((s.payment_mode || 'cash').toUpperCase()),
      Items: sanitizeSpreadsheetCell(itemsSummary),
      Total: Number(s.total || 0),
    };

    if (options.includePii) {
      row['Customer Phone'] = sanitizeSpreadsheetCell(s.customer_phone || '');
    }
    if (options.includeProfit) {
      row.COGS = Number(s.cogs || 0);
      row['Gross Profit'] = Number(s.gross_profit || 0);
    }
    return row;
  });
}

export async function exportSalesToExcel(
  sales: ExportableSaleRecord[],
  options: { shopName: string; includePii: boolean; includeProfit: boolean },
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
  XLSX.writeFile(wb, `${safeName}-sales-${dateStr}.xlsx`);
}
