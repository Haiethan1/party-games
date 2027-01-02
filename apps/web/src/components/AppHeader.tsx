import { useContext } from 'react';
import { Link } from 'react-router-dom';
import { SparklesIcon } from '@party-games/ui-kit';
import { ChatAvailableContext, ChatButton } from './Chat.js';
import { Preferences } from './Preferences.js';

export interface AppHeaderProps {
  /** Compact single-row bar for room and in-game screens; defaults to the hero header. */
  compact?: boolean;
  /** Optional subtitle shown below the hero title. */
  subtitle?: string;
}

const LINK_FOCUS_CLASSES =
  'rounded-[12px] transition-colors hover:text-(--pg-primary-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)';

/** Shared site header linking the "Party Games" title back to the home page. */
export function AppHeader({ compact = false, subtitle }: AppHeaderProps) {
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
          <Preferences />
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
        <Preferences />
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
