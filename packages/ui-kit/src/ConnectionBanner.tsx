import { Button } from './Button.js';
import { RefreshIcon, WifiOffIcon } from './icons.js';

export type ConnectionBannerVariant = 'warning' | 'danger';

export interface ConnectionBannerProps {
  visible: boolean;
  message?: string | undefined;
  description?: string | undefined;
  variant?: ConnectionBannerVariant | undefined;
  onRetry?: (() => void) | undefined;
  retryLabel?: string | undefined;
  retrying?: boolean | undefined;
}

const VARIANT_CLASSES: Record<ConnectionBannerVariant, string> = {
  warning: 'border-[#ffcf4a]/45 bg-[#ffcf4a]/15 text-[#ffdf7d]',
  danger: 'border-[#ff6b81]/55 bg-[#331b24] text-[#eef0ff]',
};

/** Non-intrusive status or retry banner shown during real-time connection recovery. */
export function ConnectionBanner({
  visible,
  message = 'Reconnecting...',
  description,
  variant = 'warning',
  onRetry,
  retryLabel = 'Retry',
  retrying = false,
}: ConnectionBannerProps) {
  if (!visible) {
    return null;
  }

  const hasAction = onRetry !== undefined;
  const role = variant === 'danger' ? 'alert' : 'status';

  return (
    <div
      role={role}
      aria-live={variant === 'danger' ? 'assertive' : 'polite'}
      className={[
        'flex items-center gap-3 rounded-[14px] border px-4 py-2.5 text-sm font-medium pg-animate-fade-in',
        hasAction ? 'justify-between' : 'justify-center',
        VARIANT_CLASSES[variant],
      ].join(' ')}
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <WifiOffIcon
          size={16}
          className={variant === 'danger' ? 'shrink-0 text-[#ff6b81]' : 'shrink-0'}
        />
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{message}</p>
          {description ? (
            <p
              className={[
                'mt-0.5 text-xs font-normal',
                variant === 'danger' ? 'text-[#ffb3bf]' : 'text-[#ffdf7d]/85',
              ].join(' ')}
            >
              {description}
            </p>
          ) : null}
        </div>
      </div>
      {hasAction ? (
        <Button
          variant="secondary"
          size="sm"
          loading={retrying}
          onClick={onRetry}
          className="shrink-0"
        >
          {retrying ? null : <RefreshIcon size={15} />}
          <span>{retryLabel}</span>
        </Button>
      ) : null}
    </div>
  );
}
