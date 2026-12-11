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
    'bg-gradient-to-b from-[#7c5cff] to-[#623ee8] text-white border border-white/15 shadow-[0_6px_18px_rgba(103,67,245,0.35)] hover:from-[#896dff] hover:to-[#6c49f5] active:translate-y-px',
  secondary:
    'bg-[#242a45] text-[#eef0ff] border border-white/15 shadow-sm hover:bg-[#2d3556] hover:border-white/25 active:translate-y-px',
  ghost:
    'bg-transparent text-[#eef0ff] border border-transparent hover:bg-white/10 active:bg-white/15',
  danger:
    'bg-[#d93855] text-white border border-white/15 shadow-[0_6px_18px_rgba(217,56,85,0.28)] hover:bg-[#e14763] active:translate-y-px',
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
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]',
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
