import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** A name that, when cut off, can be tapped to read in full without changing the layout. */
export function FullName({ name, className = '' }: { name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const element = useRef<HTMLElement | null>(null);
  const setElement = (node: HTMLElement | null) => {
    element.current = node;
  };

  // Re-observes when `truncated` swaps the element.
  useLayoutEffect(() => {
    const node = element.current;
    if (!node) return;
    const measure = () => setTruncated(node.scrollWidth > node.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [name, truncated]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!element.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  const classes = [
    'inline-block min-w-0 truncate text-left focus-visible:outline-2 focus-visible:-outline-offset-2',
    className,
  ].join(' ');

  if (!truncated) {
    return (
      <span ref={setElement} className={classes}>
        {name}
      </span>
    );
  }

  return (
    <>
      <button
        ref={setElement}
        type="button"
        className={classes}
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
