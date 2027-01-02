import { useMediaQuery } from '../thirteen/useMediaQuery.js';
import { ChatAvailableContext, ChatButton } from './Chat.js';
import { useContext, useState } from 'react';
import { applyTheme, loadTheme, saveTheme, themes, type Theme } from '../lib/settings.js';
import { Link } from 'react-router-dom';
import { SparklesIcon, VolumeIcon, VolumeMuteIcon } from '@party-games/ui-kit';
import { getMuted, setMuted } from '../lib/sound.js';

export interface AppHeaderProps {
  /** Compact single-row bar for room and in-game screens; defaults to the hero header. */
  compact?: boolean;
  gameUtilitiesMenu?: 'left' | 'right' | undefined;
  /** Optional subtitle shown below the hero title. */
  subtitle?: string;
}

const LINK_FOCUS_CLASSES =
  'rounded-[12px] transition-colors hover:text-(--pg-primary-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

/** Shared site header linking the "Party Games" title back to the home page. */
export function AppHeader({ compact = false, subtitle, gameUtilitiesMenu }: AppHeaderProps) {
  const compactUtilities = useMediaQuery('(max-width: 639px), (max-height: 760px)');
  const [theme, setTheme] = useState<Theme>(loadTheme);
  const picker = (
    <label className="inline-flex min-w-0 shrink-0 items-center text-xs text-text-muted">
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
        className="min-h-[44px] max-w-[110px] rounded-[10px] border border-[var(--pg-border-strong)] bg-surface px-2 text-text focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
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
  const muteButton = (
    <button
      type="button"
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-(--pg-text) hover:bg-(--pg-overlay)/8 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
      aria-label="Mute sound"
      aria-pressed={muted}
      onClick={() => {
        setMuted(!muted);
        setMutedState(!muted);
      }}
    >
      {muted ? <VolumeMuteIcon size={18} /> : <VolumeIcon size={18} />}
    </button>
  );
  const chatAvailable = useContext(ChatAvailableContext);
  if (compact) {
    return (
      <header className="flex shrink-0 items-center justify-between gap-2">
        <Link
          to="/"
          className={`inline-flex min-h-[44px] shrink-0 items-center gap-2 px-1.5 -ml-1.5 font-display text-lg font-bold tracking-tight text-(--pg-text) ${LINK_FOCUS_CLASSES}`}
        >
          <SparklesIcon size={18} className="shrink-0 text-(--pg-primary-text)" />
          <span className={chatAvailable ? 'max-[399px]:sr-only' : 'max-[359px]:sr-only'}>
            Party Games
          </span>
        </Link>
        <div className="flex shrink-0 items-center gap-2">
          {gameUtilitiesMenu && compactUtilities ? (
            <details className="relative">
              <summary className="flex min-h-11 cursor-pointer items-center rounded-lg px-2 text-sm text-(--pg-text) focus-visible:outline-2 focus-visible:outline-(--pg-focus-ring)">
                Menu
              </summary>
              <div
                className={`absolute ${gameUtilitiesMenu === 'right' ? 'right-0' : 'left-0'} z-50 flex items-center gap-2 rounded-lg border border-(--pg-border) bg-(--pg-surface-1) p-2`}
              >
                {picker}
                {muteButton}
              </div>
            </details>
          ) : (
            <>
              {picker}
              {muteButton}
            </>
          )}
          <ChatButton />
        </div>
      </header>
    );
  }

  return (
    <header className="flex flex-col gap-1.5 text-left">
      <div className="flex items-center justify-between gap-3">
        <div className="inline-flex min-w-0 items-center gap-1.5 text-(--pg-text-muted)">
          <SparklesIcon size={16} className="shrink-0" />
          <span className="truncate text-xs font-medium">Cozy game night</span>
        </div>
        {picker}
      </div>
      <h1 className="font-display text-3xl sm:text-4xl lg:text-5xl font-bold tracking-tight text-(--pg-text)">
        <Link to="/" className={`inline-flex min-h-[44px] items-center ${LINK_FOCUS_CLASSES}`}>
          Party Games
        </Link>
      </h1>
      {subtitle ? (
        <p className="max-w-2xl text-sm sm:text-base text-(--pg-text-muted)">{subtitle}</p>
      ) : null}
    </header>
  );
}
