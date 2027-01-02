import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/** A name that, when cut off, can be tapped to read in full without changing the layout. */
export function FullName({ name, className = '' }: { name: string; className?: string }) {
  const [open, setOpen] = useState(false);
  const [truncated, setTruncated] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);

  // The measured span never changes with the result: measuring a node that the result swaps out
  // can flip forever (WebKit sizes a padded button differently from a padded span).
  useLayoutEffect(() => {
    const node = text.current;
    if (!node) return;
    const measure = () => {
      const cut = node.scrollWidth > node.clientWidth;
      setTruncated(cut);
      if (!cut) setOpen(false);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [name]);

  useEffect(() => {
    if (!open) return;
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [open]);

  return (
    <>
      <span
        ref={root}
        className={[
          'relative inline-block min-w-0 has-[:focus-visible]:outline-2 has-[:focus-visible]:-outline-offset-2 has-[:focus-visible]:outline-(--pg-focus-ring)',
          className,
        ].join(' ')}
      >
        <span ref={text} className="block truncate" aria-hidden={truncated || undefined}>
          {name}
        </span>
        {truncated ? (
          <button
            type="button"
            className="absolute inset-x-0 -inset-y-2 focus-visible:outline-none"
            aria-label={name}
            aria-expanded={open}
            onClick={(event) => {
              // WebKit does not focus a tapped button, and Escape is handled on the button.
              event.currentTarget.focus();
              setOpen(!open);
            }}
            onBlur={() => setOpen(false)}
            onKeyDown={(event) => {
              if (event.key !== 'Escape' || !open) return;
              // Keep this Escape from also clearing a half-built Challenge 24 answer.
              event.stopPropagation();
              setOpen(false);
            }}
          />
        ) : null}
      </span>
      {open
        ? createPortal(
            <div
              role="status"
              className="pointer-events-none fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-sm break-all rounded-xl border border-(--pg-border-strong) bg-(--pg-surface-1) p-3 text-center text-(--pg-text) shadow-lg"
            >
              {name}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
