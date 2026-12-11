import { WifiOffIcon } from './icons.js';

export interface ConnectionBannerProps {
  visible: boolean;
  message?: string;
}

/** Non-intrusive status banner shown while the real-time connection is reconnecting. */
export function ConnectionBanner({ visible, message = 'Reconnecting...' }: ConnectionBannerProps) {
  if (!visible) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="flex items-center justify-center gap-2 rounded-[14px] border border-[#ffcf4a]/45 bg-[#ffcf4a]/15 px-4 py-2.5 text-sm font-medium text-[#ffdf7d] pg-animate-fade-in"
    >
      <WifiOffIcon size={16} className="shrink-0" />
      <span>{message}</span>
    </div>
  );
}
