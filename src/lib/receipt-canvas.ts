export interface ReceiptSaleItem {
  name: string;
  qty: number;
  price: number;
  line_total?: number;
}

export interface ReceiptSaleRecord {
  saleId: string;
  items: ReceiptSaleItem[];
  subtotal: number;
  discount?: number;
  total: number;
  payment_mode?: string;
  customer_name?: string | null;
  customer_phone?: string | null;
  timestamp?: { toDate?: () => Date; seconds?: number } | Date | null;
}

export function normalizeIndianPhone(raw: string | null | undefined): string | null | false {
  if (!raw) return null;
  const stripped = String(raw).trim();
  if (!stripped) return null;
  const digits = stripped.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return false;
}

export function drawReceiptCanvas(
  canvas: HTMLCanvasElement,
  sale: ReceiptSaleRecord,
  options: { shopName: string; currency: string; footer?: string },
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const WIDTH = 380;
  const PADX = 20;
  const LH = 20;
  const items = sale.items || [];
  const height = 220 + items.length * LH;

  canvas.width = WIDTH * 2;
  canvas.height = height * 2;
  ctx.scale(2, 2);

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, WIDTH, height);
  ctx.fillStyle = '#000000';
  ctx.font = 'bold 16px "Courier New", Courier, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(options.shopName, WIDTH / 2, 34);

  ctx.font = '12px "Courier New", Courier, monospace';
  ctx.fillText(`Bill #${sale.saleId}`, WIDTH / 2, 56);

  ctx.textAlign = 'left';
  let y = 84;
  ctx.beginPath();
  ctx.moveTo(PADX, y - 10);
  ctx.lineTo(WIDTH - PADX, y - 10);
  ctx.stroke();

  for (const item of items) {
    const lineAmt = item.line_total ?? item.qty * item.price;
    ctx.fillText(`${item.name.slice(0, 20)} x${item.qty}`, PADX, y);
    ctx.textAlign = 'right';
    ctx.fillText(`${options.currency} ${lineAmt.toFixed(2)}`, WIDTH - PADX, y);
    ctx.textAlign = 'left';
    y += LH;
  }

  y += 8;
  ctx.beginPath();
  ctx.moveTo(PADX, y - 10);
  ctx.lineTo(WIDTH - PADX, y - 10);
  ctx.stroke();

  ctx.font = 'bold 14px "Courier New", Courier, monospace';
  ctx.fillText('TOTAL', PADX, y + 6);
  ctx.textAlign = 'right';
  ctx.fillText(`${options.currency} ${Number(sale.total || 0).toFixed(2)}`, WIDTH - PADX, y + 6);

  ctx.textAlign = 'center';
  ctx.font = '11px "Courier New", Courier, monospace';
  ctx.fillText(options.footer || '* THANK YOU FOR SHOPPING! *', WIDTH / 2, height - 24);
}
