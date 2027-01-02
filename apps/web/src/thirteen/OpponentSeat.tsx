import { ChatBubble } from '../components/Chat.js';
import { FullName, OpponentHand } from '@party-games/ui-kit';
import type { LobbyInfo } from '@party-games/platform';
import type { HandMotion, ThirteenView } from '@party-games/thirteen';
import {
  cardsLabel,
  formatOrdinalRank,
  getPlayerRank,
  mapOpponentsToTablePositions,
} from './logic.js';

export function OpponentSeat({
  slot,
  playerMap,
  view,
  isDesktop,
  isShort,
  spectating,
  motion,
}: {
  slot: NonNullable<ReturnType<typeof mapOpponentsToTablePositions>>[number];
  playerMap: Map<string, LobbyInfo['players'][number]>;
  view: ThirteenView;
  isDesktop: boolean;
  isShort: boolean;
  spectating: boolean | undefined;
  motion?: (HandMotion & { seq: number }) | undefined;
}) {
  const oppId = slot.playerId;
  const position = slot.position;
  const info = playerMap.get(oppId);
  const name = info?.name ?? oppId;
  const isActiveTurn = view.currentTurn === oppId;
  const passed = view.passed.includes(oppId);
  const knockedOut = view.knockedOut.includes(oppId);
  const connected = info?.connected ?? true;
  const rank = getPlayerRank(view, oppId);
  const cardCount = view.handCounts[oppId] ?? 0;

  const statusParts = [name, cardsLabel(cardCount)];
  if (isActiveTurn) statusParts.push('current turn');
  if (passed) statusParts.push('passed');
  if (knockedOut) statusParts.push('knocked out');
  if (rank !== undefined) statusParts.push(`finished ${formatOrdinalRank(rank)}`);
  if (!connected) statusParts.push('disconnected');

  const isSideDesktop = isDesktop && (position === 'left' || position === 'right');
  const handOrientation = isSideDesktop ? 'vertical' : 'horizontal';
  const handSize = isDesktop && !isShort ? 'sm' : 'xs';

  const seatLayoutClass =
    position === 'left'
      ? 'flex-col items-center gap-1 md:gap-1.5 lg:flex-row lg:gap-2'
      : position === 'right'
        ? 'flex-col items-center gap-1 md:gap-1.5 lg:flex-row-reverse lg:gap-2'
        : 'flex-col items-center gap-1 md:flex-row md:justify-center md:gap-2';

  const seatWidthClass =
    position === 'top' ? 'w-full md:w-auto md:max-w-[460px]' : 'w-full md:w-auto';
  const nameplateWidthClass =
    position === 'top'
      ? 'min-w-0 w-full max-w-full md:w-auto md:max-w-[140px] xl:max-w-[200px]'
      : 'min-w-0 w-full max-w-full md:w-auto md:max-w-[140px] lg:max-w-[180px] xl:max-w-[220px]';

  const nameplateStateClass = isActiveTurn
    ? 'border-(--pg-accent) bg-(--pg-accent)/20 text-(--pg-accent-text-pale)'
    : knockedOut
      ? 'border-(--pg-danger)/60 bg-(--pg-danger)/18 text-(--pg-danger-text-pale) opacity-80'
      : rank === 1
        ? 'border-(--pg-border-strong) bg-(--pg-surface-2) text-(--pg-text)'
        : rank !== undefined
          ? 'border-(--pg-success)/60 bg-(--pg-success)/18 text-(--pg-success-text)'
          : passed
            ? 'border-(--pg-overlay)/15 bg-(--pg-inset) text-(--pg-text-secondary)'
            : 'border-(--pg-overlay)/15 bg-(--pg-success-inset)/70 text-(--pg-text)';

  const disconnectedClass = !connected ? 'border-dashed border-(--pg-overlay)/30 opacity-55' : '';

  return (
    <div
      role="group"
      data-testid="player-seat"
      data-player-id={oppId}
      data-seat-position={position}
      data-active-turn={isActiveTurn ? 'true' : 'false'}
      data-passed={passed ? 'true' : 'false'}
      data-knocked-out={knockedOut ? 'true' : 'false'}
      data-connected={connected ? 'true' : 'false'}
      data-finished-rank={rank !== undefined ? String(rank) : undefined}
      aria-current={isActiveTurn ? 'step' : undefined}
      aria-label={statusParts.join(', ')}
      className={['flex min-w-0 p-1', seatWidthClass, seatLayoutClass].join(' ')}
    >
      <span
        className={[
          'relative flex flex-col',
          nameplateWidthClass,
          position === 'top' ? 'md:shrink-0' : '',
        ].join(' ')}
      >
        <ChatBubble playerId={oppId} />
        <span
          data-testid="opponent-name"
          className={[
            'flex items-center justify-center gap-1 rounded-full border px-2.5 py-1 text-center font-sans text-xs sm:text-sm font-semibold transition-colors duration-150',
            nameplateWidthClass,
            connected ? nameplateStateClass : nameplateStateClass.replace(/border-\S+\s*/g, ''),
            disconnectedClass,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {info?.avatar ? (
            <span aria-hidden="true" className="shrink-0">
              {info.avatar}
            </span>
          ) : null}
          <FullName name={name} className="-my-1 -mr-2.5 py-1 pr-2.5 text-center" />
        </span>
      </span>

      {spectating ? (
        <span className="text-xs text-(--pg-text)">
          {cardsLabel(cardCount)}
          {isActiveTurn ? ' · Turn' : passed ? ' · Passed' : ''}
          {knockedOut ? ' · Knocked out' : ''}
          {rank !== undefined ? ` · Finished ${formatOrdinalRank(rank)}` : ''}
        </span>
      ) : null}
      <div
        className={`relative isolate ${isSideDesktop ? '' : 'w-full min-w-0'} ${position === 'top' && isShort ? 'md:w-[180px] md:shrink-0' : ''}`}
      >
        <OpponentHand
          count={cardCount}
          raised={motion?.count === cardCount ? motion.raised : undefined}
          motion={
            motion?.count === cardCount && motion.move
              ? { ...motion.move, seq: motion.seq }
              : undefined
          }
          orientation={handOrientation}
          size={handSize}
          label={`${name}'s hand`}
          className={
            isSideDesktop ? undefined : isShort ? 'min-h-[50px]' : 'min-h-[50px] md:min-h-[72px]'
          }
        />
        {!spectating ? (
          <div
            className={`pointer-events-none absolute top-1 z-20 flex flex-col items-center gap-1 ${
              isSideDesktop
                ? position === 'left'
                  ? 'left-1 items-start'
                  : 'right-1 items-end'
                : 'left-1/2 -translate-x-1/2'
            }`}
          >
            <span className="whitespace-nowrap rounded-full bg-(--pg-inset) px-2 py-0.5 text-xs font-semibold text-(--pg-text) shadow">
              {cardsLabel(cardCount)}
            </span>
            {isActiveTurn || passed ? (
              <span className="whitespace-nowrap rounded-full bg-(--pg-inset) px-2 py-0.5 text-xs font-semibold text-(--pg-text) shadow">
                {isActiveTurn ? 'Turn' : 'Passed'}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
