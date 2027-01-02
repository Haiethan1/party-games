import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckIcon, CloseIcon, SparklesIcon } from './icons.js';

export type ToastVariant = 'info' | 'success' | 'danger';

export interface ToastItem {
  id: string;
  title: string;
  description?: string | undefined;
  variant?: ToastVariant;
  durationMs?: number;
}

export interface PushToastInput {
  title: string;
  description?: string | undefined;
  variant?: ToastVariant;
  durationMs?: number;
}

const DEFAULT_DURATION_MS = 3200;

/** Hook for managing ephemeral toast notifications. */
export function useToasts() {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());
  const seqRef = useRef(0);

  const dismissToast = useCallback((id: string) => {
    const timer = timersRef.current.get(id);
    if (timer) {
      clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const pushToast = useCallback((input: PushToastInput): string => {
    seqRef.current += 1;
    const id = `toast-${seqRef.current}`;
    const durationMs = input.durationMs ?? DEFAULT_DURATION_MS;
    const item: ToastItem = {
      id,
      title: input.title,
      description: input.description,
      variant: input.variant ?? 'info',
      durationMs,
    };
    setToasts((prev) => [...prev, item]);
    if (durationMs > 0) {
      const timer = setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, durationMs);
      timersRef.current.set(id, timer);
    }
    return id;
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  return { toasts, pushToast, dismissToast };
}

const VARIANT_CLASSES: Record<ToastVariant, string> = {
  info: 'bg-(--pg-surface-2) border-(--pg-border-strong) text-(--pg-text)',
  success: 'bg-(--pg-success-surface) border-(--pg-success)/45 text-(--pg-text)',
  danger: 'bg-(--pg-danger-surface) border-(--pg-danger)/45 text-(--pg-text)',
};

export interface ToastViewportProps {
  toasts: readonly ToastItem[];
  onDismiss: (id: string) => void;
}

/** Accessible live region rendering active toast notifications. */
export function ToastViewport({ toasts, onDismiss }: ToastViewportProps) {
  if (toasts.length === 0) {
    return null;
  }

  return (
    <div
      aria-live="polite"
      aria-atomic="false"
      className="pointer-events-none fixed inset-x-0 top-4 z-50 mx-auto flex max-w-md flex-col gap-2 px-4"
    >
      {toasts.map((toast) => {
        const variant = toast.variant ?? 'info';
        return (
          <div
            key={toast.id}
            role="status"
            className={[
              'pointer-events-auto flex items-center gap-3 rounded-[16px] border px-4 py-3',
              'shadow-(--pg-shadow-toast) pg-animate-fade-in',
              VARIANT_CLASSES[variant],
            ].join(' ')}
          >
            <span
              aria-hidden="true"
              className={
                variant === 'success'
                  ? 'text-(--pg-success-icon)'
                  : variant === 'danger'
                    ? 'text-(--pg-danger-icon)'
                    : 'text-(--pg-accent-text)'
              }
            >
              {variant === 'success' ? <CheckIcon size={18} /> : <SparklesIcon size={18} />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold leading-snug">{toast.title}</p>
              {toast.description ? (
                <p className="mt-0.5 text-xs text-(--pg-text-muted)">{toast.description}</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => onDismiss(toast.id)}
              aria-label={`Dismiss ${toast.title}`}
              className="inline-flex min-h-[44px] min-w-[44px] -mr-2 items-center justify-center rounded-[10px] text-(--pg-text-muted) hover:bg-(--pg-overlay)/10 hover:text-(--pg-text) focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring) cursor-pointer"
            >
              <CloseIcon size={16} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
