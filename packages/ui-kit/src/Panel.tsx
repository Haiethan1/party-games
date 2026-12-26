import type { HTMLAttributes } from 'react';

export type PanelVariant = 'default' | 'elevated' | 'inset';

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  variant?: PanelVariant;
}

const PANEL_CLASSES: Record<PanelVariant, string> = {
  default:
    'bg-gradient-to-b from-(--pg-panel-top) to-(--pg-panel-bottom) border border-(--pg-overlay)/12 shadow-(--pg-shadow-panel)',
  elevated:
    'bg-gradient-to-b from-(--pg-panel-elevated-top) to-(--pg-panel-top) border border-(--pg-overlay)/16 shadow-(--pg-shadow-panel-elevated)',
  inset: 'bg-(--pg-inset)/90 border border-(--pg-overlay)/10 shadow-(--pg-shadow-inset)',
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
