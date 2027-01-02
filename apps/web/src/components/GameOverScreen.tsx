import { ChatBubble } from './Chat.js';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import { Badge, Panel, PlayerChip, Scoreboard, TrophyIcon } from '@party-games/ui-kit';
import { LastRoundResult } from './Challenge24Screen.js';
import { GameOverActions } from './GameOverActions.js';

export interface GameOverScreenProps {
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean;
  view: Challenge24View;
  onPlayAgain?: (() => void) | undefined;
  playingAgain?: boolean | undefined;
  playAgainError?: string | null | undefined;
  onBackToHub: () => void;
}

/** Final standings screen shown after all rounds of Challenge 24 finish. */
export function GameOverScreen({
  room,
  playerId,
  spectating,
  view,
  onPlayAgain,
  playingAgain,
  playAgainError,
  onBackToHub,
}: GameOverScreenProps) {
  const standings = [...room.players]
    .map((p) => ({
      ...p,
      score: view.wins[p.id] ?? 0,
    }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  const topScore = standings[0]?.score ?? 0;
  const leaders = standings.filter((p) => p.score === topScore);
  const headline =
    leaders.length === 1
      ? `${leaders[0]!.name} wins!`
      : leaders.length > 1
        ? `Tie: ${leaders.map((p) => p.name).join(' & ')}`
        : 'Match complete';

  return (
    <div className="flex flex-col gap-4 lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-6 pg-animate-fade-in">
      <div className="lg:col-start-1 lg:row-start-1">
        <Panel variant="elevated" className="flex flex-col items-center gap-3 py-6 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-full border border-(--pg-border) bg-(--pg-surface-2) text-(--pg-text)">
            <TrophyIcon size={24} />
          </div>
          <Badge variant="default">Game Over</Badge>
          <h1 className="font-display text-3xl sm:text-4xl font-bold text-(--pg-text) max-w-full [overflow-wrap:anywhere]">
            {headline}
          </h1>
          <p className="text-sm text-(--pg-text-muted) tabular-nums">
            Completed {view.rounds} rounds in room {room.code}
          </p>
          <LastRoundResult view={view} players={room.players} playerId={playerId} />
        </Panel>
      </div>

      <div className="flex flex-col gap-4 lg:col-start-2 lg:row-start-1 lg:row-span-2">
        <Panel className="flex flex-col gap-3">
          <h2 className="font-display text-lg font-semibold text-(--pg-text)">Final Standings</h2>
          <ol className="flex flex-col divide-y divide-(--pg-border)" data-testid="final-standings">
            {standings.map((player, index) => (
              <li
                key={player.id}
                className={[
                  'flex items-center justify-between gap-3 py-2.5',
                  player.id === playerId ? 'rounded-[8px] bg-(--pg-primary-soft) -mx-2 px-2' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={[
                      'flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-sans text-xs font-semibold tabular-nums',
                      index === 0
                        ? 'bg-(--pg-surface-2) text-(--pg-text)'
                        : 'text-(--pg-text-muted)',
                    ].join(' ')}
                  >
                    #{index + 1}
                  </span>
                  <div className="relative min-w-0">
                    <ChatBubble playerId={player.id} />
                    <PlayerChip
                      name={player.name}
                      avatar={player.avatar}
                      isHost={player.id === room.host}
                      connected={player.connected}
                      isSelf={player.id === playerId}
                      className="border-transparent bg-transparent px-0 py-0"
                    />
                  </div>
                </div>
                <span className="font-sans text-base font-bold text-(--pg-text) tabular-nums shrink-0">
                  {player.score} {player.score === 1 ? 'win' : 'wins'}
                </span>
              </li>
            ))}
          </ol>
        </Panel>

        {room.players.some((player) => player.score !== undefined) ? (
          <Scoreboard
            title="Point stacks"
            entries={room.players
              .filter((player) => player.score !== undefined)
              .map((player) => ({
                id: player.id,
                name: player.name,
                avatar: player.avatar,
                score: player.score!,
                isSelf: player.id === playerId,
                connected: player.connected,
              }))}
          />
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
