import type { HTMLAttributes } from 'react';

export type PanelVariant = 'default' | 'elevated' | 'inset';

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  variant?: PanelVariant;
}

const PANEL_CLASSES: Record<PanelVariant, string> = {
  default: 'bg-(--pg-surface-1) border border-(--pg-border) shadow-(--pg-shadow-panel)',
  elevated: 'bg-(--pg-surface-2) border border-(--pg-border) shadow-(--pg-shadow-panel-elevated)',
  inset: 'bg-(--pg-inset) border border-(--pg-border)',
};

/** Raised game-night surface container with rounded corners and soft shadows. */
export function Panel({ variant = 'default', className = '', children, ...props }: PanelProps) {
  return (
    <div
      className={['rounded-[18px] p-4 sm:p-5 text-(--pg-text)', PANEL_CLASSES[variant], className]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
    </div>
  );
}
