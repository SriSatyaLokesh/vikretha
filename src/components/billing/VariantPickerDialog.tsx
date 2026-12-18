import { useEffect, useMemo, useRef, useState } from 'react';
import type { InventoryItemRecord, InventorySizeEntry, InventoryVariant } from '@/lib/costing';
import { cn, formatCurrency } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

export interface VariantSelection {
  cartKey: string;
  sizeKey: string;
  sizeLabel: string;
  price: number;
  purchasePrice: number;
  maxStock: number;
}

interface SelectableVariantOption {
  id: string;
  groupColor?: string;
  label: string;
  metaText?: string;
  price: number;
  stock: number;
  disabled: boolean;
  selection: VariantSelection;
}

export interface VariantPickerDialogProps {
  item: InventoryItemRecord | null;
  currency: string;
  locale: string;
  onClose: () => void;
  onSelect: (selection: VariantSelection) => void;
}

function buildOptions(item: InventoryItemRecord | null): {
  mode: 'color_size' | 'color' | 'size';
  options: SelectableVariantOption[];
} {
  if (!item) return { mode: 'size', options: [] };

  if (item.has_colors && Array.isArray(item.variants) && item.variants.length > 0) {
    if (item.has_sizes) {
      const options: SelectableVariantOption[] = item.variants.map((v: InventoryVariant, idx: number) => {
        const color = String(v.color || 'Default').trim() || 'Default';
        const size = String(v.size || 'Standard').trim() || 'Standard';
        const stock = Math.max(0, Number(v.qty ?? v.stock ?? 0));
        const price = Number(v.price ?? item.price ?? 0);
        const purchasePrice = Number(v.purchase_price ?? item.purchase_price ?? 0);
        return {
          id: `${color}__${size}__${idx}`,
          groupColor: color,
          label: size,
          price,
          stock,
          disabled: stock <= 0,
          selection: {
            cartKey: `${item.id}__${color}__${size}`,
            sizeKey: `${color}/${size}`,
            sizeLabel: `${color} · ${size}`,
            price,
            purchasePrice,
            maxStock: stock,
          },
        };
      });
      return { mode: 'color_size', options };
    }

    const options: SelectableVariantOption[] = item.variants.map((v: InventoryVariant, idx: number) => {
      const color = String(v.color || 'Default').trim() || 'Default';
      const stock = Math.max(0, Number(v.qty ?? v.stock ?? 0));
      const price = Number(v.price ?? item.price ?? 0);
      const purchasePrice = Number(v.purchase_price ?? item.purchase_price ?? 0);
      return {
        id: `${color}__${idx}`,
        label: color,
        price,
        stock,
        disabled: stock <= 0,
        selection: {
          cartKey: `${item.id}__${color}`,
          sizeKey: color,
          sizeLabel: color,
          price,
          purchasePrice,
          maxStock: stock,
        },
      };
    });
    return { mode: 'color', options };
  }

  const sizesEntries = item.sizes ? Object.entries(item.sizes) : [];
  const options: SelectableVariantOption[] = sizesEntries.map(([sizeKey, sizeData]: [string, InventorySizeEntry]) => {
    const stock = Math.max(0, Number(sizeData?.stock ?? 0));
    const baseLabel = String(sizeData?.label || sizeKey).trim() || sizeKey;
    const label = sizeData?.color ? `${baseLabel} · ${sizeData.color}` : baseLabel;
    const metaParts: string[] = [];
    if (sizeData?.width) metaParts.push(`W: ${sizeData.width}`);
    if (sizeData?.psi) metaParts.push(`PSI: ${sizeData.psi}`);
    const price = Number(sizeData?.price ?? item.price ?? 0);
    const purchasePrice = Number(sizeData?.purchase_price ?? item.purchase_price ?? 0);
    return {
      id: sizeKey,
      label,
      metaText: metaParts.length > 0 ? metaParts.join(' · ') : undefined,
      price,
      stock,
      disabled: stock <= 0,
      selection: {
        cartKey: `${item.id}::${sizeKey}`,
        sizeKey,
        sizeLabel: label,
        price,
        purchasePrice,
        maxStock: stock,
      },
    };
  });

  return { mode: 'size', options };
}

export function VariantPickerDialog({
  item,
  currency,
  locale,
  onClose,
  onSelect,
}: VariantPickerDialogProps) {
  const { mode, options } = useMemo(() => buildOptions(item), [item]);
  const enabledOptions = useMemo(() => options.filter((o) => !o.disabled), [options]);
  const [activeEnabledIdx, setActiveEnabledIdx] = useState(0);
  const buttonRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!item) return;
    setActiveEnabledIdx(0);
    const raf = requestAnimationFrame(() => {
      buttonRefs.current[0]?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [item]);

  const groupedByColor = useMemo(() => {
    if (mode !== 'color_size') return [];
    const map = new Map<string, SelectableVariantOption[]>();
    for (const opt of options) {
      const color = opt.groupColor || 'Default';
      const list = map.get(color) || [];
      list.push(opt);
      map.set(color, list);
    }
    return Array.from(map.entries());
  }, [mode, options]);

  const enabledIndexById = useMemo(() => {
    const map = new Map<string, number>();
    enabledOptions.forEach((opt, i) => map.set(opt.id, i));
    return map;
  }, [enabledOptions]);

  function focusEnabledIndex(nextIdx: number) {
    if (enabledOptions.length === 0) return;
    const wrapped = (nextIdx + enabledOptions.length) % enabledOptions.length;
    setActiveEnabledIdx(wrapped);
    const btn = buttonRefs.current[wrapped];
    if (btn) {
      btn.scrollIntoView?.({ block: 'nearest' });
      btn.focus();
    }
  }

  function handleKeyDown(e: React.KeyboardEvent) {
    if (enabledOptions.length === 0) return;

    if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
      e.preventDefault();
      e.stopPropagation();
      focusEnabledIndex(activeEnabledIdx + 1);
      return;
    }

    if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
      e.preventDefault();
      e.stopPropagation();
      focusEnabledIndex(activeEnabledIdx - 1);
      return;
    }

    if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const activeTarget = document.activeElement;
      const isCancel = activeTarget instanceof HTMLElement && activeTarget.dataset.variantCancel === 'true';
      if (isCancel) return;
      const chosen = enabledOptions[activeEnabledIdx];
      if (chosen) {
        e.preventDefault();
        e.stopPropagation();
        onSelect(chosen.selection);
      }
      return;
    }

    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const digitMatch = /^Digit([1-5])$/.exec(e.code) || /^([1-5])$/.exec(e.key);
      if (digitMatch) {
        const idx = Number(digitMatch[1]) - 1;
        const chosen = enabledOptions[idx];
        if (chosen) {
          e.preventDefault();
          e.stopPropagation();
          onSelect(chosen.selection);
        }
      }
    }
  }

  const titlePrefix =
    mode === 'color_size' || mode === 'color' ? 'Select Variant' : 'Select Size';

  const renderOptionButton = (opt: SelectableVariantOption) => {
    const enabledIdx = enabledIndexById.get(opt.id);
    const isEnabled = enabledIdx !== undefined;
    const isActive = isEnabled && enabledIdx === activeEnabledIdx;

    return (
      <Button
        key={opt.id}
        ref={(el) => {
          if (isEnabled) buttonRefs.current[enabledIdx] = el;
        }}
        type="button"
        variant="outline"
        disabled={opt.disabled}
        onMouseEnter={() => {
          if (isEnabled) setActiveEnabledIdx(enabledIdx);
        }}
        onFocus={() => {
          if (isEnabled) setActiveEnabledIdx(enabledIdx);
        }}
        onClick={() => onSelect(opt.selection)}
        className={cn(
          'variant-option-row h-auto min-h-12 w-full justify-between px-3 py-2.5 text-left',
          isActive && 'variant-option-row--active border-primary bg-primary-soft/30 ring-2 ring-ring/30',
        )}
      >
        <div className="min-w-0 flex-1">
          <div className="font-semibold text-foreground">{opt.label}</div>
          {opt.metaText && <div className="text-xs text-muted-foreground">{opt.metaText}</div>}
        </div>
        <div className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="tabular-nums font-medium text-foreground">
            {formatCurrency(opt.price, currency, locale)}
          </span>
          <span className="tabular-nums">{opt.stock} in stock</span>
          {isEnabled && enabledIdx < 5 && (
            <kbd className="variant-keybadge rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] font-semibold">
              Alt+{enabledIdx + 1}
            </kbd>
          )}
        </div>
      </Button>
    );
  };

  return (
    <Dialog open={Boolean(item)} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-md" onKeyDown={handleKeyDown}>
        <DialogHeader>
          <DialogTitle>
            {titlePrefix} — {item?.name || 'Item'}
          </DialogTitle>
          <DialogDescription>
            Choose an available option (use Arrow keys, Enter, or Alt+1..5).
          </DialogDescription>
        </DialogHeader>

        <div className="flex max-h-80 flex-col gap-2 overflow-y-auto pr-1">
          {mode === 'color_size'
            ? groupedByColor.map(([color, groupOptions]) => (
                <div key={color} className="flex flex-col gap-1.5">
                  <div className="pt-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    {color}
                  </div>
                  {groupOptions.map(renderOptionButton)}
                </div>
              ))
            : options.map(renderOptionButton)}
        </div>

        <DialogFooter>
          <Button type="button" variant="secondary" data-variant-cancel="true" onClick={onClose} className="w-full">
            Cancel
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
