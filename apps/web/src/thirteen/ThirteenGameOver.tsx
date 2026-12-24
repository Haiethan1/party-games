import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import { Badge, Panel, Scoreboard, TrophyIcon, type ScoreboardEntry } from '@party-games/ui-kit';
import { GameOverActions } from '../components/GameOverActions.js';
import { formatInstantWinReason } from './logic.js';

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

      {view.transfers.length > 0 ? (
        <Panel className="flex flex-col gap-2">
          <h2 className="font-display text-base font-semibold text-[#eef0ff]">Breaker Bonuses</h2>
          <ul className="flex flex-col gap-1 text-xs sm:text-sm text-[#9aa3c7]">
            {view.transfers.map((transfer, idx) => (
              <li key={`${transfer.from}-${transfer.to}-${idx}`}>
                {playerMap.get(transfer.to)?.name ?? transfer.to} broke{' '}
                {playerMap.get(transfer.from)?.name ?? transfer.from} (+{transfer.amount} pts)
              </li>
            ))}
          </ul>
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
