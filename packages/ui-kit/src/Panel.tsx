import type { HTMLAttributes } from 'react';

export type PanelVariant = 'default' | 'elevated' | 'inset';

export interface PanelProps extends HTMLAttributes<HTMLDivElement> {
  variant?: PanelVariant;
}

const PANEL_CLASSES: Record<PanelVariant, string> = {
  default:
    'bg-gradient-to-b from-[#1e233a] to-[#191d30] border border-white/12 shadow-[0_10px_28px_rgba(7,9,18,0.45)]',
  elevated:
    'bg-gradient-to-b from-[#262c49] to-[#1e233a] border border-white/16 shadow-[0_18px_44px_rgba(5,7,15,0.58)]',
  inset: 'bg-[#141726]/90 border border-white/10 shadow-[inset_0_2px_8px_rgba(5,7,15,0.45)]',
};

/** Raised game-night surface container with rounded corners and soft shadows. */
export function Panel({ variant = 'default', className = '', children, ...props }: PanelProps) {
  return (
    <div
      className={['rounded-[18px] p-4 sm:p-5 text-[#eef0ff]', PANEL_CLASSES[variant], className]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {children}
    </div>
  );
}
