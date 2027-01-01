import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** A compact name that can be expanded without changing the table layout. */
export function FullName({ name, className = '' }: { name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!button.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={[
          'min-w-0 truncate text-left focus-visible:outline-2 focus-visible:-outline-offset-2',
          className,
        ].join(' ')}
        aria-label={name}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') setOpen(false);
        }}
      >
        {name}
      </button>
      {open
        ? createPortal(
            <div
              role="status"
              className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-sm break-all rounded-xl border border-(--pg-primary) bg-(--pg-surface-1) p-3 text-center text-(--pg-text) shadow-lg"
            >
              {name}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
