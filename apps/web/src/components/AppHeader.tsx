import { ChatAvailableContext, ChatButton } from './Chat.js';
import { useContext, useState } from 'react';
import { applyTheme, loadTheme, saveTheme, themes, type Theme } from '../lib/settings.js';
import { Link } from 'react-router-dom';
import { SparklesIcon } from '@party-games/ui-kit';
import { getMuted, setMuted } from '../lib/sound.js';

export interface AppHeaderProps {
  /** Compact single-row bar for room and in-game screens; defaults to the hero header. */
  compact?: boolean;
  /** Optional subtitle shown below the hero title. */
  subtitle?: string;
}

const LINK_FOCUS_CLASSES =
  'rounded-[12px] transition-colors hover:text-(--pg-accent-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

/** Shared site header linking the "Party Games" title back to the home page. */
export function AppHeader({ compact = false, subtitle }: AppHeaderProps) {
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const picker = (
    <label
      className={`inline-flex min-w-0 items-center gap-1 text-xs text-text-muted ${compact ? '' : 'self-center sm:self-start'}`}
    >
      <span className="sr-only">Theme</span>
      <select
        aria-label="Theme"
        value={theme}
        onChange={(event) => {
          const next = event.target.value as Theme;
          setTheme(next);
          saveTheme(next);
          applyTheme(next);
        }}
        className="min-h-[44px] max-w-[110px] rounded-[10px] border border-[var(--pg-border-strong)] bg-surface px-2 text-text"
      >
        {themes.map((value) => (
          <option key={value} value={value}>
            {value === 'warm-dark' ? 'Warm dark' : value[0]!.toUpperCase() + value.slice(1)}
          </option>
        ))}
      </select>
    </label>
  );
  const [muted, setMutedState] = useState(getMuted);
  const chatAvailable = useContext(ChatAvailableContext);
  if (compact) {
    return (
      <header className="flex shrink-0 items-center justify-between gap-2">
        <Link
          to="/"
          className={`inline-flex min-h-[44px] items-center gap-2 px-1.5 -ml-1.5 font-display text-lg font-bold tracking-tight text-(--pg-text) ${LINK_FOCUS_CLASSES}`}
        >
          <SparklesIcon size={18} className="shrink-0 text-(--pg-accent-text)" />
          <span className={chatAvailable ? 'max-[399px]:sr-only' : 'max-[359px]:sr-only'}>
            Party Games
          </span>
        </Link>
        {picker}
        <button
          type="button"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)"
          aria-label="Mute sound"
          aria-pressed={muted}
          onClick={() => {
            setMuted(!muted);
            setMutedState(!muted);
          }}
        >
          <span aria-hidden="true">{muted ? '🔇' : '🔊'}</span>
        </button>
        <ChatButton />
      </header>
    );
  }

  return (
    <header className="flex flex-col gap-2 text-center sm:text-left">
      <div className="inline-flex items-center justify-center sm:justify-start gap-2 text-(--pg-accent-text)">
        <SparklesIcon size={20} />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">Cozy Game Night</span>
      </div>
      <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-(--pg-text)">
        <Link to="/" className={`inline-flex min-h-[44px] items-center ${LINK_FOCUS_CLASSES}`}>
          Party Games
        </Link>
      </h1>
      {picker}
      {subtitle ? <p className="text-sm sm:text-base text-(--pg-text-muted)">{subtitle}</p> : null}
    </header>
  );
}
