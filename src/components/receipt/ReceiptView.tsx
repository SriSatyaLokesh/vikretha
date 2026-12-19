import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, Download, MessageCircle, Plus, Printer } from 'lucide-react';
import {
  normalizeIndianPhone,
  renderReceiptToCanvas,
  type ReceiptSaleRecord,
} from '@/lib/receipt-canvas';
import { formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { Separator } from '@/components/ui/separator';

export interface ReceiptViewProps {
  sale: ReceiptSaleRecord;
  shopName: string;
  currency: string;
  locale: string;
  footer?: string;
  logoUrl?: string;
  themeColor?: string;
  whatsappNumber?: string;
  homeLabel?: string;
  onBackHome?: () => void;
  onNewSale: () => void;
}

function formatReceiptDate(
  ts: ReceiptSaleRecord['timestamp'],
  locale: string,
): string | null {
  if (!ts) return null;
  let d: Date | null = null;
  if (ts instanceof Date) d = ts;
  else if (typeof ts.toDate === 'function') d = ts.toDate();
  else if (typeof ts.seconds === 'number') d = new Date(ts.seconds * 1000);
  if (!d || Number.isNaN(d.getTime())) return null;
  return d.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
}

export function ReceiptView({
  sale,
  shopName,
  currency,
  locale,
  footer,
  logoUrl,
  themeColor,
  whatsappNumber,
  homeLabel = 'Home',
  onBackHome,
  onNewSale,
}: ReceiptViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    const canvas = canvasRef.current;
    if (!canvas) return;

    void renderReceiptToCanvas(canvas, sale, {
      shopName,
      currency,
      footer,
      logoUrl,
      themeColor,
      locale,
    }).then(() => {
      if (!active || !canvasRef.current) return;
      try {
        const ctx = canvasRef.current.getContext('2d');
        if (!ctx) return;
        const url = canvasRef.current.toDataURL('image/png');
        if (url && url.startsWith('data:image/')) {
          setPreviewUrl(url);
        }
      } catch {
        // Canvas preview unavailable in non-2D environments
      }
    });

    return () => {
      active = false;
    };
  }, [sale, shopName, currency, footer, logoUrl, themeColor, locale]);

  function handleDownloadPng() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (typeof canvas.toBlob === 'function') {
      canvas.toBlob((blob) => {
        if (blob && typeof URL.createObjectURL === 'function') {
          const url = URL.createObjectURL(blob);
          const link = document.createElement('a');
          link.download = `receipt-${sale.saleId}.png`;
          link.href = url;
          link.click();
          URL.revokeObjectURL?.(url);
          return;
        }
        const link = document.createElement('a');
        link.download = `receipt-${sale.saleId}.png`;
        link.href = canvas.toDataURL('image/png');
        link.click();
      }, 'image/png');
      return;
    }
    const link = document.createElement('a');
    link.download = `receipt-${sale.saleId}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  async function handleWhatsApp() {
    const displayShopName = (shopName || '').trim() || 'Shop';
    const amountDue = Number(sale.amount_due ?? 0);
    const amountPaid =
      sale.amount_paid != null ? Number(sale.amount_paid) : Math.max(0, Number(sale.total || 0) - amountDue);
    const lines = [
      `*${displayShopName}* — Bill #${sale.saleId}`,
      ...sale.items.map(
        (i) =>
          `• ${i.name}${i.size_label ? ` (${i.size_label})` : ''} × ${i.qty} = ${formatCurrency(
            i.line_total ?? i.qty * i.price,
            currency,
            locale,
          )}${(i.discount_amount ?? 0) > 0 ? ` (disc ${formatCurrency(i.discount_amount || 0, currency, locale)})` : ''}`,
      ),
      `Total: *${formatCurrency(sale.total, currency, locale)}*`,
    ];
    if (amountDue > 0.009) {
      lines.push(`Paid: ${formatCurrency(amountPaid, currency, locale)} | Kaatha Due: *${formatCurrency(amountDue, currency, locale)}*`);
    }
    if (sale.note) {
      lines.push(`Note: ${sale.note}`);
    }
    lines.push(footer || 'Thank you for shopping!');
    const message = lines.join('\n');

    if (sale.customer_phone) {
      const phone =
        normalizeIndianPhone(sale.customer_phone) || String(sale.customer_phone).replace(/\D/g, '');
      window.open(`https://wa.me/${phone}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
      return;
    }

    const canvas = canvasRef.current;
    if (
      canvas &&
      typeof navigator !== 'undefined' &&
      typeof navigator.canShare === 'function' &&
      typeof navigator.share === 'function'
    ) {
      try {
        const blob = await new Promise<Blob | null>((resolve) => {
          if (typeof canvas.toBlob === 'function') {
            canvas.toBlob((b) => resolve(b), 'image/png');
          } else {
            resolve(null);
          }
        });
        if (blob) {
          const imgFile = new File([blob], `receipt-${sale.saleId}.png`, { type: 'image/png' });
          if (navigator.canShare({ files: [imgFile] })) {
            await navigator.share({
              files: [imgFile],
              title: `Receipt — ${displayShopName}`,
              text: message,
            });
            return;
          }
        }
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
      }
    }

    const fallbackPhone = String(whatsappNumber || '').replace(/\D/g, '');
    const base = fallbackPhone ? `https://wa.me/${fallbackPhone}` : 'https://wa.me/';
    window.open(`${base}?text=${encodeURIComponent(message)}`, '_blank', 'noopener,noreferrer');
  }

  const formattedDate = formatReceiptDate(sale.timestamp, locale);
  const amountDue = Number(sale.amount_due ?? 0);
  const isCreditSale = amountDue > 0.009;
  const amountPaid =
    sale.amount_paid != null ? Number(sale.amount_paid) : Math.max(0, Number(sale.total || 0) - amountDue);
  const itemDiscTotal = Number(sale.item_discount_total ?? 0);
  const extraDiscTotal = Number(sale.overall_discount ?? 0);
  const splitParts: string[] = [];
  if ((sale.payment_mode === 'split' || sale.payment_mode === 'kaatha') && sale.payment_split) {
    if ((sale.payment_split.cash ?? 0) > 0) {
      splitParts.push(`Cash ${formatCurrency(Number(sale.payment_split.cash), currency, locale)}`);
    }
    if ((sale.payment_split.upi ?? 0) > 0) {
      splitParts.push(`UPI ${formatCurrency(Number(sale.payment_split.upi), currency, locale)}`);
    }
    if ((sale.payment_split.card ?? 0) > 0) {
      splitParts.push(`Card ${formatCurrency(Number(sale.payment_split.card), currency, locale)}`);
    }
    if ((sale.payment_split.kaatha ?? 0) > 0) {
      splitParts.push(`Kaatha Due ${formatCurrency(Number(sale.payment_split.kaatha), currency, locale)}`);
    }
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          {onBackHome && (
            <Button type="button" variant="ghost" size="sm" onClick={onBackHome}>
              <ArrowLeft className="size-4" />
              Back to {homeLabel}
            </Button>
          )}
          <h1 className="text-2xl font-bold tracking-tight">Receipt</h1>
        </div>
        <Button type="button" onClick={onNewSale}>
          <Plus className="size-4" />
          New Sale
        </Button>
      </div>

      {previewUrl && (
        <div className="flex justify-center">
          <img
            id="receipt-img"
            src={previewUrl}
            alt={`Thermal receipt for bill ${sale.saleId}`}
            className="w-full max-w-[380px] rounded-xl border border-border bg-white shadow-xs"
          />
        </div>
      )}

      <Card>
        <CardHeader className="items-center text-center">
          <CardTitle className="text-xl">{shopName}</CardTitle>
          <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-muted-foreground">
            <span>Bill #{sale.saleId}</span>
            {formattedDate && <span>• {formattedDate}</span>}
            {sale.payment_mode && <Badge variant="info">{sale.payment_mode.toUpperCase()}</Badge>}
          </div>
          {splitParts.length > 0 && (
            <p className="tabular-nums text-xs text-muted-foreground">{splitParts.join(' · ')}</p>
          )}
          {(sale.customer_name || sale.customer_phone) && (
            <p className="text-xs text-muted-foreground">
              {sale.customer_name || 'Customer'} {sale.customer_phone ? `• ${sale.customer_phone}` : ''}
            </p>
          )}
        </CardHeader>

        <CardContent className="flex flex-col gap-3">
          <Separator />
          <ul className="flex flex-col gap-2 text-sm">
            {sale.items.map((item, idx) => (
              <li key={`${item.name}-${idx}`} className="flex items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-foreground">
                    {item.name}{' '}
                    <span className="tabular-nums text-xs font-normal text-muted-foreground">
                      × {item.qty} @ {formatCurrency(item.price, currency, locale)}
                    </span>
                  </div>
                  {item.size_label && (
                    <div className="text-xs text-muted-foreground">{item.size_label}</div>
                  )}
                  {(item.discount_amount ?? 0) > 0 && (
                    <div className="tabular-nums text-xs text-status-success-fg">
                      Disc: -{formatCurrency(item.discount_amount || 0, currency, locale)}
                      {item.discount_pct ? ` (${item.discount_pct}%)` : ''}
                    </div>
                  )}
                </div>
                <span className="tabular-nums shrink-0 font-medium">
                  {formatCurrency(item.line_total ?? item.qty * item.price, currency, locale)}
                </span>
              </li>
            ))}
          </ul>
          <Separator />
          <div className="flex flex-col gap-1 text-sm">
            <div className="flex justify-between text-muted-foreground">
              <span>Subtotal</span>
              <span className="tabular-nums">{formatCurrency(sale.subtotal, currency, locale)}</span>
            </div>
            {itemDiscTotal > 0 && extraDiscTotal > 0 ? (
              <>
                <div className="flex justify-between text-status-success-fg">
                  <span>Item Discounts</span>
                  <span className="tabular-nums">-{formatCurrency(itemDiscTotal, currency, locale)}</span>
                </div>
                <div className="flex justify-between text-status-success-fg">
                  <span>Extra Discount</span>
                  <span className="tabular-nums">-{formatCurrency(extraDiscTotal, currency, locale)}</span>
                </div>
                <div className="flex justify-between text-xs font-medium text-status-success-fg">
                  <span>Total Discount</span>
                  <span className="tabular-nums">-{formatCurrency(sale.discount || 0, currency, locale)}</span>
                </div>
              </>
            ) : (sale.discount ?? 0) > 0 ? (
              <div className="flex justify-between text-status-success-fg">
                <span>Discount</span>
                <span className="tabular-nums">-{formatCurrency(sale.discount || 0, currency, locale)}</span>
              </div>
            ) : null}
            <div className="flex justify-between pt-1 text-base font-bold">
              <span>{isCreditSale ? 'Total Payable' : 'Total Paid'}</span>
              <span className="tabular-nums">{formatCurrency(sale.total, currency, locale)}</span>
            </div>
            {isCreditSale && (
              <>
                <div className="flex justify-between text-xs text-muted-foreground">
                  <span>Paid Now</span>
                  <span className="tabular-nums">{formatCurrency(amountPaid, currency, locale)}</span>
                </div>
                <div className="flex justify-between text-xs font-semibold text-status-warning-fg">
                  <span>Kaatha Due</span>
                  <span className="tabular-nums">{formatCurrency(amountDue, currency, locale)}</span>
                </div>
              </>
            )}
          </div>
          {sale.note && (
            <p className="rounded-lg bg-muted/50 px-3 py-2 text-xs text-muted-foreground">
              <strong className="text-foreground">Note:</strong> {sale.note}
            </p>
          )}
          <p className="pt-2 text-center text-xs text-muted-foreground">
            {footer || 'Thank you for shopping with us!'}
          </p>
          <canvas ref={canvasRef} className="sr-only" aria-hidden="true" />
        </CardContent>

        <CardFooter className="no-print flex-wrap justify-center gap-2 border-t border-border pt-4">
          <Button type="button" variant="outline" onClick={() => window.print()}>
            <Printer className="size-4" />
            Print Receipt
          </Button>
          <Button type="button" variant="outline" onClick={handleDownloadPng}>
            <Download className="size-4" />
            Download PNG
          </Button>
          <Button type="button" variant="checkout" onClick={() => void handleWhatsApp()}>
            <MessageCircle className="size-4" />
            Share on WhatsApp
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
