import type { HTMLAttributes } from 'react';

export type BadgeVariant = 'default' | 'primary' | 'accent' | 'success' | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-(--pg-surface-2) text-(--pg-text)',
  primary: 'bg-(--pg-primary-soft) text-(--pg-primary-text)',
  accent: 'bg-(--pg-accent) text-(--pg-on-accent) font-semibold',
  success: 'bg-(--pg-success-soft) text-(--pg-success-text)',
  danger: 'bg-(--pg-danger-soft) text-(--pg-danger-text)',
};

/** Compact status label with WCAG AA contrast. */
export function Badge({ variant = 'default', className = '', children, ...props }: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded-[6px] px-2 py-0.5 text-xs font-medium tracking-wide',
        BADGE_CLASSES[variant],
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
    </span>
  );
}
