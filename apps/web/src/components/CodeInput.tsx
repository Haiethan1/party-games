import { useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';

export interface CodeInputProps {
  value: string;
  onChange: (next: string) => void;
  error?: string | undefined;
  disabled?: boolean;
}

const CODE_LENGTH = 4;

function sanitizeChars(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z]/g, '');
}

/** Four-letter uppercase room code input with auto-advance and paste support. */
export function CodeInput({ value, onChange, error, disabled = false }: CodeInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const normalized = sanitizeChars(value).slice(0, CODE_LENGTH);
  const [slots, setSlots] = useState<string[]>(() =>
    Array.from({ length: CODE_LENGTH }, (_, i) => normalized[i] ?? ''),
  );
  const chars =
    slots.join('') === normalized
      ? slots
      : Array.from({ length: CODE_LENGTH }, (_, i) => normalized[i] ?? '');

  const updateSlots = (next: string[]) => {
    setSlots(next);
    onChange(next.join(''));
  };

  const setCharAt = (index: number, char: string) => {
    const next = [...chars];
    next[index] = char;
    updateSlots(next);
  };

  const handleChange = (index: number, raw: string) => {
    const cleaned = sanitizeChars(raw);
    if (cleaned.length > 1) {
      // Handle multi-char paste or autocomplete into single slot
      const merged = [...chars];
      for (let offset = 0; offset < cleaned.length && index + offset < CODE_LENGTH; offset++) {
        merged[index + offset] = cleaned[offset] ?? '';
      }
      updateSlots(merged);
      const nextFocus = Math.min(CODE_LENGTH - 1, index + cleaned.length);
      refs.current[nextFocus]?.focus();
      return;
    }

    const ch = cleaned.slice(-1);
    setCharAt(index, ch);
    if (ch && index < CODE_LENGTH - 1) {
      refs.current[index + 1]?.focus();
    }
  };

  const handleKeyDown = (index: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace') {
      if (chars[index]) {
        e.preventDefault();
        setCharAt(index, '');
      } else if (index > 0) {
        e.preventDefault();
        setCharAt(index - 1, '');
        refs.current[index - 1]?.focus();
      }
    } else if (e.key === 'ArrowLeft' && index > 0) {
      e.preventDefault();
      refs.current[index - 1]?.focus();
    } else if (e.key === 'ArrowRight' && index < CODE_LENGTH - 1) {
      e.preventDefault();
      refs.current[index + 1]?.focus();
    }
  };

  const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
    const text = sanitizeChars(e.clipboardData.getData('text')).slice(0, CODE_LENGTH);
    if (!text) {
      return;
    }
    e.preventDefault();
    updateSlots(Array.from({ length: CODE_LENGTH }, (_, i) => text[i] ?? ''));
    const focusIdx = Math.min(CODE_LENGTH - 1, text.length);
    refs.current[focusIdx]?.focus();
  };

  return (
    <div className="flex flex-col gap-1.5">
      <span id="room-code-label" className="text-sm font-medium text-(--pg-text)">
        Room code
      </span>
      <div
        role="group"
        aria-labelledby="room-code-label"
        className="flex w-full min-w-0 items-center justify-start gap-2 sm:gap-2.5"
      >
        {chars.map((ch, i) => (
          <input
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="text"
            inputMode="text"
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            maxLength={4}
            disabled={disabled}
            value={ch}
            aria-label={`Room code character ${i + 1}`}
            aria-invalid={error ? true : undefined}
            onChange={(e) => handleChange(i, e.target.value)}
            onKeyDown={(e) => handleKeyDown(i, e)}
            onPaste={handlePaste}
            onFocus={(e) => e.currentTarget.select()}
            className={[
              'h-12 min-w-0 flex-1 max-w-12 sm:h-13 sm:max-w-13 rounded-[14px] border bg-(--pg-inset)',
              'text-center font-display text-2xl font-bold uppercase tracking-wider text-(--pg-text)',
              'transition-colors duration-150',
              'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)',
              error
                ? 'border-(--pg-danger)'
                : ch
                  ? 'border-(--pg-primary)/70 bg-(--pg-surface-1)'
                  : 'border-(--pg-overlay)/15 hover:border-(--pg-overlay)/25',
            ].join(' ')}
          />
        ))}
      </div>
      {error ? (
        <p role="alert" className="text-xs font-medium text-(--pg-danger-text-strong)">
          {error}
        </p>
      ) : null}
    </div>
  );
}
