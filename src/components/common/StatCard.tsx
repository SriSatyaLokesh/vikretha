import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface StatCardProps {
  label: string;
  value: string;
  hint?: string;
  icon?: LucideIcon;
  tone?: 'default' | 'success' | 'warning' | 'danger';
  className?: string;
}

export function StatCard({ label, value, hint, icon: Icon, tone = 'default', className }: StatCardProps) {
  const toneIconClass =
    tone === 'success'
      ? 'bg-status-success-bg text-status-success-fg'
      : tone === 'warning'
        ? 'bg-status-warning-bg text-status-warning-fg'
        : tone === 'danger'
          ? 'bg-status-danger-bg text-status-danger-fg'
          : 'bg-primary-soft text-primary-soft-fg';

  return (
    <div className={cn('flex flex-col gap-2 rounded-xl border border-border bg-card p-4 text-card-foreground', className)}>
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</span>
        {Icon && (
          <span className={cn('inline-flex size-8 items-center justify-center rounded-lg', toneIconClass)}>
            <Icon className="size-4" />
          </span>
        )}
      </div>
      <div className="tabular-nums text-2xl font-bold tracking-tight text-card-foreground">{value}</div>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
