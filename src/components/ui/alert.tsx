import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const alertVariants = cva(
  'relative w-full rounded-xl border border-border p-4 text-sm flex items-start gap-3',
  {
    variants: {
      variant: {
        default: 'bg-card text-card-foreground',
        info: 'bg-status-info-bg text-status-info-fg border-transparent',
        warning: 'bg-status-warning-bg text-status-warning-fg border-transparent',
        destructive: 'bg-status-danger-bg text-status-danger-fg border-transparent',
        success: 'bg-status-success-bg text-status-success-fg border-transparent',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  },
);

export function Alert({
  className,
  variant,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & VariantProps<typeof alertVariants>) {
  return <div role="alert" className={cn(alertVariants({ variant }), className)} {...props} />;
}

export function AlertTitle({ className, ...props }: React.HTMLAttributes<HTMLHeadingElement>) {
  return <h5 className={cn('font-semibold leading-tight', className)} {...props} />;
}

export function AlertDescription({ className, ...props }: React.HTMLAttributes<HTMLParagraphElement>) {
  return <div className={cn('text-sm leading-relaxed', className)} {...props} />;
}
