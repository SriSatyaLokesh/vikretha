import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';

export interface InfoPopoverButtonProps {
  title: string;
  description: string;
  formula?: string;
  className?: string;
}

/**
 * Accessible "(i)" info trigger that reveals a metric title, description, and monospace formula.
 * Must NEVER be nested inside another `<button>`.
 */
export function InfoPopoverButton({ title, description, formula, className }: InfoPopoverButtonProps) {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={`Info: ${title}`}
          onClick={(e) => e.stopPropagation()}
          className={cn(
            'inline-flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full border border-border bg-muted/70 text-[10px] font-bold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring',
            className,
          )}
        >
          <Info className="size-2.5" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="center" className="w-72 p-3 text-left" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-col gap-1.5">
          <p className="text-xs font-semibold text-card-foreground">{title}</p>
          <p className="text-xs text-muted-foreground">{description}</p>
          {formula && (
            <code className="mt-0.5 block rounded-md bg-muted px-2 py-1 font-mono text-[11px] text-card-foreground">
              {formula}
            </code>
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}
