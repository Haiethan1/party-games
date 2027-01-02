import { OpponentSeat } from './OpponentSeat.js';
import { ThirteenTableCenter } from './ThirteenTableCenter.js';
import { SpectatorSeat } from './SpectatorSeat.js';
import { PlayerHandPanel } from './PlayerHandPanel.js';
import { ThirteenHeader, ThirteenPoints } from './ThirteenHeader.js';
import { useMediaQuery } from './useMediaQuery.js';
import { report } from '../lib/report.js';
import { ChatDockContext } from '../components/Chat.js';
import {
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import type { LobbyInfo } from '@party-games/platform';
import type { HandMotion, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import { CardTable, StagingTray, type HandMove, type PlayingCard } from '@party-games/ui-kit';
import {
  THIRTEEN_PLAYER_COUNT,
  evaluatePass,
  evaluateHints,
  evaluatePlaySelection,
  getOpponentSeats,
  getPlayerRank,
  mapOpponentsToTablePositions,
  reconcileHandOrder,
  toPlayingCards,
} from './logic.js';
import { getBeginnerHints } from './hints.js';
import {
  EMPTY_STAGING_STATE,
  clearStaging,
  advance,
  stageSelection,
  removeStage,
  type StagingState,
} from './staging.js';

// Mirrors NUDGE_SENDER_COOLDOWN_MS in packages/platform/src/rooms.ts; web cannot import server code.
const NUDGE_SENDER_COOLDOWN_MS = 30_000;
const nudgeCooldowns = new Map<string, { deadline: number; version: number }>();

function getActiveNudgeCooldown(key: string) {
  const entry = nudgeCooldowns.get(key);
  if (!entry) return null;
  if (entry.deadline <= Date.now()) {
    nudgeCooldowns.delete(key);
    return null;
  }
  return entry;
}

export interface ThirteenScreenProps {
  handMotions?: Record<string, HandMotion & { seq: number }>;
  onHandMotion?: (motion: HandMotion) => void;
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean;
  view: ThirteenView;
  version: number;
  onAction: (
    action: ThirteenAction,
    expectedVersion: number,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
  onNudge?: (expectedVersion: number) => Promise<{ ok: boolean; errorMessage?: string }>;
}

function isEmptyFelt(target: EventTarget | null, root: HTMLElement, table: HTMLElement | null) {
  if (!(target instanceof Element) || !root.contains(target)) return false;
  if (target === root) return true;
  if (table && target.contains(table)) return true;
  const opponents = root.querySelector('[data-testid="thirteen-opponents"]');
  if (target === opponents || (target.tagName === 'DIV' && target.parentElement === opponents)) {
    return true;
  }
  return Boolean(
    table?.contains(target) &&
    !target.closest(
      'button, a, summary, details, dialog, [data-card-id], [data-face-down], [role="alert"], [role="status"], [data-table-info]',
    ),
  );
}

/** Top-down card table Thirteen gameplay screen with face-down opponent fans, Hand, Play/Pass, and StagingTray. */
export function ThirteenScreen({
  room,
  playerId,
  spectating,
  view,
  version,
  onAction,
  onNudge,
  handMotions,
  onHandMotion,
}: ThirteenScreenProps) {
  const anchorId = spectating ? (view.players[0] ?? playerId) : playerId;
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const isShort = useMediaQuery('(max-height: 760px)');
  const isWide = useMediaQuery('(min-width: 1280px)');
  const [panelOpen, setPanelOpen] = useState(true);
  const hasSidePanel = !spectating || room.players.some((player) => player.score !== undefined);
  const docked = isWide && panelOpen && hasSidePanel;
  const setChatDock = useContext(ChatDockContext);
  const tableRef = useRef<HTMLDivElement>(null);
  const pointerStartedOnFelt = useRef(false);
  const screenRef = useRef<HTMLDivElement>(null);
  const playRef = useRef<HTMLDivElement>(null);
  const previousView = useRef(view);
  const [endingPlay, setEndingPlay] = useState<ThirteenView['lastPlay']>(null);
  useLayoutEffect(() => {
    const previous = previousView.current;
    if (previous === view) return;
    previousView.current = view;
    const actor = previous.currentTurn;
    const latest = view.earlierPlays.at(-1);
    if (
      !view.lastPlay &&
      actor &&
      latest?.player === actor &&
      (previous.handCounts[actor] ?? 0) > (view.handCounts[actor] ?? 0) &&
      view.earlierPlays.length > previous.earlierPlays.length
    ) {
      setEndingPlay(latest);
    } else if (view.lastPlay) setEndingPlay(null);
  }, [view]);
  const [tableWidth, setTableWidth] = useState<number | null>(null);
  const [handCards, setHandCards] = useState<PlayingCard[]>(() =>
    reconcileHandOrder([], view.hand),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [raisedIds, setRaisedIds] = useState<string[]>([]);
  const pendingMotion = useRef<HandMotion | null>(null);
  const motionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastMotionTime = useRef(0);
  const lastSentMotion = useRef<HandMotion | null>(null);
  const nextMove = useRef<HandMove | undefined>(undefined);
  const sendMotion = useRef(onHandMotion);
  sendMotion.current = onHandMotion;
  const [staging, setStaging] = useState<StagingState>(EMPTY_STAGING_STATE);
  const [notice, setNotice] = useState<string | null>(null);
  const stagingRef = useRef(staging);
  stagingRef.current = staging;
  const autoSubmitting = useRef(false);
  const [submitting, setSubmitting] = useState(false);
  const [nudgePending, setNudgePending] = useState(false);
  const nudgeKey = `${room.code}:${playerId}`;
  const [nudgeCooldown, setNudgeCooldown] = useState<{ deadline: number; version: number } | null>(
    () => getActiveNudgeCooldown(nudgeKey),
  );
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
    setRaisedIds((prev) => prev.filter((id) => handSet.has(id)));
  }, [handKey]);

  useEffect(() => {
    if (spectating || view.over || !view.hand.length || !onHandMotion) {
      if (motionTimer.current) clearTimeout(motionTimer.current);
      motionTimer.current = null;
      pendingMotion.current = null;
      nextMove.current = undefined;
      lastSentMotion.current = null;
      return;
    }
    const handSet = new Set(view.hand);
    if (
      handCards.length !== view.hand.length ||
      handCards.some((card) => !handSet.has(card.id)) ||
      raisedIds.some((id) => !handSet.has(id))
    ) {
      if (motionTimer.current) clearTimeout(motionTimer.current);
      motionTimer.current = null;
      pendingMotion.current = null;
      nextMove.current = undefined;
      return;
    }
    const count = handCards.length;
    const raised = handCards.flatMap((card, index) => (raisedIds.includes(card.id) ? [index] : []));
    const move =
      nextMove.current ??
      (pendingMotion.current?.count === count ? pendingMotion.current.move : undefined);
    nextMove.current = undefined;
    pendingMotion.current = { count, raised, ...(move ? { move } : {}) };
    if (motionTimer.current) return;
    const flush = () => {
      motionTimer.current = null;
      const pending = pendingMotion.current;
      pendingMotion.current = null;
      const last = lastSentMotion.current;
      if (
        pending &&
        (pending.move ||
          !last ||
          pending.count !== last.count ||
          pending.raised.length !== last.raised.length ||
          pending.raised.some((index, i) => index !== last.raised[i]))
      ) {
        lastSentMotion.current = pending;
        lastMotionTime.current = Date.now();
        sendMotion.current?.(pending);
      }
    };
    const delay = Math.max(0, 250 - (Date.now() - lastMotionTime.current));
    if (delay === 0) flush();
    else motionTimer.current = setTimeout(flush, delay);
  }, [handCards, raisedIds, handKey, spectating, view.over, Boolean(onHandMotion)]);

  useEffect(
    () => () => {
      if (motionTimer.current) clearTimeout(motionTimer.current);
    },
    [],
  );

  // Clear action error when version advances.
  useEffect(() => {
    setErrorReason(null);
  }, [version]);

  useEffect(() => {
    setNudgeCooldown(getActiveNudgeCooldown(nudgeKey));
  }, [nudgeKey]);

  useEffect(() => {
    if (!nudgeCooldown) return;
    const remaining = nudgeCooldown.deadline - Date.now();
    if (remaining <= 0) {
      nudgeCooldowns.delete(nudgeKey);
      setNudgeCooldown(null);
      return;
    }
    const timer = setTimeout(() => {
      nudgeCooldowns.delete(nudgeKey);
      setNudgeCooldown(null);
    }, remaining);
    return () => clearTimeout(timer);
  }, [nudgeCooldown, nudgeKey]);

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
    const animatedPlay = view.lastPlay ?? endingPlay;
    if (!center || !screen || !animatedPlay) return;
    const origin =
      animatedPlay.player === anchorId
        ? screen.querySelector<HTMLElement>('[data-hand-origin]')
        : Array.from(screen.querySelectorAll<HTMLElement>('[data-player-id]')).find(
            (seat) => seat.dataset.playerId === animatedPlay.player,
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
  }, [anchorId, lastPlayKey, isDesktop, endingPlay]);
  const stagedCards = useMemo(() => toPlayingCards(staging.cardIds), [staging.cardIds]);

  const currentTurnPlayer = view.currentTurn ? playerMap.get(view.currentTurn) : undefined;
  const currentTurnName = view.currentTurn ? (currentTurnPlayer?.name ?? view.currentTurn) : null;
  const canNudge = Boolean(
    onNudge &&
    !spectating &&
    !view.over &&
    view.currentTurn !== null &&
    view.currentTurn !== playerId &&
    currentTurnPlayer &&
    !currentTurnPlayer.isBot &&
    currentTurnPlayer.connected,
  );
  const nudged = nudgeCooldown?.version === version;
  const nudgeDisabled = nudgePending || nudgeCooldown !== null;
  const handleNudge = () => {
    if (!onNudge || !canNudge || nudgeDisabled) return;
    const sentVersion = version;
    const key = nudgeKey;
    setNudgePending(true);
    void onNudge(sentVersion)
      .then((res) => {
        if (res.ok) {
          const entry = { deadline: Date.now() + NUDGE_SENDER_COOLDOWN_MS, version: sentVersion };
          nudgeCooldowns.set(key, entry);
          setNudgeCooldown(entry);
        }
      })
      .finally(() => {
        setNudgePending(false);
      });
  };
  const lastPlayPlayerName = view.lastPlay
    ? (playerMap.get(view.lastPlay.player)?.name ?? view.lastPlay.player)
    : null;

  const submitAction = async (action: ThirteenAction, auto = false) => {
    if (submitting) {
      return;
    }
    autoSubmitting.current = auto;
    setSubmitting(true);
    setErrorReason(null);
    setNotice(null);
    try {
      const res = await onAction(action, version);
      if (!res.ok) {
        const reason = res.errorMessage ?? 'Action rejected';
        setErrorReason(reason);
        if (auto) cancelPreMove(`could not be played: ${reason}`);
        return;
      }
      if (action.type === 'play') {
        const played = new Set(action.cards);
        setSelectedIds((prev) => prev.filter((id) => !played.has(id)));
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Action failed';
      setErrorReason(reason);
      if (auto) cancelPreMove(`could not be played: ${reason}`);
    } finally {
      autoSubmitting.current = false;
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

  const handleStageSelected = (when: 'follow' | 'lead') => {
    if (selectedIds.length === 0 || selfInactive) {
      return;
    }
    if (selectedIds.some((id) => stagingRef.current.cardIds.includes(id))) {
      setNotice('Already queued');
      return;
    }
    setNotice(null);
    const next = stageSelection(
      selectedIds,
      view.hand,
      version,
      view.lastPlay !== null,
      stagingRef.current,
      when,
      playerId,
      view.players,
    );
    stagingRef.current = next;
    setStaging(next);
    setSelectedIds([]);
  };

  const cancelPreMove = (reason: string, clear = true) => {
    if (reason !== 'cleared by player') {
      const codes: Record<string, string> = {
        'missed a table update': 'missed-update',
        'staged cards are no longer in your hand': 'cards-changed',
        'you were knocked out': 'knocked-out',
        'you finished': 'finished',
        'the game is over': 'game-over',
        'the trick reset': 'trick-reset',
        'your seat changed': 'seat-changed',
        'another player leads': 'lead-lost',
        'the pile is still active': 'pile-active',
        'another action is still submitting': 'action-pending',
      };
      report(
        'premove',
        reason.startsWith('could not be played: ') ? 'rejected' : (codes[reason] ?? 'unplayable'),
      );
    }
    console.info(`[pre-move cancelled] ${reason}`);
    if (clear) {
      stagingRef.current = clearStaging();
      setStaging(clearStaging());
    }
    setNotice(`Pre-move cancelled: ${reason}`);
  };

  useEffect(() => {
    if (submitting && autoSubmitting.current) return;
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
      const remaining = removeStage(stagingRef.current, 0);
      // Our auto-submitted play will be on the pile at the next version.
      const next = remaining.stages.length
        ? { ...remaining, seenVersion: version, hadLastPlay: true }
        : remaining;
      stagingRef.current = next;
      setStaging(next);
      void submitAction(result.action, true);
    }
  }, [version, view, playerId, submitting]);

  if (!isValidFourPlayerState) {
    return (
      <div
        data-testid="thirteen-invalid-state"
        role="alert"
        className="flex flex-col gap-3 pg-animate-fade-in"
      >
        <div className="rounded-[14px] border border-(--pg-danger)/45 bg-(--pg-danger-inset)/65 p-4 text-center">
          <p className="font-display text-sm font-semibold text-(--pg-danger-text-pale)">
            Invalid Thirteen game state
          </p>
          <p className="mt-1 text-xs text-(--pg-text-muted)">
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
    const seatNode = (
      <OpponentSeat
        key={oppId}
        slot={slot}
        playerMap={playerMap}
        view={view}
        isDesktop={isDesktop}
        isShort={isShort}
        spectating={spectating}
        motion={handMotions?.[oppId]}
      />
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

  const tray =
    !spectating && !selfInactive ? (
      <StagingTray
        compactEmpty
        cards={stagedCards}
        stages={staging.stages.map((stage) => ({
          when: stage.when,
          cards: stagedCards.filter((card) => stage.cardIds.includes(card.id)),
        }))}
        onRemoveStage={(index) => {
          const next = removeStage(stagingRef.current, index);
          stagingRef.current = next;
          setStaging(next);
        }}
        stateVersion={version}
        stagedAtVersion={null}
        statusMessage={
          notice ??
          (staging.stages[0]?.when === 'lead'
            ? 'Plays only if you lead the next pile; otherwise the queue stops'
            : staging.stages[0]?.when === 'follow'
              ? 'Waiting for your turn — plays automatically when your turn arrives'
              : undefined)
        }
        onClear={() => cancelPreMove('cleared by player')}
      />
    ) : null;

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
      <ThirteenHeader
        room={room}
        view={view}
        playerMap={playerMap}
        turnDeadline={turnDeadline}
        isMyTurn={isMyTurn}
        currentTurnName={currentTurnName}
        isWide={isWide && hasSidePanel}
        docked={docked}
        togglePanel={() => setPanelOpen((open) => !open)}
      />

      {/* Top-down green felt table */}
      <div
        className={docked ? 'grid grid-cols-[minmax(0,1fr)_300px] items-start gap-2' : 'min-w-0'}
      >
        <CardTable
          onPointerDown={(event) => {
            pointerStartedOnFelt.current = isEmptyFelt(
              event.target,
              event.currentTarget,
              tableRef.current,
            );
          }}
          onClick={(event) => {
            const onFelt = isEmptyFelt(event.target, event.currentTarget, tableRef.current);
            if (pointerStartedOnFelt.current && onFelt) setSelectedIds([]);
            pointerStartedOnFelt.current = false;
          }}
          className="max-sm:p-0.5"
          opponentsTestId="thirteen-opponents"
          topSeat={topSeat}
          leftSeat={leftSeat}
          rightSeat={rightSeat}
          center={
            <ThirteenTableCenter
              endingPlay={endingPlay}
              clearEndingPlay={() => setEndingPlay(null)}
              tableRef={tableRef}
              playRef={playRef}
              view={view}
              selfId={spectating ? null : playerId}
              lastPlayPlayerName={lastPlayPlayerName}
              lastPlayCards={lastPlayCards}
              lastPlayKey={lastPlayKey}
              tableWidth={tableWidth}
              errorReason={errorReason}
              selfKnockedOut={selfKnockedOut}
              selfRank={selfRank}
              latestTransfer={latestTransfer}
              playerMap={playerMap}
              currentTurnName={currentTurnName}
              canNudge={canNudge}
              nudgeDisabled={nudgeDisabled}
              nudged={nudged}
              onNudge={handleNudge}
            />
          }
          bottom={
            spectating ? (
              <SpectatorSeat
                playerMap={playerMap}
                anchorId={anchorId}
                view={view}
                motion={handMotions?.[anchorId]}
              />
            ) : (
              <PlayerHandPanel
                tray={docked ? null : tray}
                selfInactive={selfInactive}
                playerId={playerId}
                lastPlayPlayerName={lastPlayPlayerName}
                view={view}
                selfPassed={selfPassed}
                selfKnockedOut={selfKnockedOut}
                selfRank={selfRank}
                selectedIds={selectedIds}
                setSelectedIds={setSelectedIds}
                raisedIds={raisedIds}
                setRaisedIds={setRaisedIds}
                hintsEnabled={hintsEnabled}
                setHintsEnabled={setHintsEnabled}
                handCards={handCards}
                onHandOrderChange={(cards, move) => {
                  nextMove.current = move;
                  setHandCards(cards);
                }}
                hints={hints}
                setNotice={setNotice}
                submitting={submitting}
                handlePass={handlePass}
                passEval={passEval}
                playEval={playEval}
                handlePlay={handlePlay}
                notice={notice}
                isMyTurn={isMyTurn}
                handleStageSelected={handleStageSelected}
              />
            )
          }
        />
        {docked ? (
          <aside className="flex min-w-0 flex-col gap-2" aria-label="Side panel">
            {room.players.some((player) => player.score !== undefined) ? (
              <ThirteenPoints
                view={view}
                playerMap={playerMap}
                className="rounded-lg bg-(--pg-surface-2) p-3 text-xs text-(--pg-text)"
              />
            ) : null}
            <div ref={setChatDock} className="empty:hidden" />
            {tray}
          </aside>
        ) : null}
      </div>
    </div>
  );
}
