import {
  getItemBatchBreakdown,
  type InventoryItemRecord,
  type PurchaseBatchRecord,
} from '@/lib/costing';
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export interface ItemBatchBreakdownContentProps {
  item: InventoryItemRecord;
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
}

/** Read-only FIFO breakdown table of an item's remaining batch quantities and unbatched stock. */
export function ItemBatchBreakdownContent({
  item,
  batches,
  canViewCostPrice,
  currency,
  locale,
}: ItemBatchBreakdownContentProps) {
  const { rows, totalStock, unbatchedQty } = getItemBatchBreakdown(item, batches);
  const showSizeColumn = rows.some((r) => Boolean(r.sizeKey));

  if (rows.length === 0) {
    return (
      <p className="py-1 text-sm text-muted-foreground">
        No active batch stock recorded for this item.
        {totalStock > 0 && (
          <>
            {' '}
            Total stock: <strong className="text-foreground">{totalStock}</strong> (unbatched).
          </>
        )}
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="overflow-x-auto rounded-lg border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Batch</TableHead>
              {showSizeColumn && <TableHead>Size</TableHead>}
              <TableHead className="text-right">Remaining</TableHead>
              <TableHead className="text-right">Bought / Sold</TableHead>
              {canViewCostPrice && <TableHead className="text-right">Unit Cost</TableHead>}
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r, idx) => (
              <TableRow key={`${r.batchId}-${r.sizeKey || 'flat'}-${idx}`}>
                <TableCell>
                  <div className="font-medium">{r.label}</div>
                  {r.date && <div className="text-xs text-muted-foreground">{r.date}</div>}
                </TableCell>
                {showSizeColumn && (
                  <TableCell className="text-xs text-muted-foreground">{r.sizeKey || '—'}</TableCell>
                )}
                <TableCell className="text-right font-semibold tabular-nums">{r.qtyRemaining}</TableCell>
                <TableCell className="text-right text-xs text-muted-foreground tabular-nums">
                  {r.qtyBought} / {r.qtySold}
                </TableCell>
                {canViewCostPrice && (
                  <TableCell className="text-right tabular-nums">
                    {formatCurrency(r.unitCost, currency, locale)}
                  </TableCell>
                )}
              </TableRow>
            ))}
            {unbatchedQty > 0 && (
              <TableRow className="text-muted-foreground">
                <TableCell>Unbatched / Opening stock</TableCell>
                {showSizeColumn && <TableCell>—</TableCell>}
                <TableCell className="text-right font-semibold tabular-nums">{unbatchedQty}</TableCell>
                <TableCell className="text-right">—</TableCell>
                {canViewCostPrice && <TableCell className="text-right">—</TableCell>}
              </TableRow>
            )}
          </TableBody>
        </Table>
      </div>
      <div className="flex justify-end text-xs text-muted-foreground">
        <span>
          Total Stock:{' '}
          <strong className="text-foreground tabular-nums">
            {totalStock} {item.unit ?? ''}
          </strong>
        </span>
      </div>
    </div>
  );
}

export interface ItemBatchBreakdownDialogProps {
  item: InventoryItemRecord | null;
  batches: PurchaseBatchRecord[];
  canViewCostPrice: boolean;
  currency: string;
  locale: string;
  onClose: () => void;
}

/** Modal displaying per-batch FIFO remaining stock breakdown for a single inventory item. */
export function ItemBatchBreakdownDialog({
  item,
  batches,
  canViewCostPrice,
  currency,
  locale,
  onClose,
}: ItemBatchBreakdownDialogProps) {
  return (
    <Dialog open={Boolean(item)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Stock by Batch — {item?.name}</DialogTitle>
          <DialogDescription>FIFO-ordered batch quantities remaining in stock.</DialogDescription>
        </DialogHeader>
        {item && (
          <ItemBatchBreakdownContent
            item={item}
            batches={batches}
            canViewCostPrice={canViewCostPrice}
            currency={currency}
            locale={locale}
          />
        )}
        <DialogFooter>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
