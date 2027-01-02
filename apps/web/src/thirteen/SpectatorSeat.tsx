import type { LobbyInfo } from '@party-games/platform';
import type { HandMotion, ThirteenView } from '@party-games/thirteen';
import { OpponentHand } from '@party-games/ui-kit';
import { cardsLabel, formatOrdinalRank, getPlayerRank } from './logic.js';

export function SpectatorSeat({
  playerMap,
  anchorId,
  view,
  motion,
}: {
  playerMap: Map<string, LobbyInfo['players'][number]>;
  anchorId: string;
  view: ThirteenView;
  motion?: (HandMotion & { seq: number }) | undefined;
}) {
  return (
    <div
      data-hand-origin
      role="group"
      aria-label={[
        playerMap.get(anchorId)?.name ?? anchorId,
        cardsLabel(view.handCounts[anchorId] ?? 0),
        view.currentTurn === anchorId ? 'current turn' : '',
        view.passed.includes(anchorId) ? 'passed' : '',
        view.knockedOut.includes(anchorId) ? 'knocked out' : '',
        playerMap.get(anchorId)?.connected === false ? 'disconnected' : '',
        getPlayerRank(view, anchorId) !== undefined
          ? `finished ${formatOrdinalRank(getPlayerRank(view, anchorId)!)}`
          : '',
      ]
        .filter(Boolean)
        .join(', ')}
      aria-current={view.currentTurn === anchorId ? 'step' : undefined}
      className="flex flex-col items-center gap-1 p-2 font-sans text-sm text-(--pg-text)"
    >
      <span
        className={[
          'rounded-full border px-2.5 py-1 text-xs sm:text-sm font-semibold tabular-nums',
          view.currentTurn === anchorId
            ? 'bg-(--pg-accent)/20 text-(--pg-accent-text-pale)'
            : 'bg-(--pg-success-inset)/70 text-(--pg-text)',
          playerMap.get(anchorId)?.connected !== false
            ? view.currentTurn === anchorId
              ? 'border-(--pg-accent)'
              : 'border-(--pg-overlay)/15'
            : '',
          playerMap.get(anchorId)?.connected === false
            ? 'border-dashed border-(--pg-overlay)/30 opacity-55'
            : '',
        ].join(' ')}
      >
        {playerMap.get(anchorId)?.avatar ? (
          <span aria-hidden="true">{playerMap.get(anchorId)?.avatar} </span>
        ) : null}
        <span className="[overflow-wrap:anywhere]">
          {playerMap.get(anchorId)?.name ?? anchorId}
        </span>{' '}
        · {cardsLabel(view.handCounts[anchorId] ?? 0)}
        {view.currentTurn === anchorId
          ? ' · Turn'
          : view.passed.includes(anchorId)
            ? ' · Passed'
            : ''}
        {view.knockedOut.includes(anchorId) ? ' · Knocked out' : ''}
        {getPlayerRank(view, anchorId) !== undefined
          ? ` · Finished ${formatOrdinalRank(getPlayerRank(view, anchorId)!)}`
          : ''}
      </span>
      <OpponentHand
        count={view.handCounts[anchorId] ?? 0}
        raised={motion && motion.count === view.handCounts[anchorId] ? motion.raised : undefined}
        motion={
          motion && motion.count === view.handCounts[anchorId] && motion.move
            ? { ...motion.move, seq: motion.seq }
            : undefined
        }
        orientation="horizontal"
        size="xs"
        label={`${playerMap.get(anchorId)?.name ?? anchorId}'s cards`}
      />
    </div>
  );
}
