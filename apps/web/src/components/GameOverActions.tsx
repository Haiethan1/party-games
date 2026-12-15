import type { LobbyInfo } from '@party-games/platform';
import { Button, Panel } from '@party-games/ui-kit';

export interface GameOverActionsProps {
  room: LobbyInfo;
  playerId: string;
  onPlayAgain?: (() => void) | undefined;
  playingAgain?: boolean | undefined;
  playAgainError?: string | null | undefined;
  onBackToHub: () => void;
}

/** Shared Play Again / Waiting / Back to Hub footer for game-over screens. */
export function GameOverActions({
  room,
  playerId,
  onPlayAgain,
  playingAgain = false,
  playAgainError = null,
  onBackToHub,
}: GameOverActionsProps) {
  const hostConnected = room.players.find((p) => p.id === room.host)?.connected ?? false;
  const canPlayAgain = playerId === room.host || !hostConnected;

  return (
    <div className="flex flex-col gap-3">
      {playAgainError ? (
        <p
          role="alert"
          className="rounded-[14px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-4 py-3 text-sm font-medium text-[#ff9ead]"
        >
          {playAgainError}
        </p>
      ) : null}

      {canPlayAgain ? (
        <Button variant="primary" size="lg" fullWidth loading={playingAgain} onClick={onPlayAgain}>
          Play again
        </Button>
      ) : (
        <Panel variant="inset" className="text-center text-sm text-[#9aa3c7]">
          Waiting for the host...
        </Panel>
      )}

      <Button
        variant={canPlayAgain ? 'secondary' : 'primary'}
        size="lg"
        fullWidth
        onClick={onBackToHub}
      >
        Back to Hub
      </Button>
    </div>
  );
}
