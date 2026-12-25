import { ChatBubble } from './Chat.js';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import { Badge, Panel, PlayerChip, Scoreboard, TrophyIcon } from '@party-games/ui-kit';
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
    <div className="flex flex-col gap-4 pg-animate-fade-in">
      <Panel variant="elevated" className="flex flex-col items-center gap-3 text-center py-6">
        <div className="flex h-14 w-14 items-center justify-center rounded-full bg-[#ffcf4a]/15 border border-[#ffcf4a]/40 text-[#ffcf4a]">
          <TrophyIcon size={28} />
        </div>
        <Badge variant="accent">Game Over</Badge>
        <h1 className="font-display text-3xl sm:text-4xl font-bold text-[#eef0ff]">{headline}</h1>
        <p className="text-sm text-[#9aa3c7]">
          Completed {view.rounds} rounds in room {room.code}
        </p>
      </Panel>

      <Panel className="flex flex-col gap-3">
        <h2 className="font-display text-lg font-semibold text-[#eef0ff]">Final Standings</h2>
        <ol className="flex flex-col gap-2.5" data-testid="final-standings">
          {standings.map((player, index) => (
            <li
              key={player.id}
              className="flex items-center justify-between gap-3 rounded-[14px] bg-[#141726]/80 border border-white/10 px-3 py-2.5"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className={[
                    'flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-display text-sm font-bold',
                    index === 0 ? 'bg-[#ffcf4a] text-[#12141f]' : 'bg-[#242a45] text-[#eef0ff]',
                  ].join(' ')}
                >
                  #{index + 1}
                </span>
                <div className="relative min-w-0">
                  <ChatBubble playerId={player.id} />
                  <PlayerChip
                    name={player.name}
                    isHost={player.id === room.host}
                    connected={player.connected}
                    isSelf={player.id === playerId}
                    className="border-transparent bg-transparent px-0 py-0"
                  />
                </div>
              </div>
              <span className="font-display text-lg font-bold text-[#ffcf4a] tabular-nums shrink-0">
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
              score: player.score!,
              isSelf: player.id === playerId,
              connected: player.connected,
            }))}
        />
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
