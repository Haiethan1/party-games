import { ChatBubble } from '../components/Chat.js';
import type { LobbyInfo } from '@party-games/platform';
import type { HistoryEntry, ThirteenView } from '@party-games/thirteen';
import {
  Badge,
  ChevronRightIcon,
  Panel,
  Scoreboard,
  SuitIcon,
  TrophyIcon,
  formatCardLabel,
  isRedSuit,
  type ScoreboardEntry,
} from '@party-games/ui-kit';
import { GameOverActions } from '../components/GameOverActions.js';
import { formatInstantWinReason, toPlayingCards } from './logic.js';

export interface ThirteenGameOverProps {
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean;
  view: ThirteenView;
  onPlayAgain?: (() => void) | undefined;
  playingAgain?: boolean | undefined;
  playAgainError?: string | null | undefined;
  onBackToHub: () => void;
}

/** Single chronological entry in the post-game Round History list. */
function HistoryRow({ entry, nameOf }: { entry: HistoryEntry; nameOf: (id: string) => string }) {
  if (entry.type === 'pass') {
    return (
      <li className="min-w-0 pl-1 break-words">
        <span>{nameOf(entry.player)} passed</span>
      </li>
    );
  }

  const cards = toPlayingCards(entry.cards);
  return (
    <li className="min-w-0 pl-1">
      <div className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
        <span className="break-words text-(--pg-text)">{nameOf(entry.player)} played</span>
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
          {cards.map((card) => (
            <span
              key={card.id}
              role="img"
              aria-label={formatCardLabel(card)}
              data-card-id={card.id}
              className={[
                'inline-flex items-center gap-0.5 rounded-[5px] border border-(--pg-card-border) bg-(--pg-card-face) px-1.5 py-0.5 font-sans text-xs font-bold leading-none tabular-nums shadow-xs',
                isRedSuit(card.suit) ? 'text-(--pg-card-red)' : 'text-(--pg-card-ink)',
              ].join(' ')}
            >
              <span aria-hidden="true">{card.rank}</span>
              <SuitIcon suit={card.suit} size={11} />
            </span>
          ))}
        </span>
        {entry.chop ? <Badge variant="danger">Chop</Badge> : null}
        {entry.transfer ? (
          <span className="break-words text-xs font-medium text-(--pg-accent-text)">
            {nameOf(entry.transfer.from)} pays {nameOf(entry.transfer.to)} {entry.transfer.amount}{' '}
            pts
          </span>
        ) : null}
      </div>
    </li>
  );
}

/** Final standings screen for Thirteen displaying ranks, instant-win/knock-out callouts, and settle point deltas. */
export function ThirteenGameOver({
  room,
  playerId,
  spectating,
  view,
  onPlayAgain,
  playingAgain,
  playAgainError,
  onBackToHub,
}: ThirteenGameOverProps) {
  const playerMap = new Map(room.players.map((p) => [p.id, p]));
  const rankings = view.rankings ?? [...view.finishedOrder, ...view.knockedOut];
  const deltas = view.pointDeltas ?? {};

  const nameOf = (id: string) => playerMap.get(id)?.name ?? id;
  const instantWins = Object.entries(view.instantWins);
  const isInstantWin = instantWins.length > 0;
  const winnerName = isInstantWin
    ? instantWins.map(([id]) => nameOf(id)).join(' and ')
    : nameOf(rankings[0] ?? view.players[0] ?? '');
  const koSet = new Set(view.knockedOut);
  const koNames = view.knockedOut.map((id) => playerMap.get(id)?.name ?? id);

  const entries: ScoreboardEntry[] = rankings.map((id) => {
    const player = playerMap.get(id);
    const delta = deltas[id] ?? 0;
    const isKo = koSet.has(id);
    return {
      id,
      nameOverlay: <ChatBubble playerId={id} />,
      avatar: player?.avatar,
      name: `${player?.name ?? id}${isKo ? ' (KO)' : ''}`,
      score: player?.score ?? delta,
      delta,
      isSelf: id === playerId,
      connected: player?.connected ?? true,
    };
  });

  return (
    <div
      data-testid="thirteen-game-over"
      className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-6 pg-animate-fade-in"
    >
      <div className="lg:col-start-1 lg:row-start-1">
        <Panel variant="elevated" className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-(--pg-border) bg-(--pg-surface-2) text-(--pg-text)">
            <TrophyIcon size={24} />
          </div>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <Badge variant="default">Game Over</Badge>
            {isInstantWin ? <Badge variant="success">Instant Win</Badge> : null}
            {view.knockedOut.length > 0 ? <Badge variant="danger">Knock-out</Badge> : null}
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-(--pg-text) max-w-full [overflow-wrap:anywhere]">
            {isInstantWin
              ? `${winnerName} ${instantWins.length > 1 ? 'win' : 'wins'} immediately!`
              : `${winnerName} wins!`}
          </h1>
          {isInstantWin ? (
            <p
              data-testid="thirteen-instant-win-summary"
              className="text-sm text-(--pg-success-text-bright)"
            >
              Dealt {instantWins.map(([, reason]) => formatInstantWinReason(reason)).join(' and ')}{' '}
              in room {room.code}
            </p>
          ) : (
            <p className="text-sm text-(--pg-text-muted) tabular-nums">
              Hand complete in room {room.code}
            </p>
          )}
          {koNames.length > 0 ? (
            <p
              data-testid="thirteen-ko-summary"
              className="rounded-[12px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-3.5 py-2 text-xs sm:text-sm font-medium text-(--pg-danger-text) [overflow-wrap:anywhere]"
            >
              Knock-out: {koNames.join(', ')} did not play a card (pays the knock-out amount plus
              held 2s)
            </p>
          ) : null}
        </Panel>
      </div>

      <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1 lg:row-span-2">
        <Scoreboard title="Rankings and point stacks" entries={entries} sortByScore={false} />

        {view.history.length > 0 ? (
          <Panel data-testid="thirteen-round-history" className="min-w-0">
            <details className="group min-w-0">
              <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md font-sans text-base font-semibold text-(--pg-text) select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring) [&::-webkit-details-marker]:hidden">
                <span className="flex items-center gap-2 min-w-0">
                  <ChevronRightIcon
                    size={16}
                    className="shrink-0 text-(--pg-text-muted) transition-transform duration-150 group-open:rotate-90"
                  />
                  <span>Round History</span>
                </span>
                <span className="shrink-0 text-xs font-normal text-(--pg-text-muted) tabular-nums">
                  {view.history.length} {view.history.length === 1 ? 'move' : 'moves'}
                </span>
              </summary>
              <ol
                tabIndex={0}
                aria-label="Moves in order"
                className="mt-3 max-h-72 list-decimal space-y-2 overflow-y-auto overflow-x-hidden pl-10 pr-1 text-xs sm:text-sm text-(--pg-text-muted) marker:font-mono marker:text-xs marker:text-(--pg-text-muted)"
              >
                {view.history.map((entry, idx) => (
                  <HistoryRow key={idx} entry={entry} nameOf={nameOf} />
                ))}
              </ol>
            </details>
          </Panel>
        ) : null}
      </div>

      {/* After the results in the DOM, so phones read and tab through the rankings first. */}
      {!spectating && (
        <div className="lg:col-start-1 lg:row-start-2">
          <GameOverActions
            room={room}
            playerId={playerId}
            onPlayAgain={onPlayAgain}
            playingAgain={playingAgain}
            playAgainError={playAgainError}
            onBackToHub={onBackToHub}
          />
        </div>
      )}
    </div>
  );
}
