import { ChatBubble } from './Chat.js';
import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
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
  isTileUsed,
  type BuilderOperator,
} from '../game24/builder.js';

export interface Challenge24ScreenProps {
  room: LobbyInfo;
  playerId: string;
  spectating?: boolean | undefined;
  view: Challenge24View;
  version: number;
  bumpedPlayerId: string | null;
  seatConfirmed?: boolean | undefined;
  onSubmitAnswer: (
    expression: string,
    expectedVersion: number,
  ) => Promise<{ ok: boolean; errorMessage?: string }>;
}

interface OperatorButtonSpec {
  op: BuilderOperator;
  label: string;
  ariaLabel: string;
}

const OPERATORS: readonly OperatorButtonSpec[] = [
  { op: '+', label: '+', ariaLabel: 'Plus' },
  { op: '-', label: '−', ariaLabel: 'Minus' },
  { op: '*', label: '×', ariaLabel: 'Multiply' },
  { op: '/', label: '÷', ariaLabel: 'Divide' },
  { op: '(', label: '(', ariaLabel: 'Open parenthesis' },
  { op: ')', label: ')', ariaLabel: 'Close parenthesis' },
];

/** Active Challenge 24 gameplay screen with 4 number tiles, expression bar, and keypad. */
export function Challenge24Screen({
  room,
  playerId,
  spectating,
  view,
  version,
  bumpedPlayerId,
  seatConfirmed = true,
  onSubmitAnswer,
}: Challenge24ScreenProps) {
  const [builder, dispatch] = useReducer(builderReducer, view.hand, createBuilderState);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [errorReason, setErrorReason] = useState<string | null>(null);
  const [shakeCount, setShakeCount] = useState(0);

  const handKey = view.hand.join(',');
  // The server sends time left; counting from when it arrived avoids clock differences.
  const turnDeadline = useMemo(
    () => Date.now() + (room.turnLeftMs ?? 0),
    [room.turnLeftMs, version],
  );

  // Reset input builder whenever the round or hand changes.
  useEffect(() => {
    dispatch({ type: 'resetHand', hand: view.hand });
    setErrorReason(null);
  }, [view.round, handKey]);

  const serverExpression = buildServerExpression(builder.tokens);
  const displayExpression = buildDisplayExpression(builder.tokens);
  const canSubmit = builder.tokens.length > 0 && !submitting && seatConfirmed;

  const triggerSubmit = async () => {
    if (!canSubmit || submittingRef.current) {
      return;
    }
    submittingRef.current = true;
    setSubmitting(true);
    setErrorReason(null);
    const result = await onSubmitAnswer(serverExpression, version);
    submittingRef.current = false;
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
        (target instanceof Element && target.closest('[aria-label="Room chat"]')) ||
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        setErrorReason(null);
        dispatch({ type: 'backspace' });
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setErrorReason(null);
        dispatch({ type: 'clear' });
        return;
      }
      if (e.key === 'Enter' && !(target instanceof HTMLButtonElement)) {
        e.preventDefault();
        void triggerSubmit();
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
    <div className="flex flex-col gap-3 sm:gap-3.5 pg-animate-fade-in">
      {/* Header & Round */}
      <div className="flex flex-wrap items-center justify-between gap-2">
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
      <div className="flex flex-wrap items-center gap-2">
        <Pool points={view.pool} />
        <div
          className="flex basis-full flex-wrap items-center gap-2 min-w-0 sm:flex-1 sm:basis-0"
          aria-label="Scoreboard"
          data-testid="scoreboard"
        >
          {room.players.map((p) => (
            <div key={p.id} className="relative flex flex-1 min-w-[132px]">
              <ChatBubble playerId={p.id} />
              <PlayerChip
                name={p.name}
                avatar={p.avatar}
                isHost={p.id === room.host}
                connected={p.connected}
                isSelf={p.id === playerId}
                score={view.wins[p.id] ?? 0}
                scoreBump={bumpedPlayerId === p.id}
                className="flex-1 min-w-[132px]"
              />
            </div>
          ))}
        </div>
      </div>

      {/* Main Board */}
      <Panel variant="elevated" className="flex flex-col gap-3.5 p-3.5 sm:p-5">
        <div className="flex items-center justify-between gap-2">
          <h1 className="font-display text-lg sm:text-xl font-bold text-(--pg-text)">
            Make <span className="tabular-nums">24</span>
          </h1>
          <span className="text-xs text-(--pg-text-muted)">Use each number once</span>
        </div>

        {/* 4 Number Tiles */}
        <div
          key={`hand-${view.round}`}
          className="grid grid-cols-4 gap-2 sm:gap-3.5"
          role="group"
          aria-label="Hand numbers"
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
                style={{ animationDelay: `${idx * 45}ms` }}
                className="pg-animate-pop-in"
                onClick={() => {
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
                    : builder.tokens.length > 0
                      ? 'border-(--pg-border-strong) text-(--pg-text)'
                      : 'border-(--pg-border) text-(--pg-text-muted)',
                ].join(' ')}
              >
                {displayExpression ? (
                  <span>{displayExpression}</span>
                ) : (
                  <span className="font-sans text-sm font-normal text-(--pg-text-muted)">
                    Tap numbers and operators to make 24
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
            <div className="flex flex-col gap-2.5" role="group" aria-label="Expression keypad">
              <div className="grid grid-cols-6 gap-1.5 sm:gap-2">
                {OPERATORS.map(({ op, label, ariaLabel }) => (
                  <button
                    key={op}
                    type="button"
                    aria-label={ariaLabel}
                    onClick={() => {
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
                  disabled={builder.tokens.length === 0}
                  onClick={() => {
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
                  disabled={builder.tokens.length === 0}
                  onClick={() => {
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
                  loading={submitting}
                  disabled={!canSubmit}
                  onClick={() => void triggerSubmit()}
                  className="col-span-2"
                >
                  Submit
                </Button>
              </div>
            </div>
          </>
        )}
      </Panel>
    </div>
  );
}
