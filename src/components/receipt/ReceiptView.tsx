import { useEffect, useRef } from 'react';
import { Download, MessageCircle, Plus, Printer } from 'lucide-react';
import { drawReceiptCanvas, normalizeIndianPhone, type ReceiptSaleRecord } from '@/lib/receipt-canvas';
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
  onNewSale: () => void;
}

export function ReceiptView({ sale, shopName, currency, locale, footer, onNewSale }: ReceiptViewProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (canvasRef.current) {
      drawReceiptCanvas(canvasRef.current, sale, { shopName, currency, footer });
    }
  }, [sale, shopName, currency, footer]);

  function handleDownloadPng() {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const link = document.createElement('a');
    link.download = `receipt-${sale.saleId}.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  }

  function handleWhatsApp() {
    const phone = normalizeIndianPhone(sale.customer_phone);
    const lines = [
      `*${shopName}* — Bill #${sale.saleId}`,
      ...sale.items.map(
        (i) => `• ${i.name} × ${i.qty} = ${formatCurrency(i.line_total ?? i.qty * i.price, currency, locale)}`,
      ),
      `Total: *${formatCurrency(sale.total, currency, locale)}*`,
      footer || 'Thank you for shopping!',
    ].join('\n');
    const base = phone ? `https://wa.me/${phone}` : 'https://wa.me/';
    window.open(`${base}?text=${encodeURIComponent(lines)}`, '_blank', 'noopener,noreferrer');
  }

  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4">
      <div className="no-print flex flex-wrap items-center justify-between gap-2">
        <h1 className="text-2xl font-bold tracking-tight">Receipt</h1>
        <Button type="button" onClick={onNewSale}>
          <Plus className="size-4" />
          New Sale
        </Button>
      </div>

      <Card>
        <CardHeader className="items-center text-center">
          <CardTitle className="text-xl">{shopName}</CardTitle>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Bill #{sale.saleId}</span>
            {sale.payment_mode && <Badge variant="info">{sale.payment_mode.toUpperCase()}</Badge>}
          </div>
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
              <li key={`${item.name}-${idx}`} className="flex items-center justify-between gap-3">
                <span>
                  {item.name} <span className="tabular-nums text-muted-foreground">× {item.qty}</span>
                </span>
                <span className="tabular-nums font-medium">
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
            {(sale.discount ?? 0) > 0 && (
              <div className="flex justify-between text-status-success-fg">
                <span>Discount</span>
                <span className="tabular-nums">-{formatCurrency(sale.discount || 0, currency, locale)}</span>
              </div>
            )}
            <div className="flex justify-between pt-1 text-base font-bold">
              <span>Total Paid</span>
              <span className="tabular-nums">{formatCurrency(sale.total, currency, locale)}</span>
            </div>
          </div>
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
          <Button type="button" variant="checkout" onClick={handleWhatsApp}>
            <MessageCircle className="size-4" />
            Share on WhatsApp
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
