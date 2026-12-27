import type { HTMLAttributes } from 'react';

export type BadgeVariant = 'default' | 'primary' | 'accent' | 'success' | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-(--pg-surface-2) text-(--pg-text) border-(--pg-overlay)/12',
  primary: 'bg-(--pg-primary)/25 text-(--pg-primary-text-pale) border-(--pg-primary)/45',
  accent: 'bg-(--pg-accent) text-(--pg-on-accent) border-(--pg-accent) font-semibold',
  success: 'bg-(--pg-success)/20 text-(--pg-success-text) border-(--pg-success)/40',
  danger: 'bg-(--pg-danger)/20 text-(--pg-danger-text) border-(--pg-danger)/40',
};

/** Compact status pill with WCAG AA contrast. */
export function Badge({ variant = 'default', className = '', children, ...props }: BadgeProps) {
  return (
    <span
      className={[
        'inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium tracking-wide',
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
