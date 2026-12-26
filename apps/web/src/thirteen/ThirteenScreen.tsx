import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import type { LobbyInfo } from '@party-games/platform';
import type { ThirteenAction, ThirteenView } from '@party-games/thirteen';
import {
  Badge,
  Button,
  Card,
  CardTable,
  Hand,
  OpponentHand,
  StagingTray,
  Timer,
  compareThirteenByRank,
  compareThirteenBySuit,
  type HandSortOption,
  type PlayingCard,
} from '@party-games/ui-kit';
import {
  THIRTEEN_PLAYER_COUNT,
  evaluatePass,
  evaluateHints,
  evaluatePlaySelection,
  formatComboName,
  getOpponentSeats,
  getPlayerRank,
  mapOpponentsToTablePositions,
  reconcileHandOrder,
  toPlayingCards,
} from './logic.js';
import { getBeginnerHints, setBeginnerHints } from './hints.js';
import {
  EMPTY_STAGING_STATE,
  clearStaging,
  advance,
  stageSelection,
  type StagingState,
} from './staging.js';

const cardsLabel = (n: number) => `${n} ${n === 1 ? 'card' : 'cards'}`;

export interface ThirteenScreenProps {
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean;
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

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia(query).matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia(query);
    setMatches(mediaQuery.matches);
    const onChange = (event: MediaQueryListEvent) => {
      setMatches(event.matches);
    };
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', onChange);
      return () => mediaQuery.removeEventListener('change', onChange);
    }
    return undefined;
  }, [query]);

  return matches;
}

function formatOrdinalRank(rank: number): string {
  if (rank === 1) return '1st';
  if (rank === 2) return '2nd';
  if (rank === 3) return '3rd';
  return `${rank}th`;
}

const LAST_PLAY_CARD_WIDTH = 50;

/** Top-down card table Thirteen gameplay screen with face-down opponent fans, Hand, Play/Pass, and StagingTray. */
export function ThirteenScreen({
  room,
  playerId,
  spectating,
  view,
  version,
  onAction,
}: ThirteenScreenProps) {
  const anchorId = spectating ? (view.players[0] ?? playerId) : playerId;
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const tableRef = useRef<HTMLDivElement>(null);
  const screenRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLDivElement>(null);
  const [tableWidth, setTableWidth] = useState<number | null>(null);
  const [handCards, setHandCards] = useState<PlayingCard[]>(() =>
    reconcileHandOrder([], view.hand),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [staging, setStaging] = useState<StagingState>(EMPTY_STAGING_STATE);
  const [notice, setNotice] = useState<string | null>(null);
  const stagingRef = useRef(staging);
  stagingRef.current = staging;
  const [submitting, setSubmitting] = useState(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [hintsEnabled, setHintsEnabled] = useState(getBeginnerHints);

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
    () => getOpponentSeats(view.players, anchorId),
    [view.players, anchorId],
  );

  const opponentSlots = useMemo(() => mapOpponentsToTablePositions(opponentIds), [opponentIds]);

  const isValidFourPlayerState =
    view.players.length === THIRTEEN_PLAYER_COUNT &&
    view.players.includes(anchorId) &&
    opponentSlots !== null;

  useEffect(() => {
    const el = tableRef.current;
    if (!isValidFourPlayerState || !el || typeof ResizeObserver === 'undefined') {
      return;
    }
    const updateWidth = () => {
      if (el.clientWidth > 0) {
        setTableWidth(el.clientWidth);
      }
    };
    updateWidth();
    const observer = new ResizeObserver(() => updateWidth());
    observer.observe(el);
    return () => observer.disconnect();
  }, [isValidFourPlayerState]);

  const isMyTurn = !spectating && !view.over && view.currentTurn === playerId;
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
  const hints = useMemo(
    () => (hintsEnabled && !spectating ? evaluateHints(view, playerId) : null),
    [hintsEnabled, spectating, view, playerId],
  );

  const lastPlayCards = useMemo(
    () => (view.lastPlay ? toPlayingCards(view.lastPlay.cards) : []),
    [view.lastPlay],
  );
  const lastPlayKey = view.lastPlay
    ? `${view.lastPlay.player}:${view.lastPlay.cards.join(',')}`
    : 'empty';
  useLayoutEffect(() => {
    const center = playRef.current;
    const screen = screenRef.current;
    if (!center || !screen || !view.lastPlay) return;
    const origin =
      view.lastPlay.player === anchorId
        ? screen.querySelector<HTMLElement>('[data-hand-origin]')
        : Array.from(screen.querySelectorAll<HTMLElement>('[data-player-id]')).find(
            (seat) => seat.dataset.playerId === view.lastPlay?.player,
          );
    if (!origin) return;
    const from = origin.getBoundingClientRect();
    const to = center.getBoundingClientRect();
    center.style.setProperty(
      '--pg-play-from-x',
      `${from.left + from.width / 2 - to.left - to.width / 2}px`,
    );
    center.style.setProperty(
      '--pg-play-from-y',
      `${from.top + from.height / 2 - to.top - to.height / 2}px`,
    );
  }, [anchorId, lastPlayKey, isDesktop]);
  const stagedCards = useMemo(() => toPlayingCards(staging.cardIds), [staging.cardIds]);

  const currentTurnName = view.currentTurn
    ? (playerMap.get(view.currentTurn)?.name ?? view.currentTurn)
    : null;
  const lastPlayPlayerName = view.lastPlay
    ? (playerMap.get(view.lastPlay.player)?.name ?? view.lastPlay.player)
    : null;

  const submitAction = async (action: ThirteenAction, auto = false) => {
    if (submitting) {
      return;
    }
    setSubmitting(true);
    setErrorReason(null);
    setNotice(null);
    try {
      const res = await onAction(action, version);
      if (!res.ok) {
        const reason = res.errorMessage ?? 'Action rejected';
        setErrorReason(reason);
        if (auto) cancelPreMove(`could not be played: ${reason}`, false);
        return;
      }
      if (action.type === 'play') {
        const played = new Set(action.cards);
        setSelectedIds((prev) => prev.filter((id) => !played.has(id)));
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Action failed';
      setErrorReason(reason);
      if (auto) cancelPreMove(`could not be played: ${reason}`, false);
    } finally {
      setSubmitting(false);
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
    setNotice(null);
    setStaging(stageSelection(selectedIds, view.hand, version, view.lastPlay !== null));
    setSelectedIds([]);
  };

  const cancelPreMove = (reason: string, clear = true) => {
    console.info(`[pre-move cancelled] ${reason}`);
    if (clear) {
      stagingRef.current = clearStaging();
      setStaging(clearStaging());
    }
    setNotice(`Pre-move cancelled: ${reason}`);
  };

  useEffect(() => {
    const result = advance(stagingRef.current, view, playerId, version);
    if (result.type === 'cancel') cancelPreMove(result.reason);
    if (result.type === 'keep' && result.state !== stagingRef.current) {
      stagingRef.current = result.state;
      setStaging(result.state);
    }
    if (result.type === 'submit') {
      if (submitting) {
        cancelPreMove('another action is still submitting');
        return;
      }
      stagingRef.current = clearStaging();
      setStaging(clearStaging());
      void submitAction(result.action, true);
    }
  }, [version, view, playerId]);

  if (!isValidFourPlayerState) {
    return (
      <div
        data-testid="thirteen-invalid-state"
        role="alert"
        className="flex flex-col gap-3 pg-animate-fade-in"
      >
        <div className="rounded-[14px] border border-[#ff6b81]/45 bg-[#2a121b]/65 p-4 text-center">
          <p className="font-display text-sm font-semibold text-[#ffd6dc]">
            Invalid Thirteen game state
          </p>
          <p className="mt-1 text-xs text-[#9aa3c7]">
            Game 13 requires {THIRTEEN_PLAYER_COUNT} seated players (received {view.players.length}
            ).
          </p>
        </div>
      </div>
    );
  }

  const latestTransfer = view.transfers[view.transfers.length - 1];

  const leftNodes: ReactNode[] = [];
  const topNodes: ReactNode[] = [];
  const rightNodes: ReactNode[] = [];

  for (const slot of opponentSlots) {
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
    const handSize = isDesktop ? 'sm' : 'xs';

    const seatLayoutClass =
      position === 'left'
        ? 'flex-col items-center gap-1 md:gap-1.5 lg:flex-row lg:gap-2'
        : position === 'right'
          ? 'flex-col items-center gap-1 md:gap-1.5 lg:flex-row-reverse lg:gap-2'
          : 'flex-col items-center gap-1 md:flex-row md:justify-center md:gap-2';

    const seatWidthClass =
      position === 'top' ? 'w-full md:w-auto md:max-w-[420px]' : 'w-full md:w-auto';
    const nameplateWidthClass =
      position === 'top'
        ? 'min-w-0 w-full max-w-full md:w-auto md:max-w-[120px]'
        : 'min-w-0 w-full max-w-full md:max-w-[84px] lg:w-auto lg:max-w-[120px]';

    const nameplateStateClass = isActiveTurn
      ? 'border-[#ffcf4a] bg-[#ffcf4a]/20 text-[#fff7d6] shadow-[0_0_12px_rgba(255,207,74,0.35)]'
      : knockedOut
        ? 'border-[#ff6b81]/75 bg-[#ff6b81]/20 text-[#ffd6dc] opacity-75'
        : rank === 1
          ? 'border-[#ffcf4a]/70 bg-[#ffcf4a]/15 text-[#ffcf4a]'
          : rank !== undefined
            ? 'border-[#35c48b]/65 bg-[#35c48b]/18 text-[#86ecc2]'
            : passed
              ? 'border-white/15 bg-[#141726] text-[#cfd4f0]'
              : 'border-white/20 bg-[#0b2b18]/80 text-[#eef0ff]';

    const disconnectedClass = !connected ? 'border-dashed border-white/30 opacity-55' : '';

    const seatNode = (
      <div
        key={oppId}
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
          data-testid="opponent-name"
          className={[
            'truncate rounded-full border px-2.5 py-1 text-center font-display text-xs sm:text-sm font-semibold transition-all duration-150',
            nameplateWidthClass,
            nameplateStateClass,
            disconnectedClass,
          ]
            .filter(Boolean)
            .join(' ')}
        >
          {name}
        </span>

        {spectating ? (
          <span className="text-xs text-[#eef0ff]">
            {cardsLabel(cardCount)}
            {passed ? ' · Passed' : ''}
            {knockedOut ? ' · Knocked out' : ''}
            {rank !== undefined ? ` · Finished ${formatOrdinalRank(rank)}` : ''}
          </span>
        ) : null}
        <div className={`relative isolate ${isSideDesktop ? '' : 'w-full min-w-0'}`}>
          <OpponentHand
            count={cardCount}
            orientation={handOrientation}
            size={handSize}
            label={`${name}'s hand`}
            className={isSideDesktop ? undefined : 'min-h-[50px] md:min-h-[72px]'}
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
              <span className="whitespace-nowrap rounded-full bg-[#141726] px-2 py-0.5 text-xs font-semibold text-white shadow">
                {cardsLabel(cardCount)}
              </span>
              {passed ? (
                <span className="whitespace-nowrap rounded-full bg-[#141726] px-2 py-0.5 text-xs font-semibold text-white shadow">
                  Passed
                </span>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>
    );

    if (position === 'left') {
      leftNodes.push(seatNode);
    } else if (position === 'right') {
      rightNodes.push(seatNode);
    } else {
      topNodes.push(seatNode);
    }
  }

  const leftSeat = leftNodes.length > 0 ? leftNodes : undefined;
  const rightSeat = rightNodes.length > 0 ? rightNodes : undefined;
  const topSeat =
    topNodes.length === 0 ? undefined : topNodes.length === 1 ? (
      topNodes[0]
    ) : (
      <div className="flex flex-wrap items-center justify-center gap-2">{topNodes}</div>
    );

  let turnPrompt: string;
  if (isMyTurn) {
    if (view.lastPlay) {
      const comboLabel = formatComboName(
        view.lastPlay.comboKind,
        view.lastPlay.length,
      ).toLowerCase();
      turnPrompt = `Your turn — beat ${lastPlayPlayerName}'s ${comboLabel}`;
    } else if (view.isFirstPlayOfGame) {
      turnPrompt = 'Your turn — lead any combo including 3 of spades';
    } else {
      turnPrompt = 'Your turn — lead any combo';
    }
  } else {
    turnPrompt = currentTurnName ? `${currentTurnName}'s turn` : 'Round ending';
  }

  const lastPlayCount = lastPlayCards.length;
  const usableLastPlayWidth = Math.max(LAST_PLAY_CARD_WIDTH, tableWidth ?? 292);
  const desiredLastPlayStep = lastPlayCount <= 5 ? 56 : lastPlayCount <= 7 ? 36 : 26;
  const maxLastPlayStep =
    lastPlayCount <= 1
      ? LAST_PLAY_CARD_WIDTH
      : Math.floor((usableLastPlayWidth - LAST_PLAY_CARD_WIDTH) / (lastPlayCount - 1));
  const lastPlayStep =
    lastPlayCount <= 1 ? LAST_PLAY_CARD_WIDTH : Math.min(desiredLastPlayStep, maxLastPlayStep);

  return (
    <div
      ref={screenRef}
      data-testid="thirteen-screen"
      data-is-my-turn={isMyTurn ? 'true' : 'false'}
      data-first-play={view.isFirstPlayOfGame ? 'true' : 'false'}
      data-self-passed={selfPassed ? 'true' : 'false'}
      data-version={version}
      className="flex flex-col gap-2 pg-animate-fade-in"
    >
      {/* Header */}
      <div className="flex min-h-[44px] items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Badge variant="primary">13</Badge>
          <span className="text-xs font-medium tracking-wider text-[#9aa3c7]">{room.code}</span>
          <span className="text-xs text-[#9aa3c7] tabular-nums">v{version}</span>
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
            {isMyTurn
              ? 'Your turn'
              : currentTurnName
                ? `${currentTurnName}'s turn`
                : 'Round ending'}
          </Badge>
        </div>
      </div>

      {/* Top-down green felt table */}
      <CardTable
        className="max-sm:p-0.5"
        opponentsTestId="thirteen-opponents"
        topSeat={topSeat}
        leftSeat={leftSeat}
        rightSeat={rightSeat}
        center={
          <div
            ref={tableRef}
            data-testid="thirteen-table"
            className="flex w-full min-w-0 flex-col items-center gap-1.5 text-center"
          >
            <div className="flex min-h-[100px] w-full min-w-0 flex-col items-center justify-center gap-0.5">
              <div className="flex h-[22px] w-full min-w-0 items-center justify-center gap-1.5 overflow-hidden whitespace-nowrap text-xs sm:text-sm">
                {view.lastPlay ? (
                  <>
                    <span className="truncate font-semibold text-[#eef0ff]">
                      {lastPlayPlayerName}
                    </span>
                    <span className="shrink-0 text-[#d5f5e3]">played</span>
                    <Badge variant="primary" className="shrink-0">
                      {formatComboName(view.lastPlay.comboKind, view.lastPlay.length)}
                    </Badge>
                  </>
                ) : view.isFirstPlayOfGame ? (
                  <p className="truncate text-xs text-[#ffcf4a]">
                    Opening play must include 3 of spades
                  </p>
                ) : null}
              </div>

              {view.lastPlay ? (
                <div
                  ref={playRef}
                  data-testid="thirteen-last-play"
                  className="flex h-[80px] w-full min-w-0 items-center justify-center py-1"
                >
                  {lastPlayCards.map((card, index) => (
                    <Card
                      key={`${lastPlayKey}-${card.id}`}
                      card={card}
                      size="sm"
                      interactive={false}
                      className="pg-animate-play-to-center"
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
                  className="flex h-[80px] w-full max-w-md flex-col items-center justify-center rounded-[14px] border border-dashed border-white/25 bg-[#0b2b18]/55 px-4 py-2"
                >
                  <p className="font-display text-sm sm:text-base font-semibold text-[#eef0ff]">
                    Lead any combo
                  </p>
                </div>
              )}
            </div>

            <p
              className={[
                'flex h-[44px] w-full max-w-md items-center justify-center overflow-hidden rounded-[12px] border px-3 py-1 text-center text-xs sm:text-sm leading-tight',
                isMyTurn
                  ? 'border-[#facc15] bg-[#fde047] font-semibold text-[#12141f] shadow-[0_6px_18px_rgba(0,0,0,0.28)]'
                  : 'border-white/15 bg-[#0b2b18]/80 font-medium text-[#d5f5e3]',
              ].join(' ')}
            >
              {turnPrompt}
            </p>

            <div className="flex h-[44px] w-full items-center justify-center">
              {errorReason ? (
                <p
                  role="alert"
                  data-testid="thirteen-action-error"
                  className="max-h-full overflow-y-auto break-words rounded-[10px] bg-[#2a121b]/85 px-3 py-0.5 text-xs font-medium text-[#ff9ead]"
                >
                  {errorReason}
                </p>
              ) : selfKnockedOut ? (
                <p
                  role="status"
                  data-testid="thirteen-self-status"
                  className="rounded-[12px] border border-[#ff6b81]/55 bg-[#2a121b]/85 px-3 py-1 text-xs font-medium text-[#ffd6dc]"
                >
                  Knocked out — you did not play a card before 1st place finished
                </p>
              ) : selfRank !== undefined ? (
                <p
                  role="status"
                  data-testid="thirteen-self-status"
                  className="rounded-[12px] border border-[#35c48b]/55 bg-[#0b2b18]/85 px-3 py-1 text-xs font-medium text-[#86ecc2]"
                >
                  You finished #{selfRank}! Waiting for remaining players...
                </p>
              ) : latestTransfer ? (
                <p className="max-w-full truncate rounded-full bg-[#0b2b18]/75 px-3 py-0.5 text-xs font-medium text-[#ffcf4a]">
                  Breaker bonus: {playerMap.get(latestTransfer.to)?.name ?? latestTransfer.to} +
                  {latestTransfer.amount} pts from{' '}
                  {playerMap.get(latestTransfer.from)?.name ?? latestTransfer.from}
                </p>
              ) : null}
            </div>
          </div>
        }
        bottom={
          spectating ? (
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
              className="flex flex-col items-center gap-1 p-2 text-sm text-white"
            >
              <span
                className={[
                  'rounded-full border px-2.5 py-1',
                  view.currentTurn === anchorId
                    ? 'border-[#ffcf4a] bg-[#ffcf4a]/20 text-[#fff7d6]'
                    : 'border-transparent',
                  playerMap.get(anchorId)?.connected === false
                    ? 'border-dashed border-white/30 opacity-55'
                    : '',
                ].join(' ')}
              >
                {playerMap.get(anchorId)?.name ?? anchorId} ·{' '}
                {cardsLabel(view.handCounts[anchorId] ?? 0)}
                {view.passed.includes(anchorId) ? ' · Passed' : ''}
                {view.knockedOut.includes(anchorId) ? ' · Knocked out' : ''}
                {getPlayerRank(view, anchorId) !== undefined
                  ? ` · Finished ${formatOrdinalRank(getPlayerRank(view, anchorId)!)}`
                  : ''}
              </span>
              <OpponentHand
                count={view.handCounts[anchorId] ?? 0}
                orientation="horizontal"
                size="xs"
                label={`${playerMap.get(anchorId)?.name ?? anchorId}'s cards`}
              />
            </div>
          ) : (
            <div
              className={[
                'flex w-full min-w-0 flex-col gap-2',
                !selfInactive ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-stretch' : '',
              ].join(' ')}
            >
              <div
                data-hand-origin
                className="flex w-full min-w-0 flex-col gap-1.5 rounded-[18px] border border-white/12 bg-[#0b2b18]/65 p-2 max-sm:px-0.5"
              >
                <div className="flex min-h-[44px] items-center justify-between gap-1 sm:gap-2">
                  <div className="flex min-w-0 items-center gap-1 sm:gap-2">
                    <h2 className="font-display text-xs sm:text-base font-semibold whitespace-nowrap text-[#eef0ff]">
                      Your hand ({view.hand.length})
                    </h2>
                    {selfPassed ? (
                      <Badge variant="default" className="max-sm:px-1">
                        Passed
                      </Badge>
                    ) : null}
                    {selfKnockedOut ? <Badge variant="danger">KO</Badge> : null}
                    {selfRank !== undefined ? <Badge variant="success">#{selfRank}</Badge> : null}
                  </div>
                  <div className="flex shrink-0 items-center justify-end">
                    {selectedIds.length > 0 ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => setSelectedIds([])}
                        className="shrink-0 whitespace-nowrap max-sm:px-1 max-sm:text-xs"
                      >
                        Clear ({selectedIds.length})
                      </Button>
                    ) : null}
                    <button
                      type="button"
                      aria-label="Beginner hints"
                      aria-pressed={hintsEnabled}
                      onClick={() => {
                        const next = !hintsEnabled;
                        setHintsEnabled(next);
                        setBeginnerHints(next);
                      }}
                      className={`min-h-[44px] w-[64px] sm:w-[76px] shrink-0 rounded-lg border px-2 text-xs ${hintsEnabled ? 'border-[#ffcf4a] bg-[#ffcf4a] text-[#231d4f]' : 'border-white/30 text-white'}`}
                    >
                      Hints {hintsEnabled ? <span aria-hidden="true">✓</span> : null}
                    </button>
                  </div>
                </div>

                <Hand
                  cards={handCards}
                  selectedIds={selectedIds}
                  {...(hints ? { disabledIds: hints.disabledIds } : {})}
                  onSelect={(ids) => {
                    setNotice(null);
                    setSelectedIds(ids);
                  }}
                  onChange={setHandCards}
                  sortOptions={THIRTEEN_SORT_OPTIONS}
                  disabled={submitting || selfInactive}
                />

                {/* Action Controls */}
                <div className="flex flex-col gap-1">
                  <div className="grid grid-cols-3 gap-2">
                    {hints?.recommendPass ? (
                      <Button
                        variant="primary"
                        size="md"
                        disabled={submitting}
                        loading={submitting}
                        onClick={handlePass}
                        className="col-span-3 max-sm:px-2 max-sm:text-xs"
                      >
                        Pass — no legal play
                      </Button>
                    ) : (
                      <>
                        <Button
                          variant="secondary"
                          size="md"
                          disabled={!passEval.canPass || submitting}
                          onClick={handlePass}
                          className="max-sm:px-2 max-sm:text-xs"
                        >
                          Pass
                        </Button>
                        <Button
                          variant="primary"
                          size="md"
                          disabled={!playEval.canPlay || submitting}
                          loading={submitting}
                          onClick={handlePlay}
                          className="col-span-2 max-sm:px-2 max-sm:text-xs"
                        >
                          {playEval.combo
                            ? `Play ${formatComboName(playEval.combo.kind, playEval.combo.length)}`
                            : 'Play'}
                        </Button>
                      </>
                    )}
                  </div>

                  <div className="flex h-[44px] items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p
                        role="status"
                        data-testid="pre-move-notice"
                        className="line-clamp-2 text-xs leading-tight text-[#ffe29a]"
                      >
                        {notice}
                      </p>
                      {notice ? null : hints?.recommendPass ||
                        (!playEval.canPlay && playEval.disabledReason) ? (
                        <p
                          data-testid="play-disabled-reason"
                          className="line-clamp-2 text-xs leading-tight text-[#d5f5e3]/90"
                        >
                          {hints?.recommendPass
                            ? 'Nothing in your hand can play, so pass'
                            : playEval.disabledReason}
                        </p>
                      ) : (
                        <span className="truncate text-xs font-medium text-[#86ecc2]">
                          {playEval.canPlay ? 'Ready to play' : ''}
                        </span>
                      )}
                    </div>

                    {!isMyTurn && !selfInactive ? (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={selectedIds.length === 0 || submitting}
                        onClick={handleStageSelected}
                        className="shrink-0 border border-white/20"
                      >
                        Stage pre-move
                      </Button>
                    ) : null}
                  </div>
                </div>
              </div>

              {/* Pre-move Staging Tray */}
              {!selfInactive ? (
                <StagingTray
                  cards={stagedCards}
                  stateVersion={version}
                  stagedAtVersion={null}
                  statusMessage={
                    notice ??
                    (staging.cardIds.length
                      ? 'Waiting for your turn — plays automatically when your turn arrives'
                      : undefined)
                  }
                  emptyMessage="Select cards and stage a pre-move to play automatically on your turn"
                  onClear={() => cancelPreMove('cleared by player')}
                  className="h-full"
                />
              ) : null}
            </div>
          )
        }
      />
    </div>
  );
}
