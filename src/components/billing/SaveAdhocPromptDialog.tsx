import { useEffect, useState } from 'react';
import { formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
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

export interface AdhocPromptItem {
  name: string;
  price: number;
}

export interface SaveAdhocPromptDialogProps {
  item: AdhocPromptItem | null;
  currency: string;
  locale: string;
  onSave: (item: { name: string; price: number; stock: number }) => Promise<void>;
  onSkip: () => void;
}

export function SaveAdhocPromptDialog({
  item,
  currency,
  locale,
  onSave,
  onSkip,
}: SaveAdhocPromptDialogProps) {
  const [stockRaw, setStockRaw] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setStockRaw('');
    setSaving(false);
  }, [item]);

  async function handleConfirm() {
    if (!item || saving) return;
    setSaving(true);
    try {
      const parsed = Number.parseInt(stockRaw, 10);
      const stock = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
      await onSave({ name: item.name, price: item.price, stock });
    } catch {
      // Allow moving on to confirmation even if optional inventory save fails
    } finally {
      setSaving(false);
      onSkip();
    }
  }

  return (
    <Dialog open={Boolean(item)} onOpenChange={(next) => !next && !saving && onSkip()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Save to Inventory?</DialogTitle>
          <DialogDescription>
            {item ? `Add "${item.name}" to inventory for future use?` : ''}
          </DialogDescription>
        </DialogHeader>

        {item && (
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between rounded-lg border border-border bg-muted/50 px-3.5 py-2.5 text-sm">
              <span className="text-muted-foreground">Price per unit</span>
              <span className="tabular-nums font-bold text-foreground">
                {formatCurrency(item.price, currency, locale)}
              </span>
            </div>

            <div className="flex flex-col gap-1.5">
              <Label htmlFor="adhoc-starting-stock">Starting stock (optional)</Label>
              <Input
                id="adhoc-starting-stock"
                type="number"
                min="0"
                step="1"
                placeholder="0"
                value={stockRaw}
                onChange={(e) => setStockRaw(e.target.value)}
              />
            </div>
          </div>
        )}

        <DialogFooter className="flex-col gap-2 sm:flex-col">
          <Button
            type="button"
            data-dialog-primary="true"
            disabled={saving}
            onClick={() => void handleConfirm()}
            className="w-full"
          >
            {saving ? 'Saving...' : 'Yes, Add to Inventory'}
          </Button>
          <Button type="button" variant="secondary" disabled={saving} onClick={onSkip} className="w-full">
            Skip
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
