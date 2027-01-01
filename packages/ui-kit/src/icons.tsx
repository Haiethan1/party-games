import type { SVGProps } from 'react';

export type IconProps = SVGProps<SVGSVGElement> & {
  size?: number;
};

function iconBaseProps(size: number, props: SVGProps<SVGSVGElement>): SVGProps<SVGSVGElement> {
  return {
    width: size,
    height: size,
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    strokeWidth: 2,
    strokeLinecap: 'round',
    strokeLinejoin: 'round',
    'aria-hidden': true,
    ...props,
  };
}

/** Host crown icon. */
export function CrownIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M3 18h18" />
      <path d="M4 15 2.5 7.5 8 11l4-6 4 6 5.5-3.5L20 15H4Z" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Copy-to-clipboard icon. */
export function CopyIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

/** Share-sheet / export icon. */
export function ShareIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 14v5a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-5" />
    </svg>
  );
}

/** Checkmark icon. */
export function CheckIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="m5 12 4.5 4.5L19 7" />
    </svg>
  );
}

/** Backspace icon. */
export function BackspaceIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M9 5h10a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H9l-6-7 6-7Z" />
      <path d="m16 9-4 6" />
      <path d="m12 9 4 6" />
    </svg>
  );
}

/** Clear / close X icon. */
export function CloseIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

/** Disconnected / reconnecting signal icon. */
export function WifiOffIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M2 2l20 20" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0" />
      <path d="M5 12.859a10 10 0 0 1 5.17-2.69" />
      <path d="M16.71 10.67A10 10 0 0 1 19 12.859" />
      <path d="M2 8.82a15 15 0 0 1 4.17-2.65" />
      <path d="M10.66 5c4.01-.36 8.14.9 11.34 3.76" />
      <circle cx="12" cy="20" r="1" fill="currentColor" stroke="none" />
    </svg>
  );
}

/** Trophy icon for winners and standings. */
export function TrophyIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M6 9H4.5a2.5 2.5 0 0 1 0-5H6" />
      <path d="M18 9h1.5a2.5 2.5 0 0 0 0-5H18" />
      <path d="M4 22h16" />
      <path d="M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" />
      <path d="M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" />
      <path d="M18 2H6v7a6 6 0 0 0 12 0V2Z" />
    </svg>
  );
}

/** Sparkles / celebration icon. */
export function SparklesIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="m12 3-1.9 5.8a2 2 0 0 1-1.3 1.3L3 12l5.8 1.9a2 2 0 0 1 1.3 1.3L12 21l1.9-5.8a2 2 0 0 1 1.3-1.3L21 12l-5.8-1.9a2 2 0 0 1-1.3-1.3L12 3Z" />
    </svg>
  );
}

/** Loading spinner icon. */
export function SpinnerIcon({ size = 18, className = '', ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)} className={`animate-spin ${className}`.trim()}>
      <circle cx="12" cy="12" r="9" strokeOpacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}

/** Left arrow icon. */
export function ChevronLeftIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

/** Right arrow icon. */
export function ChevronRightIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

/** Sort lines icon. */
export function SortIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M3 6h18" />
      <path d="M7 12h10" />
      <path d="M11 18h6" />
    </svg>
  );
}

/** Refresh / re-check circular arrow icon. */
export function RefreshIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M21 12a9 9 0 1 1-2.64-6.36" />
      <path d="M21 3v6h-6" />
    </svg>
  );
}

/** Stacked cards icon for seat card counts. */
export function CardsStackIcon({ size = 16, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <rect x="7" y="4" width="12" height="16" rx="2" />
      <path d="M4 8v10a2 2 0 0 0 2 2h9" />
    </svg>
  );
}

/** Points pool token stack icon (non-currency geometric gem/chips). */
export function PoolTokensIcon({ size = 20, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <ellipse cx="12" cy="7" rx="7" ry="3" />
      <path d="M5 7v5c0 1.66 3.13 3 7 3s7-1.34 7-3V7" />
      <path d="M5 12v5c0 1.66 3.13 3 7 3s7-1.34 7-3v-5" />
    </svg>
  );
}

/** Sound on / speaker icon. */
export function VolumeIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M11 5 6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3l5 4V5Z" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </svg>
  );
}

/** Sound muted / speaker-off icon. */
export function VolumeMuteIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M11 5 6 9H3a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h3l5 4V5Z" />
      <path d="m22 9-6 6" />
      <path d="m16 9 6 6" />
    </svg>
  );
}

/** Chat speech bubble icon. */
export function MessageCircleIcon({ size = 18, ...props }: IconProps) {
  return (
    <svg {...iconBaseProps(size, props)}>
      <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
    </svg>
  );
}
