import { Badge, FullName, Timer } from '@party-games/ui-kit';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';

export function ThirteenHeader({
  room,
  view,
  playerMap,
  turnDeadline,
  isMyTurn,
  currentTurnName,
  isWide,
  docked,
  togglePanel,
}: {
  room: LobbyInfo;
  view: ThirteenView;
  playerMap: Map<string, LobbyInfo['players'][number]>;
  turnDeadline: number;
  isMyTurn: boolean;
  currentTurnName: string | null;
  isWide: boolean;
  docked: boolean;
  togglePanel: () => void;
}) {
  return (
    <div className="relative flex min-h-[44px] min-w-0 items-center justify-between gap-2">
      <div className="flex shrink-0 items-center gap-2">
        <Badge variant="default">13</Badge>
        <span className="font-sans text-xs font-medium tracking-wider text-(--pg-text-muted) tabular-nums">
          {room.code}
        </span>
      </div>
      {/* Centered: clear of the chat preview (left) and the undocked chat panel (right). */}
      {isWide ? (
        <button
          type="button"
          aria-expanded={docked}
          onClick={togglePanel}
          className="min-h-11 rounded-md border border-(--pg-overlay)/20 px-2 text-xs text-(--pg-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring)"
        >
          {docked ? 'Hide side panel' : 'Show side panel'}
        </button>
      ) : null}
      <div className="flex min-h-[44px] min-w-0 items-center gap-2">
        {!docked && room.players.some((player) => player.score !== undefined) ? (
          <details className="shrink-0">
            <summary className="flex min-h-[44px] min-w-[44px] cursor-pointer list-none items-center justify-center rounded-md border border-(--pg-overlay)/20 px-2 text-xs font-semibold text-(--pg-text) focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring) [&::-webkit-details-marker]:hidden">
              Points
            </summary>
            <ThirteenPoints
              view={view}
              playerMap={playerMap}
              className="absolute top-full right-0 z-50 w-60 max-w-full rounded-lg border border-(--pg-overlay)/20 bg-(--pg-surface-2) p-2 text-xs text-(--pg-text) shadow-lg"
            />
          </details>
        ) : null}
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
          variant="default"
          data-testid="thirteen-turn-indicator"
          className={`min-w-0 max-w-full ${isMyTurn ? 'pg-animate-score-bump' : ''}`}
        >
          {isMyTurn ? (
            <span>Your turn</span>
          ) : currentTurnName ? (
            <FullName name={`${currentTurnName}'s turn`} />
          ) : (
            <span>Round ending</span>
          )}
        </Badge>
      </div>
    </div>
  );
}

export function ThirteenPoints({
  view,
  playerMap,
  className,
}: {
  view: ThirteenView;
  playerMap: Map<string, LobbyInfo['players'][number]>;
  className: string;
}) {
  return (
    <div data-testid="thirteen-points" className={className}>
      <div className="font-semibold">Points</div>
      <ul>
        {view.players.map((id) => (
          <li key={id} className="flex min-w-0 items-center justify-between gap-3 py-0.5">
            <span className="flex min-w-0 items-center gap-1">
              {playerMap.get(id)?.avatar ? (
                <span aria-hidden="true" className="shrink-0">
                  {playerMap.get(id)?.avatar}
                </span>
              ) : null}
              <FullName name={playerMap.get(id)?.name ?? id} />
            </span>
            <span className="shrink-0 tabular-nums">{playerMap.get(id)?.score ?? '—'}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
