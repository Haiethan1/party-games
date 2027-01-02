import type { LobbyInfo } from '@party-games/platform';
import { Button, Panel } from '@party-games/ui-kit';

export interface GameOverActionsProps {
  room: LobbyInfo;
  playerId: string;
  onPlayAgain?: (() => void) | undefined;
  playingAgain?: boolean | undefined;
  playAgainError?: string | null | undefined;
  seatConfirmed?: boolean | undefined;
  onBackToHub: () => void;
}

/** Shared Play Again / Waiting / Back to Hub footer for game-over screens. */
export function GameOverActions({
  room,
  playerId,
  onPlayAgain,
  playingAgain = false,
  playAgainError = null,
  seatConfirmed = true,
  onBackToHub,
}: GameOverActionsProps) {
  const hostConnected = room.players.find((p) => p.id === room.host)?.connected ?? false;
  const canPlayAgain = playerId === room.host || !hostConnected;

  return (
    <div className="flex flex-col gap-3">
      {playAgainError ? (
        <p
          role="alert"
          className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger)/15 px-4 py-3 text-sm font-medium text-(--pg-danger-text)"
        >
          {playAgainError}
        </p>
      ) : null}

      {canPlayAgain ? (
        <Button
          variant="primary"
          size="lg"
          fullWidth
          disabled={!seatConfirmed}
          loading={playingAgain}
          onClick={onPlayAgain}
        >
          Play again
        </Button>
      ) : (
        <Panel variant="inset" className="text-center text-sm text-(--pg-text-muted)">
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
