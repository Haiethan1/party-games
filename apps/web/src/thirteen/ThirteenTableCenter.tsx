import type { CSSProperties, RefObject } from 'react';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenView } from '@party-games/thirteen';
import { Badge, Card, FullName, type PlayingCard } from '@party-games/ui-kit';
import { OlderPlays, PileInspector } from './ThirteenPile.js';
import { explainTableState, formatComboName, toPlayingCards } from './logic.js';

const LAST_PLAY_CARD_WIDTH = 50;

function playStep(count: number, width: number): number {
  if (count <= 1) return LAST_PLAY_CARD_WIDTH;
  const desired = count <= 5 ? 56 : count <= 7 ? 36 : 26;
  return Math.min(
    desired,
    Math.floor((Math.max(LAST_PLAY_CARD_WIDTH, width) - LAST_PLAY_CARD_WIDTH) / (count - 1)),
  );
}

export function ThirteenTableCenter({
  endingPlay,
  clearEndingPlay,
  tableRef,
  playRef,
  view,
  selfId,
  lastPlayPlayerName,
  lastPlayCards,
  lastPlayKey,
  tableWidth,
  errorReason,
  selfKnockedOut,
  selfRank,
  latestTransfer,
  playerMap,
  canNudge = false,
  nudgePending = false,
  nudged = false,
  onNudge,
}: {
  endingPlay: ThirteenView['lastPlay'];
  clearEndingPlay: () => void;
  tableRef: RefObject<HTMLDivElement | null>;
  playRef: RefObject<HTMLDivElement | null>;
  view: ThirteenView;
  selfId: string | null;
  lastPlayPlayerName: string | null;
  lastPlayCards: PlayingCard[];
  lastPlayKey: string;
  tableWidth: number | null;
  errorReason: string | null;
  selfKnockedOut: boolean;
  selfRank: number | undefined;
  latestTransfer: ThirteenView['transfers'][number] | undefined;
  playerMap: Map<string, LobbyInfo['players'][number]>;
  canNudge?: boolean;
  nudgePending?: boolean;
  nudged?: boolean;
  onNudge?: () => void;
}) {
  const explanation = explainTableState(
    view,
    new Map([...playerMap].map(([id, player]) => [id, player.name])),
    selfId,
  );

  const currentTurnName = view.currentTurn ? playerMap.get(view.currentTurn)?.name : undefined;

  const lastPlayCount = lastPlayCards.length;
  const hasOlderPlays = view.earlierPlays.length > 0 || view.pile.length > 1;
  const reserve = hasOlderPlays ? (lastPlayCount >= 8 ? 16 : 48) : 0;
  const usableLastPlayWidth = (tableWidth ?? 292) - reserve;
  const lastPlayStep = playStep(lastPlayCount, usableLastPlayWidth);
  const endingPlayStep = playStep(endingPlay?.cards.length ?? 0, tableWidth ?? 292);

  return (
    <div
      ref={tableRef}
      data-testid="thirteen-table"
      className="flex w-full min-w-0 flex-col items-center gap-1.5 text-center"
    >
      <div className="relative flex min-h-[100px] w-full min-w-0 flex-col items-center justify-center gap-0.5">
        <div
          data-testid="thirteen-played-line"
          className="flex h-[22px] w-full min-w-0 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap text-xs sm:text-sm"
        >
          {view.lastPlay ? (
            <>
              <FullName
                name={lastPlayPlayerName ?? ''}
                className="font-semibold text-(--pg-text)"
              />
              <span className="shrink-0 text-(--pg-success-text-pale)">played</span>
              <Badge variant="primary" className="shrink-0">
                {formatComboName(view.lastPlay.comboKind, view.lastPlay.length)}
              </Badge>
            </>
          ) : null}
        </div>

        <div ref={playRef} className="relative h-[80px] w-full min-w-0">
          <OlderPlays
            view={view}
            reserve={reserve}
            endingPlay={endingPlay}
            activeWidth={
              view.lastPlay
                ? LAST_PLAY_CARD_WIDTH + Math.max(0, lastPlayCount - 1) * lastPlayStep
                : 0
            }
          />
          {view.lastPlay ? (
            <div
              data-testid="thirteen-last-play"
              className="pointer-events-none relative flex h-[80px] w-full min-w-0 items-center justify-center py-1"
              style={{ paddingLeft: reserve }}
            >
              {lastPlayCards.map((card, index) => (
                <Card
                  key={`${lastPlayKey}-${card.id}`}
                  card={card}
                  size="sm"
                  interactive={false}
                  className="pointer-events-auto pg-animate-play-to-center"
                  style={
                    {
                      zIndex: index + 1,
                      marginLeft:
                        index === 0 ? undefined : `${lastPlayStep - LAST_PLAY_CARD_WIDTH}px`,
                      animationDelay: `${Math.min(index, 6) * 24}ms`,
                    } as CSSProperties
                  }
                />
              ))}
            </div>
          ) : (
            <div
              data-testid="thirteen-last-play"
              className={`relative mx-auto flex h-[80px] w-full max-w-md flex-col items-center justify-center rounded-[14px] border border-dashed border-(--pg-overlay)/25 px-4 py-2 ${view.earlierPlays.length ? '' : 'bg-(--pg-success-inset)/55'}`}
            >
              <p className="font-display text-center text-sm sm:text-base font-semibold text-(--pg-text)">
                {view.isFirstPlayOfGame ? 'Lead any combo with the 3 of spades' : 'Lead any combo'}
              </p>
            </div>
          )}
          {!view.lastPlay && endingPlay ? (
            <div
              data-testid="thirteen-ending-throw"
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 flex h-[80px] items-center justify-center"
              onAnimationEnd={clearEndingPlay}
            >
              {toPlayingCards(endingPlay.cards).map((card, index) => (
                <Card
                  key={card.id}
                  card={card}
                  size="sm"
                  interactive={false}
                  className="pg-animate-play-to-center"
                  style={{
                    zIndex: index + 1,
                    marginLeft: index ? endingPlayStep - LAST_PLAY_CARD_WIDTH : undefined,
                  }}
                />
              ))}
            </div>
          ) : null}
        </div>
      </div>

      {/* The button overlays the bar so its height stays fixed and nothing shifts. */}
      <div className="relative w-full max-w-md">
        <p
          data-table-info
          className={`flex h-[44px] w-full items-center justify-center overflow-hidden rounded-[12px] border border-(--pg-overlay)/15 bg-(--pg-success-inset)/80 py-1 text-center text-xs font-medium leading-tight text-(--pg-success-text-pale) sm:text-sm ${canNudge ? 'px-20' : 'px-3'} ${explanation ? '' : 'invisible'}`}
        >
          <span className="line-clamp-2 break-words">{explanation}</span>
        </p>
        {canNudge && currentTurnName ? (
          <button
            type="button"
            aria-label={`Nudge ${currentTurnName}`}
            disabled={nudgePending || nudged}
            onClick={onNudge}
            className="absolute top-0 right-0 inline-flex h-[44px] min-w-[72px] cursor-pointer items-center justify-center rounded-[12px] border border-(--pg-overlay)/20 bg-(--pg-surface-2) px-3 text-xs font-semibold text-(--pg-text) hover:bg-(--pg-surface-3) focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-(--pg-focus-ring) disabled:cursor-not-allowed disabled:opacity-60"
          >
            {nudged ? 'Nudged' : 'Nudge'}
          </button>
        ) : null}
      </div>

      <div className="relative z-50 flex h-[44px] w-full items-center">
        <PileInspector view={view} playerMap={playerMap} />
        <div className="flex h-full min-w-0 flex-1 items-center justify-center">
          {errorReason ? (
            <p
              role="alert"
              data-testid="thirteen-action-error"
              className="max-h-full overflow-y-auto break-words rounded-[10px] bg-(--pg-danger-inset)/85 px-3 py-0.5 text-xs font-medium text-(--pg-danger-text)"
            >
              {errorReason}
            </p>
          ) : selfKnockedOut ? (
            <p
              role="status"
              data-testid="thirteen-self-status"
              className="rounded-[12px] border border-(--pg-danger)/55 bg-(--pg-danger-inset)/85 px-3 py-1 text-xs font-medium text-(--pg-danger-text-pale)"
            >
              Knocked out — you did not play a card before 1st place finished
            </p>
          ) : selfRank !== undefined ? (
            <p
              role="status"
              data-testid="thirteen-self-status"
              className="rounded-[12px] border border-(--pg-success)/55 bg-(--pg-success-inset)/85 px-3 py-1 text-xs font-medium text-(--pg-success-text)"
            >
              You finished #{selfRank}! Waiting for remaining players...
            </p>
          ) : latestTransfer ? (
            <span data-table-info className="contents">
              <FullName
                className="max-w-full rounded-full bg-(--pg-success-inset)/75 px-3 py-0.5 text-xs font-medium text-(--pg-accent-text)"
                name={`Breaker bonus: ${playerMap.get(latestTransfer.to)?.name ?? latestTransfer.to} +${latestTransfer.amount} pts from ${playerMap.get(latestTransfer.from)?.name ?? latestTransfer.from}`}
              />
            </span>
          ) : null}
        </div>
      </div>
    </div>
  );
}
