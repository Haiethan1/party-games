import type { HTMLAttributes } from 'react';

export type BadgeVariant = 'default' | 'primary' | 'accent' | 'success' | 'danger';

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  variant?: BadgeVariant;
}

const BADGE_CLASSES: Record<BadgeVariant, string> = {
  default: 'bg-[#242a45] text-[#eef0ff] border-white/12',
  primary: 'bg-[#7c5cff]/25 text-[#ded6ff] border-[#7c5cff]/45',
  accent: 'bg-[#ffcf4a] text-[#12141f] border-[#ffcf4a] font-semibold',
  success: 'bg-[#35c48b]/20 text-[#86ecc2] border-[#35c48b]/40',
  danger: 'bg-[#ff6b81]/20 text-[#ff9ead] border-[#ff6b81]/40',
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
