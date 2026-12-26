import { forwardRef, type ButtonHTMLAttributes } from 'react';
import { SpinnerIcon } from './icons.js';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger';
export type ButtonSize = 'sm' | 'md' | 'lg';

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  fullWidth?: boolean;
}

const VARIANT_CLASSES: Record<ButtonVariant, string> = {
  primary:
    'bg-gradient-to-b from-(--pg-primary) to-(--pg-primary-gradient-bottom) text-(--pg-on-primary) border border-(--pg-overlay)/15 shadow-(--pg-shadow-primary-button) hover:from-(--pg-primary-hover-top) hover:to-(--pg-primary-hover-bottom) active:translate-y-px',
  secondary:
    'bg-(--pg-surface-2) text-(--pg-text) border border-(--pg-overlay)/15 shadow-sm hover:bg-(--pg-surface-3) hover:border-(--pg-overlay)/25 active:translate-y-px',
  ghost:
    'bg-transparent text-(--pg-text) border border-transparent hover:bg-(--pg-overlay)/10 active:bg-(--pg-overlay)/15',
  danger:
    'bg-(--pg-danger-strong) text-(--pg-on-primary) border border-(--pg-overlay)/15 shadow-(--pg-shadow-danger-button) hover:bg-(--pg-danger-hover) active:translate-y-px',
};

const SIZE_CLASSES: Record<ButtonSize, string> = {
  sm: 'min-h-[44px] px-3.5 py-2 text-sm rounded-[12px]',
  md: 'min-h-[46px] px-4 py-2.5 text-base rounded-[14px]',
  lg: 'min-h-[52px] px-6 py-3 text-base rounded-[16px]',
};

/** Interactive button with accessible touch targets, loading state, and focus ring. */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  {
    variant = 'primary',
    size = 'md',
    loading = false,
    fullWidth = false,
    disabled = false,
    type = 'button',
    className = '',
    children,
    ...props
  },
  ref,
) {
  const isDisabled = disabled || loading;

  return (
    <button
      ref={ref}
      type={type}
      disabled={isDisabled}
      aria-busy={loading || undefined}
      className={[
        'inline-flex items-center justify-center gap-2 font-semibold select-none',
        'transition-all duration-150 ease-out cursor-pointer',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)',
        'disabled:opacity-50 disabled:cursor-not-allowed disabled:pointer-events-none',
        VARIANT_CLASSES[variant],
        SIZE_CLASSES[size],
        fullWidth ? 'w-full' : '',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
      {...props}
    >
      {loading ? <SpinnerIcon size={18} /> : null}
      {children}
    </button>
  );
});
