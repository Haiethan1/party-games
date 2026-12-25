import { ChatButton } from './Chat.js';
import { useContext } from 'react';
import { ChatAvailableContext } from './Chat.js';
import { Link } from 'react-router-dom';
import { SparklesIcon } from '@party-games/ui-kit';
import { useState } from 'react';
import { getMuted, setMuted } from '../lib/sound.js';

export interface AppHeaderProps {
  /** Compact single-row bar for room and in-game screens; defaults to the hero header. */
  compact?: boolean;
  /** Optional subtitle shown below the hero title. */
  subtitle?: string;
}

const LINK_FOCUS_CLASSES =
  'rounded-[12px] transition-colors hover:text-[#ffcf4a] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a]';

/** Shared site header linking the "Party Games" title back to the home page. */
export function AppHeader({ compact = false, subtitle }: AppHeaderProps) {
  const [muted, setMutedState] = useState(getMuted);
  const chatAvailable = useContext(ChatAvailableContext);
  if (compact) {
    return (
      <header className="flex shrink-0 items-center">
        <Link
          to="/"
          className={`inline-flex min-h-[44px] items-center gap-2 px-1.5 -ml-1.5 font-display text-lg font-bold tracking-tight text-[#eef0ff] ${LINK_FOCUS_CLASSES}`}
        >
          <SparklesIcon size={18} className="shrink-0 text-[#ffcf4a]" />
          <span className={chatAvailable ? 'max-[399px]:sr-only' : undefined}>Party Games</span>
        </Link>
        <button
          type="button"
          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg focus-visible:outline-2 focus-visible:outline-[#ffcf4a]"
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
      <div className="inline-flex items-center justify-center sm:justify-start gap-2 text-[#ffcf4a]">
        <SparklesIcon size={20} />
        <span className="text-xs font-semibold uppercase tracking-[0.18em]">Cozy Game Night</span>
      </div>
      <h1 className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#eef0ff]">
        <Link to="/" className={`inline-flex min-h-[44px] items-center ${LINK_FOCUS_CLASSES}`}>
          Party Games
        </Link>
      </h1>
      {subtitle ? <p className="text-sm sm:text-base text-[#9aa3c7]">{subtitle}</p> : null}
    </header>
  );
}
