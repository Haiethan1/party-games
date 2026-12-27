import { Badge, Timer } from '@party-games/ui-kit';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';

export function ThirteenHeader({
  room,
  version,
  view,
  playerMap,
  turnDeadline,
  isMyTurn,
  currentTurnName,
}: {
  room: LobbyInfo;
  version: number;
  view: ThirteenView;
  playerMap: Map<string, LobbyInfo['players'][number]>;
  turnDeadline: number;
  isMyTurn: boolean;
  currentTurnName: string | null;
}) {
  return (
    <div className="flex min-h-[44px] items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <Badge variant="primary">13</Badge>
        <span className="text-xs font-medium tracking-wider text-(--pg-text-muted)">
          {room.code}
        </span>
        <span className="text-xs text-(--pg-text-muted) tabular-nums">v{version}</span>
      </div>
      <div className="flex min-h-[44px] items-center gap-2">
        {room.turnMs ? (
          <div className="flex h-[44px] w-[44px] shrink-0 items-center justify-center">
            {room.turnLeftMs !== undefined &&
            view.currentTurn &&
            !playerMap.get(view.currentTurn)?.isBot ? (
              <Timer
                deadlineMs={turnDeadline}
                durationMs={Math.max(room.turnMs, room.turnLeftMs)}
                size={44}
                data-testid="thirteen-turn-timer"
              />
            ) : null}
          </div>
        ) : null}
        <Badge
          variant={isMyTurn ? 'accent' : 'default'}
          data-testid="thirteen-turn-indicator"
          className={isMyTurn ? 'pg-animate-score-bump' : undefined}
        >
          {isMyTurn ? 'Your turn' : currentTurnName ? `${currentTurnName}'s turn` : 'Round ending'}
        </Badge>
      </div>
    </div>
  );
}
