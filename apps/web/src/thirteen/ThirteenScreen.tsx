import { useEffect, useMemo, useState } from 'react';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenAction, ThirteenView } from '@party-games/thirteen';
import {
  Badge,
  Button,
  Card,
  Hand,
  Panel,
  Seat,
  StagingTray,
  Timer,
  compareThirteenByRank,
  compareThirteenBySuit,
  formatCardLabel,
  type HandSortOption,
  type PlayingCard,
} from '@party-games/ui-kit';
import {
  evaluatePass,
  evaluatePlaySelection,
  formatComboName,
  getOpponentSeats,
  getPlayerRank,
  reconcileHandOrder,
  toPlayingCards,
} from './logic.js';
import {
  EMPTY_STAGING_STATE,
  clearStaging,
  evaluateStaging,
  recheckStaging,
  reconcileStaging,
  stageSelection,
  type StagingState,
} from './staging.js';

export interface ThirteenScreenProps {
  room: LobbyInfo;
  playerId: string;
  view: ThirteenView;
  version: number;
  onAction: (
    action: ThirteenAction,
    expectedVersion: number,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
}

const THIRTEEN_SORT_OPTIONS: readonly HandSortOption[] = [
  { id: 'rank', label: 'Rank (13)', comparator: compareThirteenByRank },
  { id: 'suit', label: 'Suit', comparator: compareThirteenBySuit },
];

/** Mobile-first Thirteen gameplay screen with opponent seats, centre table, Hand, Play/Pass, and StagingTray. */
export function ThirteenScreen({ room, playerId, view, version, onAction }: ThirteenScreenProps) {
  const [handCards, setHandCards] = useState<PlayingCard[]>(() =>
    reconcileHandOrder([], view.hand),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [staging, setStaging] = useState<StagingState>(EMPTY_STAGING_STATE);
  const [submitting, setSubmitting] = useState(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);

  const handKey = view.hand.join(',');
  // The server sends time left; counting from when it arrived avoids clock differences.
  const turnDeadline = useMemo(
    () => Date.now() + (room.turnLeftMs ?? 0),
    [room.turnLeftMs, version],
  );

  // Reconcile local hand ordering, selection, and staged cards whenever authoritative hand changes.
  useEffect(() => {
    const handSet = new Set(view.hand);
    setHandCards((prev) => reconcileHandOrder(prev, view.hand));
    setSelectedIds((prev) => prev.filter((id) => handSet.has(id)));
    setStaging((prev) => reconcileStaging(prev, view.hand));
  }, [handKey]);

  // Clear action error when version advances.
  useEffect(() => {
    setErrorReason(null);
  }, [version]);

  const playerMap = useMemo(
    () => new Map(room.players.map((player) => [player.id, player])),
    [room.players],
  );

  const opponentIds = useMemo(
    () => getOpponentSeats(view.players, playerId),
    [view.players, playerId],
  );

  const isMyTurn = !view.over && view.currentTurn === playerId;
  const selfPassed = view.passed.includes(playerId);
  const selfKnockedOut = view.knockedOut.includes(playerId);
  const selfRank = getPlayerRank(view, playerId);
  const selfFinished = selfRank !== undefined;
  const selfInactive = selfFinished || selfKnockedOut || view.over;

  const playEval = useMemo(
    () => evaluatePlaySelection(view, playerId, selectedIds),
    [view, playerId, selectedIds],
  );
  const passEval = useMemo(() => evaluatePass(view, playerId), [view, playerId]);
  const stagingEval = useMemo(
    () => evaluateStaging(staging, view, playerId, version),
    [staging, view, playerId, version],
  );

  const lastPlayCards = useMemo(
    () => (view.lastPlay ? toPlayingCards(view.lastPlay.cards) : []),
    [view.lastPlay],
  );
  const stagedCards = useMemo(() => toPlayingCards(staging.cardIds), [staging.cardIds]);

  const currentTurnName = view.currentTurn
    ? (playerMap.get(view.currentTurn)?.name ?? view.currentTurn)
    : null;
  const lastPlayPlayerName = view.lastPlay
    ? (playerMap.get(view.lastPlay.player)?.name ?? view.lastPlay.player)
    : null;

  const turnText = isMyTurn
    ? 'Your turn'
    : currentTurnName
      ? `${currentTurnName}'s turn`
      : 'Round ending';
  // One polite message for screen readers, rebuilt only from game state (not the timer).
  const announcement = [
    view.lastPlay
      ? `${lastPlayPlayerName} played ${formatComboName(view.lastPlay.comboKind, view.lastPlay.length)}: ${lastPlayCards.map(formatCardLabel).join(', ')}.`
      : null,
    `${turnText}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const submitAction = async (action: ThirteenAction, clearStagedOnSuccess: boolean) => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorReason(null);
    const res = await onAction(action, version);
    setSubmitting(false);
    if (!res.ok) {
      setErrorReason(res.errorMessage ?? 'Action rejected');
      return;
    }
    if (action.type === 'play') {
      const played = new Set(action.cards);
      setSelectedIds((prev) => prev.filter((id) => !played.has(id)));
    }
    if (clearStagedOnSuccess) {
      setStaging(clearStaging());
    }
  };

  const handlePlay = () => {
    if (!playEval.canPlay || !playEval.action) {
      return;
    }
    void submitAction(playEval.action, false);
  };

  const handlePass = () => {
    if (!passEval.canPass) {
      return;
    }
    void submitAction({ type: 'pass' }, false);
  };

  const handleStageSelected = () => {
    if (selectedIds.length === 0 || selfInactive) {
      return;
    }
    setStaging(stageSelection(selectedIds, view.hand, version));
    setSelectedIds([]);
  };

  const handleSubmitStaged = () => {
    if (!stagingEval.canSubmit || !stagingEval.action) {
      return;
    }
    void submitAction(stagingEval.action, true);
  };

  const latestTransfer = view.transfers[view.transfers.length - 1];

  return (
    <div
      data-testid="thirteen-screen"
      data-is-my-turn={isMyTurn ? 'true' : 'false'}
      data-first-play={view.isFirstPlayOfGame ? 'true' : 'false'}
      data-self-passed={selfPassed ? 'true' : 'false'}
      data-version={version}
      className="flex flex-col gap-3 pg-animate-fade-in"
    >
      <p
        className="sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
        data-testid="thirteen-announcer"
      >
        {announcement}
      </p>
      {/* Header */}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="primary">13</Badge>
          <span className="text-xs font-medium tracking-wider text-[#9aa3c7]">{room.code}</span>
          <span className="text-xs text-[#9aa3c7] tabular-nums">v{version}</span>
        </div>
        <div className="flex items-center gap-2">
          {room.turnMs &&
          room.turnLeftMs !== undefined &&
          view.currentTurn &&
          !playerMap.get(view.currentTurn)?.isBot ? (
            <Timer
              deadlineMs={turnDeadline}
              durationMs={room.turnMs}
              size={44}
              data-testid="thirteen-turn-timer"
            />
          ) : null}
          <Badge variant={isMyTurn ? 'accent' : 'default'} data-testid="thirteen-turn-indicator">
            {turnText}
          </Badge>
        </div>
      </div>

      {/* Top row: 3 opponent Seats */}
      <section
        aria-label="Opponents"
        data-testid="thirteen-opponents"
        className="grid grid-cols-3 gap-1.5 sm:gap-2.5"
      >
        {opponentIds.map((oppId) => {
          const info = playerMap.get(oppId);
          return (
            <Seat
              key={oppId}
              compact
              name={info?.name ?? oppId}
              cardCount={view.handCounts[oppId] ?? 0}
              isActiveTurn={view.currentTurn === oppId}
              passed={view.passed.includes(oppId)}
              connected={info?.connected ?? true}
              isBot={info?.isBot ?? false}
              rank={getPlayerRank(view, oppId)}
              knockedOut={view.knockedOut.includes(oppId)}
              data-player-id={oppId}
            />
          );
        })}
      </section>

      {/* Centre Table Area */}
      <Panel
        variant="elevated"
        data-testid="thirteen-table"
        className="flex flex-col items-center gap-2.5 px-3 py-3.5 sm:p-4 text-center"
      >
        {view.lastPlay ? (
          <>
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-xs sm:text-sm">
              <span className="font-semibold text-[#eef0ff]">{lastPlayPlayerName}</span>
              <span className="text-[#9aa3c7]">played</span>
              <Badge variant="primary">
                {formatComboName(view.lastPlay.comboKind, view.lastPlay.length)}
              </Badge>
            </div>
            <div
              data-testid="thirteen-last-play"
              className="flex flex-wrap items-center justify-center gap-1.5 py-1"
            >
              {lastPlayCards.map((card) => (
                <Card key={card.id} card={card} size="sm" interactive={false} />
              ))}
            </div>
          </>
        ) : (
          <div
            data-testid="thirteen-last-play"
            className="flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-white/15 bg-[#141726]/65 px-4 py-3 w-full"
          >
            <p className="font-display text-base font-semibold text-[#eef0ff]">Lead any combo</p>
            {view.isFirstPlayOfGame ? (
              <p className="text-xs text-[#ffcf4a]">Opening play must include 3 of spades</p>
            ) : null}
          </div>
        )}

        {latestTransfer ? (
          <p className="text-xs font-medium text-[#ffcf4a]">
            Breaker bonus: {playerMap.get(latestTransfer.to)?.name ?? latestTransfer.to} +
            {latestTransfer.amount} pts from{' '}
            {playerMap.get(latestTransfer.from)?.name ?? latestTransfer.from}
          </p>
        ) : null}

        {selfKnockedOut ? (
          <p
            role="status"
            data-testid="thirteen-self-status"
            className="rounded-[12px] border border-[#ff6b81]/45 bg-[#ff6b81]/15 px-3 py-1.5 text-xs font-medium text-[#ff9ead]"
          >
            Knocked out — you did not play a card before 1st place finished
          </p>
        ) : selfRank !== undefined ? (
          <p
            role="status"
            data-testid="thirteen-self-status"
            className="rounded-[12px] border border-[#35c48b]/45 bg-[#35c48b]/15 px-3 py-1.5 text-xs font-medium text-[#5de6af]"
          >
            You finished #{selfRank}! Waiting for remaining players...
          </p>
        ) : null}

        {errorReason ? (
          <p
            role="alert"
            data-testid="thirteen-action-error"
            className="text-xs font-medium text-[#ff8fa0]"
          >
            {errorReason}
          </p>
        ) : null}
      </Panel>

      {/* Action Controls */}
      <div className="flex flex-col gap-1.5">
        <div className="grid grid-cols-3 gap-2">
          <Button
            variant="primary"
            size="lg"
            disabled={!playEval.canPlay || submitting}
            loading={submitting}
            onClick={handlePlay}
            className="col-span-2"
          >
            {playEval.combo
              ? `Play ${formatComboName(playEval.combo.kind, playEval.combo.length)}`
              : 'Play'}
          </Button>
          <Button
            variant="secondary"
            size="lg"
            disabled={!passEval.canPass || submitting}
            onClick={handlePass}
          >
            Pass
          </Button>
        </div>

        <div className="flex items-center justify-between gap-2 min-h-[20px]">
          {!playEval.canPlay && playEval.disabledReason ? (
            <p data-testid="play-disabled-reason" className="text-xs text-[#9aa3c7]">
              {playEval.disabledReason}
            </p>
          ) : (
            <span className="text-xs text-[#5de6af]">
              {playEval.canPlay ? 'Ready to play' : ''}
            </span>
          )}

          {!isMyTurn && !selfInactive ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={selectedIds.length === 0 || submitting}
              onClick={handleStageSelected}
              className="shrink-0 border border-white/12"
            >
              Stage pre-move
            </Button>
          ) : null}
        </div>
      </div>

      {/* Player Hand */}
      <Panel variant="elevated" className="flex flex-col gap-2.5 p-3 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="font-display text-sm sm:text-base font-semibold text-[#eef0ff]">
              Your hand ({view.hand.length})
            </h2>
            {selfPassed ? <Badge variant="default">Passed</Badge> : null}
            {selfKnockedOut ? <Badge variant="danger">KO</Badge> : null}
            {selfRank !== undefined ? <Badge variant="success">#{selfRank}</Badge> : null}
          </div>
          {selectedIds.length > 0 ? (
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds([])}>
              Clear ({selectedIds.length})
            </Button>
          ) : null}
        </div>

        <Hand
          cards={handCards}
          selectedIds={selectedIds}
          onSelect={setSelectedIds}
          onChange={setHandCards}
          sortOptions={THIRTEEN_SORT_OPTIONS}
          disabled={submitting || selfInactive}
        />
      </Panel>

      {/* Pre-move Staging Tray */}
      {!selfInactive ? (
        <StagingTray
          cards={stagedCards}
          stateVersion={version}
          stagedAtVersion={staging.stagedAtVersion}
          submitDisabled={!stagingEval.canSubmit || submitting}
          statusMessage={stagingEval.statusMessage}
          emptyMessage="While waiting, select cards and tap Stage pre-move"
          onSubmit={handleSubmitStaged}
          onClear={() => setStaging(clearStaging())}
          onRecheck={() => setStaging((prev) => recheckStaging(prev, view.hand, version))}
        />
      ) : null}
    </div>
  );
}
