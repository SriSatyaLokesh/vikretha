import { useEffect, useState } from 'react';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import type { QuickBatchResult } from './types';

export interface QuickBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreateBatch: (input: { date: string; label: string }) => Promise<QuickBatchResult>;
  onCreated?: (batch: QuickBatchResult) => void;
}

/** Lightweight modal for creating an empty batch shell from item/restock pickers. */
export function QuickBatchDialog({
  open,
  onOpenChange,
  onCreateBatch,
  onCreated,
}: QuickBatchDialogProps) {
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [label, setLabel] = useState('');
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setDate(new Date().toISOString().slice(0, 10));
      setLabel('');
      setErr('');
      setSaving(false);
    }
  }, [open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (saving) return;
    const cleanLabel = label.trim();
    if (!date) {
      setErr('Please select a date.');
      return;
    }
    if (!cleanLabel) {
      setErr('Please enter a batch name/label.');
      return;
    }
    setErr('');
    setSaving(true);
    try {
      const created = await onCreateBatch({ date, label: cleanLabel });
      onOpenChange(false);
      onCreated?.(created);
    } catch (error) {
      setErr((error as Error).message || 'Could not create batch.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Create New Batch</DialogTitle>
          <DialogDescription>Create a batch record to assign stock or restocks immediately.</DialogDescription>
        </DialogHeader>
        <form onSubmit={(e) => void handleSubmit(e)} noValidate className="flex flex-col gap-3">
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qb-date">Stock Date *</Label>
            <Input
              id="qb-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="qb-label">Batch Name / Label *</Label>
            <Input
              id="qb-label"
              type="text"
              required
              placeholder="e.g. Morning Stock / Supplier A"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          {err && (
            <Alert variant="destructive">
              <AlertDescription>{err}</AlertDescription>
            </Alert>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={saving} data-dialog-primary="true">
              {saving ? 'Creating...' : 'Create Batch'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
