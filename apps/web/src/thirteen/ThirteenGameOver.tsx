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
        <span className="break-words text-[#eef0ff]">{nameOf(entry.player)} played</span>
        <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
          {cards.map((card) => (
            <span
              key={card.id}
              role="img"
              aria-label={formatCardLabel(card)}
              data-card-id={card.id}
              className={[
                'inline-flex items-center gap-0.5 rounded-[5px] border border-[#d5daeb] bg-[#ffffff] px-1.5 py-0.5 font-display text-xs font-bold leading-none shadow-xs',
                isRedSuit(card.suit) ? 'text-[#c91f3b]' : 'text-[#161a2e]',
              ].join(' ')}
            >
              <span aria-hidden="true">{card.rank}</span>
              <SuitIcon suit={card.suit} size={11} />
            </span>
          ))}
        </span>
        {entry.chop ? <Badge variant="danger">Chop</Badge> : null}
        {entry.transfer ? (
          <span className="break-words text-xs font-medium text-[#ffcf4a]">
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
      name: `${player?.name ?? id}${isKo ? ' (KO)' : ''}`,
      score: player?.score ?? delta,
      delta,
      isSelf: id === playerId,
      connected: player?.connected ?? true,
    };
  });

  return (
    <div data-testid="thirteen-game-over" className="flex flex-col gap-4 pg-animate-fade-in">
      <Panel variant="elevated" className="flex flex-col items-center gap-3 py-6 text-center">
        <div className="flex h-14 w-14 items-center justify-center rounded-full border border-[#ffcf4a]/40 bg-[#ffcf4a]/15 text-[#ffcf4a]">
          <TrophyIcon size={28} />
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <Badge variant="accent">Game Over</Badge>
          {isInstantWin ? <Badge variant="success">Instant Win</Badge> : null}
          {view.knockedOut.length > 0 ? <Badge variant="danger">Knock-out</Badge> : null}
        </div>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#eef0ff]">
          {isInstantWin
            ? `${winnerName} ${instantWins.length > 1 ? 'win' : 'wins'} immediately!`
            : `${winnerName} wins!`}
        </h1>
        {isInstantWin ? (
          <p data-testid="thirteen-instant-win-summary" className="text-sm text-[#5de6af]">
            Dealt {instantWins.map(([, reason]) => formatInstantWinReason(reason)).join(' and ')} in
            room {room.code}
          </p>
        ) : (
          <p className="text-sm text-[#9aa3c7]">Hand complete in room {room.code}</p>
        )}
        {koNames.length > 0 ? (
          <p
            data-testid="thirteen-ko-summary"
            className="rounded-[12px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3.5 py-2 text-xs sm:text-sm font-medium text-[#ff9ead]"
          >
            Knock-out: {koNames.join(', ')} did not play a card (pays the knock-out amount plus held
            2s)
          </p>
        ) : null}
      </Panel>

      <Scoreboard title="Rankings and point stacks" entries={entries} sortByScore={false} />

      {view.history.length > 0 ? (
        <Panel data-testid="thirteen-round-history" className="min-w-0">
          <details className="group min-w-0">
            <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-md font-display text-base font-semibold text-[#eef0ff] select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ffcf4a] [&::-webkit-details-marker]:hidden">
              <span className="flex items-center gap-2 min-w-0">
                <ChevronRightIcon
                  size={16}
                  className="shrink-0 text-[#9aa3c7] transition-transform duration-150 group-open:rotate-90"
                />
                <span>Round History</span>
              </span>
              <span className="shrink-0 text-xs font-normal text-[#9aa3c7]">
                {view.history.length} {view.history.length === 1 ? 'move' : 'moves'}
              </span>
            </summary>
            <ol
              tabIndex={0}
              aria-label="Moves in order"
              className="mt-3 max-h-72 list-decimal space-y-2 overflow-y-auto overflow-x-hidden pl-10 pr-1 text-xs sm:text-sm text-[#9aa3c7] marker:font-mono marker:text-xs marker:text-[#9aa3c7]"
            >
              {view.history.map((entry, idx) => (
                <HistoryRow key={idx} entry={entry} nameOf={nameOf} />
              ))}
            </ol>
          </details>
        </Panel>
      ) : null}

      {!spectating && (
        <GameOverActions
          room={room}
          playerId={playerId}
          onPlayAgain={onPlayAgain}
          playingAgain={playingAgain}
          playAgainError={playAgainError}
          onBackToHub={onBackToHub}
        />
      )}
    </div>
  );
}
