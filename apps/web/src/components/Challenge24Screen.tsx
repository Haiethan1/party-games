import { ChatBubble } from './Chat.js';
import { useEffect, useMemo, useReducer, useRef, useState, type MouseEvent } from 'react';
import type { Challenge24View } from '@party-games/challenge24';
import type { LobbyInfo } from '@party-games/platform';
import {
  BackspaceIcon,
  Badge,
  Button,
  NumberTile,
  Panel,
  PlayerChip,
  Pool,
  Timer,
} from '@party-games/ui-kit';
import {
  buildDisplayExpression,
  buildServerExpression,
  builderReducer,
  createBuilderState,
  formatDisplayExpression,
  isTileUsed,
  type BuilderOperator,
} from '../game24/builder.js';

export interface LastRoundResultProps {
  view: Challenge24View;
  players: LobbyInfo['players'];
  playerId: string;
  reserveSpace?: boolean;
  className?: string;
}

/** Shows the previous round's solver and accepted expression (or nobody solved it). */
export function LastRoundResult({
  view,
  players,
  playerId,
  reserveSpace = false,
  className = '',
}: LastRoundResultProps) {
  const { lastRound } = view;
  if (!lastRound) {
    return reserveSpace ? (
      <p
        data-testid="last-round-result"
        aria-hidden="true"
        className={`min-h-5 text-xs sm:text-sm ${className}`}
      >
        &nbsp;
      </p>
    ) : null;
  }

  let text: string;
  if (lastRound.winner === null || lastRound.expression === null) {
    text = `Nobody solved round ${view.round}`;
  } else {
    const solverName =
      lastRound.winner === playerId
        ? 'You'
        : (players.find((p) => p.id === lastRound.winner)?.name ?? lastRound.winner);
    text = `${solverName} solved round ${view.round}: ${formatDisplayExpression(lastRound.expression)}`;
  }

  return (
    <p
      data-testid="last-round-result"
      className={`min-h-5 text-xs sm:text-sm font-medium text-(--pg-text-muted) break-words ${className}`}
    >
      {text}
    </p>
  );
}

export interface Challenge24ScreenProps {
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean | undefined;
  view: Challenge24View;
  version: number;
  bumpedPlayerId: string | null;
  onSubmitAnswer: (
    expression: string,
    expectedVersion: number,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
}

interface OperatorButtonSpec {
  op: BuilderOperator;
  label: string;
  ariaLabel: string;
  shortcuts: string;
}

const OPERATORS: readonly OperatorButtonSpec[] = [
  { op: '+', label: '+', ariaLabel: 'Plus', shortcuts: 'Plus' },
  { op: '-', label: '−', ariaLabel: 'Minus', shortcuts: '-' },
  { op: '*', label: '×', ariaLabel: 'Multiply', shortcuts: '* x X' },
  { op: '/', label: '÷', ariaLabel: 'Divide', shortcuts: '/' },
  { op: '(', label: '(', ariaLabel: 'Open parenthesis', shortcuts: '(' },
  { op: ')', label: ')', ariaLabel: 'Close parenthesis', shortcuts: ')' },
];

/** Active Challenge 24 gameplay screen with 4 number tiles, expression bar, and keypad. */
export function Challenge24Screen({
  room,
  playerId,
  spectating,
  view,
  version,
  bumpedPlayerId,
  onSubmitAnswer,
}: Challenge24ScreenProps) {
  const [builder, dispatch] = useReducer(builderReducer, view.hand, createBuilderState);
  const [submitting, setSubmitting] = useState(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [shakeCount, setShakeCount] = useState(0);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const restoreFocusRef = useRef(false);

  const focusBoardIfInsideOrBody = () => {
    if (spectating) return;
    const board = boardRef.current;
    if (!board) return;
    const active = document.activeElement;
    if (!active || active === document.body || board.contains(active)) {
      board.focus({ preventScroll: true });
    }
  };

  // Keep mouse clicks from holding focus on tiles/keypad so Enter submits instead of re-pressing them.
  const focusBoardOnMouseDown = (e: MouseEvent) => {
    e.preventDefault();
    if (!spectating) {
      boardRef.current?.focus({ preventScroll: true });
    }
  };

  const handKey = view.hand.join(',');
  // The server sends time left; counting from when it arrived avoids clock differences.
  const turnDeadline = useMemo(
    () => Date.now() + (room.turnLeftMs ?? 0),
    [room.turnLeftMs, version],
  );

  // Reset input builder whenever the round or hand changes, and focus the board for keyboard play.
  useEffect(() => {
    dispatch({ type: 'resetHand', hand: view.hand });
    setErrorReason(null);
    focusBoardIfInsideOrBody();
  }, [view.round, handKey, spectating]);

  // Restore focus to the board when a control activation leaves focus on body or a now-disabled button.
  useEffect(() => {
    if (spectating) return;
    const board = boardRef.current;
    if (!board) return;
    const active = document.activeElement;
    const shouldRestore =
      restoreFocusRef.current &&
      (!active ||
        active === document.body ||
        (board.contains(active) && active instanceof HTMLButtonElement && active.disabled));
    restoreFocusRef.current = false;
    if (shouldRestore) {
      board.focus({ preventScroll: true });
    }
  });

  const serverExpression = buildServerExpression(builder.tokens);
  const displayExpression = buildDisplayExpression(builder.tokens);
  const pendingDisplay = builder.pending ? `${builder.pending}…` : '';
  const expressionText = pendingDisplay
    ? displayExpression
      ? displayExpression.endsWith('(')
        ? `${displayExpression}${pendingDisplay}`
        : `${displayExpression} ${pendingDisplay}`
      : pendingDisplay
    : displayExpression;
  const canSubmit = builder.tokens.length > 0 && !builder.pending && !submitting;

  const triggerSubmit = async () => {
    if (!canSubmit) {
      return;
    }
    restoreFocusRef.current = true;
    setSubmitting(true);
    setErrorReason(null);
    const result = await onSubmitAnswer(serverExpression, version);
    setSubmitting(false);
    if (!result.ok) {
      setErrorReason(result.errorMessage ?? 'Invalid expression');
      setShakeCount((c) => c + 1);
    }
  };

  // Optional desktop keyboard shortcuts that never interfere with focused buttons.
  useEffect(() => {
    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      const target = e.target;
      if (
        (target instanceof Element &&
          target.closest('[aria-label="Room chat"], [role="dialog"], [role="menu"]')) ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        restoreFocusRef.current = true;
        setErrorReason(null);
        dispatch({ type: 'backspace' });
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        restoreFocusRef.current = true;
        setErrorReason(null);
        dispatch({ type: 'clear' });
        return;
      }
      if (e.key === 'Enter') {
        if (target instanceof Element && target.closest('button, a, summary')) {
          return;
        }
        e.preventDefault();
        void triggerSubmit();
        return;
      }
      const board = boardRef.current;
      if (e.key.length === 1 && (!board || !(target instanceof Node) || !board.contains(target))) {
        return;
      }
      // Typing leaves the tabbed button, so the next Enter submits instead of pressing it.
      if (/^[0-9x+\-*/()]$/i.test(e.key)) {
        board?.focus({ preventScroll: true });
      }
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        restoreFocusRef.current = true;
        setErrorReason(null);
        dispatch({ type: 'typeDigit', digit: e.key });
        return;
      }
      if (e.key === 'x' || e.key === 'X') {
        e.preventDefault();
        setErrorReason(null);
        dispatch({ type: 'tapOperator', op: '*' });
        return;
      }
      if (
        e.key === '+' ||
        e.key === '-' ||
        e.key === '*' ||
        e.key === '/' ||
        e.key === '(' ||
        e.key === ')'
      ) {
        e.preventDefault();
        setErrorReason(null);
        dispatch({ type: 'tapOperator', op: e.key });
      }
    };
    if (spectating) return;
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const roundNumber = Math.min(view.round + 1, view.rounds);

  return (
    // No ring: focused by script and not a Tab stop, so one would box the whole screen on load.
    <div
      ref={boardRef}
      tabIndex={-1}
      role="group"
      aria-label="Puzzle"
      className="flex flex-col gap-3 sm:gap-3.5 lg:grid lg:grid-cols-[minmax(0,1fr)_18rem] lg:grid-rows-[auto_auto_1fr] lg:items-start lg:gap-x-5 lg:gap-y-4 pg-animate-fade-in outline-none"
    >
      {/* Header & Round */}
      <div className="flex flex-wrap items-center justify-between gap-2 lg:col-span-2">
        <div className="flex items-center gap-2">
          <Badge variant="default">Challenge 24</Badge>
          <span className="font-sans text-xs font-medium tracking-wider text-(--pg-text-muted) tabular-nums">
            {room.code}
          </span>
        </div>
        <div className="flex items-center gap-2">
          {room.turnMs && room.turnLeftMs !== undefined && !view.over ? (
            <Timer
              deadlineMs={turnDeadline}
              durationMs={room.turnMs}
              size={44}
              data-testid="game24-turn-timer"
            />
          ) : null}
          <Badge variant="default" data-testid="round-indicator" className="tabular-nums">
            Round {roundNumber} / {view.rounds}
          </Badge>
        </div>
      </div>

      {/* Pool & Scoreboard */}
      <div className="flex flex-wrap items-center gap-2 lg:contents">
        <Pool points={view.pool} className="lg:col-start-2 lg:row-start-2 lg:w-full" />
        <div
          className="flex basis-full flex-wrap items-center gap-2 min-w-0 sm:flex-1 sm:basis-0 lg:col-start-2 lg:row-start-3 lg:flex-col lg:flex-nowrap lg:items-stretch"
          aria-label="Scoreboard"
          data-testid="scoreboard"
        >
          {room.players.map((p) => (
            <div key={p.id} className="relative flex flex-1 min-w-[132px] lg:flex-none lg:min-w-0">
              <ChatBubble playerId={p.id} />
              <PlayerChip
                name={p.name}
                avatar={p.avatar}
                isHost={p.id === room.host}
                connected={p.connected}
                isSelf={p.id === playerId}
                score={view.wins[p.id] ?? 0}
                scoreBump={bumpedPlayerId === p.id}
                className="flex-1 min-w-[132px] lg:min-w-0"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Main Board */}
      <Panel
        variant="elevated"
        className="flex flex-col gap-3.5 p-3.5 sm:p-5 lg:col-start-1 lg:row-start-2 lg:row-span-2 lg:gap-4"
      >
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <h1 className="font-display text-lg sm:text-xl font-bold text-(--pg-text)">
              Make <span className="tabular-nums">24</span>
            </h1>
            <span className="text-xs text-(--pg-text-muted)">Use each number once</span>
          </div>
          <LastRoundResult view={view} players={room.players} playerId={playerId} reserveSpace />
        </div>

        {/* 4 Number Tiles */}
        <div
          key={`hand-${view.round}`}
          className="grid grid-cols-4 gap-2 sm:gap-3.5"
          role="group"
          aria-label="Hand numbers"
          onMouseDown={spectating ? undefined : focusBoardOnMouseDown}
        >
          {view.hand.map((num, idx) => {
            const used = isTileUsed(builder, idx);
            return spectating ? (
              <span
                key={`${view.round}-${idx}`}
                className="flex min-h-[60px] items-center justify-center rounded-[14px] border border-(--pg-border) bg-(--pg-surface-2) font-sans text-2xl font-bold text-(--pg-text) tabular-nums"
              >
                {num}
              </span>
            ) : (
              <NumberTile
                key={`${view.round}-${idx}`}
                value={num}
                tileState={used ? 'used' : 'idle'}
                data-testid={`number-tile-${idx}`}
                data-tile-value={num}
                aria-label={`Number ${num}${used ? ', used' : ''}`}
                aria-keyshortcuts={num < 10 ? String(num) : undefined}
                style={{ animationDelay: `${idx * 45}ms` }}
                className="pg-animate-pop-in"
                onClick={() => {
                  restoreFocusRef.current = true;
                  setErrorReason(null);
                  dispatch({ type: 'tapTile', tileIndex: idx });
                }}
              />
            );
          })}
        </div>

        {!spectating && (
          <>
            {/* Expression Bar */}
            <div className="flex flex-col gap-1.5">
              <div
                key={shakeCount}
                data-testid="expression-bar"
                aria-label="Expression"
                className={[
                  'flex min-h-[56px] items-center justify-center rounded-[14px] border px-3.5 py-2.5 text-center',
                  'bg-(--pg-bg)/80 font-sans text-2xl sm:text-3xl font-semibold tracking-wide tabular-nums break-all',
                  errorReason
                    ? 'border-(--pg-danger) text-(--pg-text) pg-animate-shake'
                    : expressionText
                      ? 'border-(--pg-border-strong) text-(--pg-text)'
                      : 'border-(--pg-border) text-(--pg-text-muted)',
                ].join(' ')}
              >
                {expressionText ? (
                  <span>{expressionText}</span>
                ) : (
                  <span className="break-normal font-sans text-sm font-normal text-(--pg-text-muted)">
                    Tap or type numbers and operators to make 24
                  </span>
                )}
              </div>

              {errorReason ? (
                <p
                  role="alert"
                  data-testid="answer-error"
                  className="text-center text-xs sm:text-sm font-medium text-(--pg-danger-text-strong)"
                >
                  {errorReason}
                </p>
              ) : null}
            </div>

            {/* Keypad */}
            <div
              className="flex flex-col gap-2.5"
              role="group"
              aria-label="Expression keypad"
              onMouseDown={focusBoardOnMouseDown}
            >
              <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
                {OPERATORS.map(({ op, label, ariaLabel, shortcuts }) => (
                  <button
                    key={op}
                    type="button"
                    aria-label={ariaLabel}
                    aria-keyshortcuts={shortcuts}
                    onClick={() => {
                      restoreFocusRef.current = true;
                      setErrorReason(null);
                      dispatch({ type: 'tapOperator', op });
                    }}
                    className="flex min-h-[48px] items-center justify-center rounded-[14px] border border-(--pg-border) bg-(--pg-surface-2) font-sans text-xl sm:text-2xl font-semibold text-(--pg-text) transition-colors duration-150 hover:bg-(--pg-surface-3) hover:border-(--pg-border-strong) active:translate-y-px focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--pg-focus-ring) cursor-pointer select-none"
                  >
                    {label}
                  </button>
                ))}
              </div>

              <div className="grid grid-cols-4 gap-2">
                <Button
                  variant="secondary"
                  size="md"
                  aria-keyshortcuts="Backspace"
                  disabled={builder.tokens.length === 0 && !builder.pending}
                  onClick={() => {
                    restoreFocusRef.current = true;
                    setErrorReason(null);
                    dispatch({ type: 'backspace' });
                  }}
                >
                  <BackspaceIcon size={19} className="sm:hidden" />
                  <span className="sr-only sm:not-sr-only">Backspace</span>
                </Button>

                <Button
                  variant="ghost"
                  size="md"
                  aria-keyshortcuts="Escape"
                  disabled={builder.tokens.length === 0 && !builder.pending}
                  onClick={() => {
                    restoreFocusRef.current = true;
                    setErrorReason(null);
                    dispatch({ type: 'clear' });
                  }}
                  className="border border-(--pg-overlay)/12!"
                >
                  Clear
                </Button>

                <Button
                  variant="primary"
                  size="lg"
                  aria-keyshortcuts="Enter"
                  loading={submitting}
                  disabled={!canSubmit}
                  onClick={() => void triggerSubmit()}
                  className="col-span-2"
                >
                  Submit
                </Button>
              </div>
            </div>

            <p className="hidden lg:block text-center text-xs text-(--pg-text-muted)">
              Keys: digits · + − × (x or *) ÷ (/) · ( ) · Backspace = undo · Esc = clear · Enter =
              submit
            </p>
          </>
        )}
      </Panel>
    </div>
  );
}
