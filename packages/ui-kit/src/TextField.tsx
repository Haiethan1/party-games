import { forwardRef, useId, type InputHTMLAttributes } from 'react';

export interface TextFieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'size'> {
  label: string;
  error?: string | undefined;
  hint?: string | undefined;
}

/** Accessible labeled text input with error messaging and >= 44px touch target. */
export const TextField = forwardRef<HTMLInputElement, TextFieldProps>(function TextField(
  { label, error, hint, id, className = '', inputMode = 'text', ...props },
  ref,
) {
  const autoId = useId();
  const inputId = id ?? autoId;
  const errorId = `${inputId}-error`;
  const hintId = `${inputId}-hint`;
  const describedBy = error ? errorId : hint ? hintId : undefined;

  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={inputId} className="text-sm font-medium text-(--pg-text)">
        {label}
      </label>
      <input
        ref={ref}
        id={inputId}
        inputMode={inputMode}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        className={[
          'min-h-[46px] w-full rounded-[14px] px-3.5 py-2.5 text-base text-(--pg-text)',
          'bg-(--pg-inset) border placeholder:text-(--pg-text-muted)/70',
          'transition-colors duration-150',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)',
          error
            ? 'border-(--pg-danger) focus-visible:outline-(--pg-danger)'
            : 'border-(--pg-overlay)/15 hover:border-(--pg-overlay)/25 focus:border-(--pg-primary)',
          className,
        ]
          .filter(Boolean)
          .join(' ')}
        {...props}
      />
      {error ? (
        <p id={errorId} role="alert" className="text-xs font-medium text-(--pg-danger-text-strong)">
          {error}
        </p>
      ) : hint ? (
        <p id={hintId} className="text-xs text-(--pg-text-muted)">
          {hint}
        </p>
      ) : null}
    </div>
  );
});
