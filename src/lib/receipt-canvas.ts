export interface ReceiptSaleItem {
  name: string;
  qty: number;
  price: number;
  line_total?: number;
  size_label?: string | null;
  discount_amount?: number;
  discount_pct?: number;
}

export interface ReceiptSaleRecord {
  saleId: string;
  items: ReceiptSaleItem[];
  subtotal: number;
  item_discount_total?: number;
  overall_discount?: number;
  discount?: number;
  total: number;
  payment_mode?: string;
  payment_split?: { cash?: number; upi?: number; card?: number; kaatha?: number } | null;
  payment_status?: 'paid' | 'partial' | 'unpaid';
  amount_paid?: number;
  amount_due?: number;
  note?: string | null;
  customer_name?: string | null;
  customer_phone?: string | null;
  timestamp?: { toDate?: () => Date; seconds?: number } | Date | null;
}

export interface DrawReceiptOptions {
  shopName: string;
  currency: string;
  footer?: string;
  logoUrl?: string;
  logoImg?: HTMLImageElement | null;
  themeColor?: string;
  locale?: string;
}

const CODE39_MAP: Record<string, string> = {
  '0': '000110100',
  '1': '100100001',
  '2': '001100001',
  '3': '101100000',
  '4': '000110001',
  '5': '100110000',
  '6': '001110000',
  '7': '000100101',
  '8': '100100100',
  '9': '001100100',
  A: '100001001',
  B: '001001001',
  C: '101001000',
  D: '000011001',
  E: '100011000',
  F: '001011000',
  G: '000001101',
  H: '100001100',
  I: '001001100',
  J: '000011100',
  K: '100000011',
  L: '001000011',
  M: '101000010',
  N: '000010011',
  O: '100010010',
  P: '001010010',
  Q: '000000111',
  R: '100000110',
  S: '001000110',
  T: '000010110',
  U: '110000001',
  V: '011000001',
  W: '111000000',
  X: '010010001',
  Y: '110010000',
  Z: '011010000',
  '-': '000101001',
  '.': '100101000',
  ' ': '001101000',
  '*': '010010100',
};

export function normalizeIndianPhone(raw: string | null | undefined): string | null | false {
  if (!raw) return null;
  const stripped = String(raw).trim();
  if (!stripped) return null;
  const digits = stripped.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 12 && digits.startsWith('91')) return digits;
  return false;
}

/** Load an external logo image with CORS and a timeout (resolves null on failure/timeout). */
export function loadReceiptLogo(logoUrl: string, timeoutMs = 2000): Promise<HTMLImageElement | null> {
  const url = String(logoUrl || '').trim();
  if (!url || typeof Image === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result: HTMLImageElement | null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    img.crossOrigin = 'anonymous';
    img.onload = () => finish(img);
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function resolveReceiptDate(ts: ReceiptSaleRecord['timestamp']): Date {
  if (!ts) return new Date();
  if (ts instanceof Date) return ts;
  if (typeof ts.toDate === 'function') return ts.toDate();
  if (typeof ts.seconds === 'number') return new Date(ts.seconds * 1000);
  return new Date();
}

export function drawReceiptCanvas(
  canvas: HTMLCanvasElement,
  sale: ReceiptSaleRecord,
  options: DrawReceiptOptions,
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const DPR = 2;
  const WIDTH = 380;
  const PADX = 22;
  const FONT = '"Courier New", Courier, monospace';
  const shopName = (options.shopName || '').trim() || 'Vikretha Shop';
  const currency = options.currency ?? '';
  const footer = (options.footer || '').trim();
  const themeColor = (options.themeColor || '').trim() || '#1e40af';
  const locale = options.locale || 'en-IN';

  const PAPER = '#ffffff';
  const INK = '#000000';
  const MUTED = '#333333';
  const FAINT = '#888888';
  const SAVE = '#000000';
  const SEP_CLR = '#000000';

  const C_AMT = WIDTH - PADX;
  const C_RATE = C_AMT - 80;
  const C_QTY = C_RATE - 76;
  const NAME_W = C_QTY - PADX - 10;

  const LH = 20;
  const SEP_H = 14;
  const EDGE_H = 0;

  const items = sale.items || [];
  const discountVal = Number(sale.discount ?? 0);
  const itemDiscTotal = Number(sale.item_discount_total ?? 0);
  const extraDiscTotal = Number(sale.overall_discount ?? 0);
  const hasSplitDisc = itemDiscTotal > 0 && extraDiscTotal > 0;
  const hasDisc = discountVal > 0;
  const amountDueVal = Number(sale.amount_due ?? 0);
  const isCreditSale = amountDueVal > 0.009;
  const amountPaidVal =
    sale.amount_paid != null ? Number(sale.amount_paid) : Math.max(0, Number(sale.total || 0) - amountDueVal);
  const noteText = sale.note ? String(sale.note).trim() : '';
  const hasNote = Boolean(noteText);
  const hasCustName = Boolean(sale.customer_name && String(sale.customer_name).trim());
  const hasCustPhone = Boolean(sale.customer_phone && String(sale.customer_phone).trim());
  const hasCustomer = hasCustName || hasCustPhone;

  const ITEM_FONT = `12px ${FONT}`;
  const measureWidth = (text: string): number => {
    if (typeof ctx.measureText === 'function') {
      return ctx.measureText(text).width;
    }
    return text.length * 7.2;
  };

  const wrapText = (text: string, maxW: number): string[] => {
    ctx.font = ITEM_FONT;
    if (measureWidth(text) <= maxW) return [text];
    const words = text.split(' ');
    const lines: string[] = [];
    let cur = '';
    for (const w of words) {
      const test = cur ? `${cur} ${w}` : w;
      if (cur && measureWidth(test) > maxW) {
        lines.push(cur);
        cur = w;
      } else {
        cur = test;
      }
    }
    if (cur) lines.push(cur);
    return lines.length ? lines : [text];
  };

  const rows = items.map((item) => {
    const qty = Number(item.qty || 0);
    const price = Number(item.price || 0);
    const lineTotal = item.line_total != null ? Number(item.line_total) : qty * price;
    const nameText = String(item.name || '').toUpperCase();
    const nameLines = wrapText(nameText, NAME_W);
    const sizeText = item.size_label ? String(item.size_label).toUpperCase() : null;
    const itemDisc = Number(item.discount_amount || 0);
    const discText =
      itemDisc > 0
        ? `DISC: -${currency}${itemDisc.toFixed(2)}${item.discount_pct ? ` (${item.discount_pct}%)` : ''}`
        : null;
    const rowH = nameLines.length * LH + (sizeText ? 12 : 0) + (discText ? 12 : 0);
    return { ...item, qty, price, lineTotal, lines: nameLines, sizeText, discText, rowH };
  });
  const itemsH = rows.reduce((s, r) => s + r.rowH, 0);

  let bodyH = 22;
  bodyH += 72; // logo image or branded wordmark
  bodyH += 28; // shop name
  bodyH += 14; // gap + deco line 1
  bodyH += LH + 10; // SALES RECEIPT + gap
  bodyH += LH; // BILL #
  bodyH += LH; // DATE
  bodyH += SEP_H;
  bodyH += LH; // column headers
  bodyH += SEP_H;
  bodyH += itemsH;
  bodyH += SEP_H;
  bodyH += LH; // SUBTOTAL
  if (hasSplitDisc) {
    bodyH += LH * 3; // ITEM DISC + EXTRA DISC + TOTAL DISC
  } else if (hasDisc) {
    bodyH += LH; // DISCOUNT
  }
  bodyH += SEP_H + 8; // thick sep
  bodyH += 36; // TOTAL
  if (isCreditSale) {
    bodyH += LH * 2; // PAID NOW + KAATHA DUE
  }
  bodyH += SEP_H + 8; // thick sep
  if (hasCustomer) {
    if (hasCustName) bodyH += LH;
    if (hasCustPhone) bodyH += LH;
    bodyH += SEP_H;
  }
  if (hasNote) {
    bodyH += LH + SEP_H;
  }
  bodyH += LH; // footer
  bodyH += LH; // shop name sub-footer
  bodyH += 12; // gap
  bodyH += 26; // Code 39 barcode bars
  bodyH += 16; // sale ID text below barcode
  bodyH += 20; // bottom padding

  const CANVAS_H = EDGE_H + bodyH + EDGE_H;
  canvas.width = WIDTH * DPR;
  canvas.height = CANVAS_H * DPR;
  ctx.scale(DPR, DPR);

  // Paper background
  ctx.fillStyle = PAPER;
  ctx.fillRect(0, 0, WIDTH, CANVAS_H);

  // Subtle 3px thermal paper grain
  for (let gy = EDGE_H; gy < CANVAS_H - EDGE_H; gy += 3) {
    ctx.strokeStyle = 'rgba(0,0,0,0.010)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(WIDTH, gy);
    ctx.stroke();
  }

  let y = EDGE_H + 22;

  const dSep = () => {
    ctx.save?.();
    ctx.strokeStyle = SEP_CLR;
    ctx.lineWidth = 0.8;
    ctx.setLineDash?.([2, 3]);
    ctx.beginPath();
    ctx.moveTo(PADX, y);
    ctx.lineTo(WIDTH - PADX, y);
    ctx.stroke();
    ctx.restore?.();
    y += SEP_H;
  };

  const thickSep = () => {
    ctx.save?.();
    ctx.setLineDash?.([]);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(PADX, y);
    ctx.lineTo(WIDTH - PADX, y);
    ctx.stroke();
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(PADX, y + 4);
    ctx.lineTo(WIDTH - PADX, y + 4);
    ctx.stroke();
    ctx.restore?.();
    y += SEP_H + 8;
  };

  // Logo image (if preloaded & valid) or bold script-style wordmark
  const logoImg = options.logoImg;
  if (logoImg && logoImg.naturalWidth > 0 && logoImg.naturalHeight > 0) {
    const MAX_W = 240;
    const MAX_H = 52;
    const ratio = Math.min(MAX_W / logoImg.naturalWidth, MAX_H / logoImg.naturalHeight);
    const dw = logoImg.naturalWidth * ratio;
    const dh = logoImg.naturalHeight * ratio;
    ctx.drawImage(logoImg, (WIDTH - dw) / 2, y + (MAX_H - dh) / 2, dw, dh);
  } else {
    ctx.save?.();
    ctx.font = `700 30px 'Kaushan Script', cursive`;
    ctx.fillStyle = themeColor;
    ctx.textAlign = 'center';
    ctx.fillText(shopName, WIDTH / 2, y + 44);
    ctx.restore?.();
  }
  y += 72;

  // Shop name header
  ctx.font = `bold 20px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  ctx.fillText(shopName.toUpperCase(), WIDTH / 2, y);
  y += 28;

  // Dotted decoration + SALES RECEIPT label
  ctx.font = `9px ${FONT}`;
  ctx.fillStyle = FAINT;
  ctx.textAlign = 'center';
  ctx.fillText('. . . . . . . . . . . . . . . . . . . . . . . . .', WIDTH / 2, y);
  y += 14;
  ctx.font = `bold 10px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText('* * * *  SALES RECEIPT  * * * *', WIDTH / 2, y);
  y += LH + 10;

  // Bill # and Date
  const saleIdStr = String(sale.saleId ?? '').padStart(8, '0').toUpperCase();
  const dateStr = resolveReceiptDate(sale.timestamp).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });

  ctx.font = `11px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText('BILL #', PADX, y);
  ctx.font = `bold 11px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  ctx.fillText(saleIdStr, WIDTH - PADX, y);
  y += LH;

  ctx.font = `11px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText('DATE', PADX, y);
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  ctx.fillText(dateStr, WIDTH - PADX, y);
  y += LH;

  dSep();

  // Column headers
  ctx.font = `bold 9.5px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText('ITEM', PADX, y);
  ctx.textAlign = 'right';
  ctx.fillText('QTY', C_QTY, y);
  ctx.fillText('RATE', C_RATE, y);
  ctx.fillText('AMT', C_AMT, y);
  y += LH;

  dSep();

  // Item rows
  rows.forEach((item, idx) => {
    if (idx % 2 === 1) {
      ctx.fillStyle = 'rgba(0,0,0,0.024)';
      ctx.fillRect(PADX - 4, y - LH + 6, WIDTH - (PADX - 4) * 2, item.rowH);
    }
    ctx.font = ITEM_FONT;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    item.lines.forEach((line, li) => {
      ctx.fillText(line, PADX, y + li * LH);
    });

    const numY = y + (item.lines.length - 1) * LH;
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'right';
    ctx.fillText(`x${item.qty}`, C_QTY, numY);
    ctx.fillText(`${currency}${item.price.toFixed(2)}`, C_RATE, numY);
    ctx.fillStyle = INK;
    ctx.fillText(`${currency}${item.lineTotal.toFixed(2)}`, C_AMT, numY);

    let extraY = numY;
    if (item.sizeText) {
      extraY += 12;
      ctx.font = `10px ${FONT}`;
      ctx.fillStyle = MUTED;
      ctx.textAlign = 'left';
      ctx.fillText(item.sizeText, PADX, extraY);
    }
    if (item.discText) {
      extraY += 12;
      ctx.font = `10px ${FONT}`;
      ctx.fillStyle = SAVE;
      ctx.textAlign = 'left';
      ctx.fillText(item.discText, PADX, extraY);
    }
    y += item.rowH;
  });

  dSep();

  // Subtotal & optional discount
  const subtotalVal = Number(sale.subtotal ?? sale.total ?? 0);
  ctx.font = `11px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'left';
  ctx.fillText('SUBTOTAL', C_RATE - 82, y);
  ctx.fillStyle = INK;
  ctx.textAlign = 'right';
  ctx.fillText(`${currency}${subtotalVal.toFixed(2)}`, C_AMT, y);
  y += LH;

  if (hasSplitDisc) {
    ctx.fillStyle = SAVE;
    ctx.textAlign = 'left';
    ctx.fillText('ITEM DISC', C_RATE - 82, y);
    ctx.textAlign = 'right';
    ctx.fillText(`- ${currency}${itemDiscTotal.toFixed(2)}`, C_AMT, y);
    y += LH;

    ctx.textAlign = 'left';
    ctx.fillText('EXTRA DISC', C_RATE - 82, y);
    ctx.textAlign = 'right';
    ctx.fillText(`- ${currency}${extraDiscTotal.toFixed(2)}`, C_AMT, y);
    y += LH;

    ctx.font = `bold 11px ${FONT}`;
    ctx.textAlign = 'left';
    ctx.fillText('TOTAL DISC', C_RATE - 82, y);
    ctx.textAlign = 'right';
    ctx.fillText(`- ${currency}${discountVal.toFixed(2)}`, C_AMT, y);
    ctx.font = `11px ${FONT}`;
    y += LH;
  } else if (hasDisc) {
    ctx.fillStyle = SAVE;
    ctx.textAlign = 'left';
    ctx.fillText('DISCOUNT', C_RATE - 82, y);
    ctx.textAlign = 'right';
    ctx.fillText(`- ${currency}${discountVal.toFixed(2)}`, C_AMT, y);
    y += LH;
  }

  thickSep();

  // Grand total
  ctx.font = `bold 18px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'left';
  ctx.fillText('TOTAL', PADX, y + 14);
  ctx.textAlign = 'right';
  ctx.fillText(`${currency}${Number(sale.total || 0).toFixed(2)}`, C_AMT, y + 14);
  y += 36;

  if (isCreditSale) {
    ctx.font = `11px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'left';
    ctx.fillText('PAID NOW', PADX, y);
    ctx.textAlign = 'right';
    ctx.fillText(`${currency}${amountPaidVal.toFixed(2)}`, C_AMT, y);
    y += LH;

    ctx.font = `bold 11px ${FONT}`;
    ctx.fillStyle = INK;
    ctx.textAlign = 'left';
    ctx.fillText('KAATHA DUE', PADX, y);
    ctx.textAlign = 'right';
    ctx.fillText(`${currency}${amountDueVal.toFixed(2)}`, C_AMT, y);
    y += LH;
  }

  thickSep();

  // Customer info
  if (hasCustomer) {
    ctx.font = `10.5px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'center';
    if (hasCustName) {
      ctx.fillText(`CUSTOMER : ${String(sale.customer_name).trim().toUpperCase()}`, WIDTH / 2, y);
      y += LH;
    }
    if (hasCustPhone) {
      const lbl = hasCustName ? 'PHONE    :' : 'CUSTOMER :';
      ctx.fillText(`${lbl} ${String(sale.customer_phone).trim()}`, WIDTH / 2, y);
      y += LH;
    }
    dSep();
  }

  if (hasNote) {
    ctx.font = `10px ${FONT}`;
    ctx.fillStyle = MUTED;
    ctx.textAlign = 'center';
    ctx.fillText(`NOTE : ${noteText.slice(0, 42).toUpperCase()}`, WIDTH / 2, y);
    y += LH;
    dSep();
  }

  // Footer
  ctx.font = `bold 10.5px ${FONT}`;
  ctx.fillStyle = INK;
  ctx.textAlign = 'center';
  const footerText = footer ? footer.toUpperCase() : '* THANK YOU FOR SHOPPING! *';
  ctx.fillText(footerText, WIDTH / 2, y);
  y += LH;
  ctx.font = `10px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.fillText(shopName.toUpperCase(), WIDTH / 2, y);
  y += LH + 12;

  // Code 39 Barcode
  const C39_N = 1;
  const C39_W = 3;
  const C39_GAP = 1;
  const c39chars = `*${saleIdStr}*`.split('');
  let c39total = 0;
  c39chars.forEach((ch, ci) => {
    const p = CODE39_MAP[ch] ?? CODE39_MAP['0'];
    for (const b of p) c39total += b === '1' ? C39_W : C39_N;
    if (ci < c39chars.length - 1) c39total += C39_GAP;
  });

  const barH = 24;
  const barX0 = PADX + 4;
  const barW = WIDTH - (PADX + 4) * 2;
  const c39u = barW / c39total;
  let bx = barX0;
  ctx.fillStyle = INK;
  c39chars.forEach((ch, ci) => {
    const p = CODE39_MAP[ch] ?? CODE39_MAP['0'];
    p.split('').forEach((bit, i) => {
      const ew = (bit === '1' ? C39_W : C39_N) * c39u;
      if (i % 2 === 0) ctx.fillRect(bx, y, Math.max(0.5, ew - 0.3), barH);
      bx += ew;
    });
    if (ci < c39chars.length - 1) bx += C39_GAP * c39u;
  });
  y += barH + 6;

  ctx.font = `9px ${FONT}`;
  ctx.fillStyle = MUTED;
  ctx.textAlign = 'center';
  ctx.fillText(`* ${saleIdStr} *`, WIDTH / 2, y);
}

/** Async wrapper that loads optional logoUrl (with 2s CORS timeout) before drawing. */
export async function renderReceiptToCanvas(
  canvas: HTMLCanvasElement,
  sale: ReceiptSaleRecord,
  options: DrawReceiptOptions,
): Promise<void> {
  const logoImg =
    options.logoImg !== undefined
      ? options.logoImg
      : options.logoUrl
        ? await loadReceiptLogo(options.logoUrl, 2000)
        : null;
  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // Ignore font readiness errors in non-browser environments
    }
  }
  drawReceiptCanvas(canvas, sale, { ...options, logoImg });
}
