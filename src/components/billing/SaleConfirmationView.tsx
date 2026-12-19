import { useEffect, useState } from 'react';
import { Check, Plus, Receipt } from 'lucide-react';
import { cn, formatCurrency } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

export interface CompletedSaleSummary {
  saleId: string;
  total: number;
  itemCount: number;
  paymentMode: 'cash' | 'upi' | 'card' | 'split';
  paymentSplit: { cash: number; upi: number; card: number } | null;
}

export interface SaleConfirmationViewProps {
  sale: CompletedSaleSummary;
  currency: string;
  locale: string;
  subscribeSaleSync?: (saleId: string, cb: (synced: boolean) => void) => () => void;
  onNewSale: () => void;
  onViewReceipt?: (saleId: string) => void;
}

const PAY_LABELS: Record<string, string> = {
  cash: 'Cash',
  upi: 'UPI',
  card: 'Card',
  split: 'Split',
};

function formatPaymentBreakdown(
  sale: CompletedSaleSummary,
  currency: string,
  locale: string,
): string {
  if (sale.paymentMode === 'split' && sale.paymentSplit) {
    const parts: string[] = [];
    if (sale.paymentSplit.cash > 0) {
      parts.push(`${formatCurrency(sale.paymentSplit.cash, currency, locale)} Cash`);
    }
    if (sale.paymentSplit.upi > 0) {
      parts.push(`${formatCurrency(sale.paymentSplit.upi, currency, locale)} UPI`);
    }
    if (sale.paymentSplit.card > 0) {
      parts.push(`${formatCurrency(sale.paymentSplit.card, currency, locale)} Card`);
    }
    if (parts.length > 0) return parts.join(' + ');
  }
  return PAY_LABELS[sale.paymentMode] || sale.paymentMode;
}

export function SaleConfirmationView({
  sale,
  currency,
  locale,
  subscribeSaleSync,
  onNewSale,
  onViewReceipt,
}: SaleConfirmationViewProps) {
  const [synced, setSynced] = useState(!subscribeSaleSync);

  useEffect(() => {
    if (!subscribeSaleSync) {
      setSynced(true);
      return;
    }
    setSynced(false);
    const unsub = subscribeSaleSync(sale.saleId, (isSynced) => {
      setSynced(isSynced);
    });
    return () => {
      unsub?.();
    };
  }, [sale.saleId, subscribeSaleSync]);

  const payBadgeText = formatPaymentBreakdown(sale, currency, locale);

  return (
    <section
      aria-label="Sale confirmation"
      className="mx-auto flex min-h-[65dvh] w-full max-w-md flex-col items-center justify-center gap-5 px-4 py-10 text-center"
    >
      <div className="flex size-[72px] animate-[scaleIn_0.25s_ease-out] items-center justify-center rounded-full bg-status-success-bg text-status-success-fg ring-8 ring-status-success-bg/50">
        <Check className="size-9 stroke-[2.5]" aria-hidden="true" />
      </div>

      <div>
        <p className="mb-1 text-xs font-medium uppercase tracking-widest text-muted-foreground">
          Bill Number
        </p>
        <p className="font-mono text-2xl font-bold tracking-wider text-foreground">
          #{sale.saleId}
        </p>
      </div>

      <div className="w-full rounded-2xl border border-primary/20 bg-primary-soft/50 px-8 py-5">
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-primary">
          Total Collected
        </p>
        <p className="tabular-nums text-4xl font-extrabold leading-tight text-foreground">
          {formatCurrency(sale.total, currency, locale)}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {sale.itemCount} item{sale.itemCount !== 1 ? 's' : ''}
        </p>
      </div>

      <div className="rounded-lg border border-border bg-card px-3.5 py-1.5 text-sm text-muted-foreground">
        Paid via: <strong className="text-foreground">{payBadgeText}</strong>
      </div>

      <Badge
        id="sync-badge"
        variant={synced ? 'success' : 'warning'}
        aria-live="polite"
        className={cn(
          'px-3.5 py-1 text-xs font-medium',
          synced ? 'sync-badge--synced' : 'sync-badge--pending',
        )}
      >
        {synced ? '✓ Synced to server' : '⏳ Syncing to server...'}
      </Badge>

      <div className="mt-2 flex w-full max-w-xs flex-col gap-2.5">
        <Button type="button" size="lg" onClick={onNewSale} className="w-full">
          <Plus className="size-4" />
          + New Sale
        </Button>
        {onViewReceipt && (
          <Button
            type="button"
            variant="outline"
            size="lg"
            onClick={() => onViewReceipt(sale.saleId)}
            className="w-full"
          >
            <Receipt className="size-4" />
            View Receipt
          </Button>
        )}
      </div>
    </section>
  );
}
