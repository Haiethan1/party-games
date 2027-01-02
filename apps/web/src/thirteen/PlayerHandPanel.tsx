import { useState, type Dispatch, type SetStateAction } from 'react';
import type { ThirteenView } from '@party-games/thirteen';
import {
  Badge,
  Button,
  Hand,
  StagingTray,
  compareThirteenByRank,
  compareThirteenBySuit,
  type HandSortOption,
  type HandMove,
  type PlayingCard,
} from '@party-games/ui-kit';
import { ChatBubble } from '../components/Chat.js';
import {
  beginnerHint,
  formatComboName,
  type PlayEvaluation,
  type PassEvaluation,
} from './logic.js';
import { setBeginnerHints } from './hints.js';
import type { StagingState } from './staging.js';

const THIRTEEN_SORT_OPTIONS: readonly HandSortOption[] = [
  { id: 'rank', label: 'Rank (13)', comparator: compareThirteenByRank },
  { id: 'suit', label: 'Suit', comparator: compareThirteenBySuit },
];

export function PlayerHandPanel({
  selfInactive,
  playerId,
  lastPlayPlayerName,
  view,
  selfPassed,
  selfKnockedOut,
  selfRank,
  selectedIds,
  setSelectedIds,
  raisedIds,
  setRaisedIds,
  hintsEnabled,
  setHintsEnabled,
  handCards,
  onHandOrderChange,
  hints,
  setNotice,
  submitting,
  handlePass,
  passEval,
  playEval,
  handlePlay,
  notice,
  isMyTurn,
  handleStageSelected,
  handleStagePass,
  stagedCards,
  version,
  staging,
  cancelPreMove,
  onRemoveStage,
}: {
  selfInactive: boolean;
  playerId: string;
  lastPlayPlayerName: string | null;
  view: ThirteenView;
  selfPassed: boolean;
  selfKnockedOut: boolean;
  selfRank: number | undefined;
  selectedIds: string[];
  setSelectedIds: Dispatch<SetStateAction<string[]>>;
  raisedIds: string[];
  setRaisedIds: Dispatch<SetStateAction<string[]>>;
  hintsEnabled: boolean;
  setHintsEnabled: Dispatch<SetStateAction<boolean>>;
  handCards: PlayingCard[];
  onHandOrderChange: (cards: PlayingCard[], move: HandMove) => void;
  hints: { disabledIds: string[]; recommendPass: boolean } | null;
  setNotice: Dispatch<SetStateAction<string | null>>;
  submitting: boolean;
  handlePass: () => void;
  passEval: PassEvaluation;
  playEval: PlayEvaluation;
  handlePlay: () => void;
  notice: string | null;
  isMyTurn: boolean;
  handleStageSelected: (when: 'follow' | 'lead') => void;
  handleStagePass: () => void;
  onRemoveStage: (index: number) => void;
  stagedCards: PlayingCard[];
  version: number;
  staging: StagingState;
  cancelPreMove: (reason: string, clear?: boolean) => void;
}) {
  const [optionsOpen, setOptionsOpen] = useState(false);
  const canStagePass = !isMyTurn && !selfInactive;
  const passAlreadyQueued = staging.stages.some((stage) => stage.when === 'pass');
  const recommendPass = isMyTurn && Boolean(hints?.recommendPass);
  const hint = beginnerHint(view, playerId, selectedIds, hintsEnabled, recommendPass);
  const basePrompt =
    isMyTurn && selfPassed
      ? 'Your turn — play only 4 consecutive pairs (top breaker), or pass'
      : isMyTurn && view.lastPlay
        ? `Your turn — beat ${lastPlayPlayerName ?? view.lastPlay.player}'s ${formatComboName(view.lastPlay.comboKind, view.lastPlay.length).toLowerCase()}, or pass`
        : isMyTurn && view.isFirstPlayOfGame
          ? 'Your turn — lead any combo with the 3 of spades'
          : isMyTurn
            ? 'Your turn — lead any combo'
            : selfPassed
              ? 'You passed'
              : 'Wait for your turn';
  const prompt = selfInactive
    ? ''
    : recommendPass
      ? (hint ?? 'Nothing in your hand can play, so pass')
      : isMyTurn && selectedIds.length > 0 && !playEval.canPlay
        ? playEval.disabledReason
        : isMyTurn && playEval.canPlay
          ? 'Ready to play'
          : hint
            ? `${basePrompt}. ${hint}`
            : basePrompt;
  return (
    <div
      className={[
        'flex w-full min-w-0 flex-col gap-2',
        !selfInactive ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_300px] lg:items-stretch' : '',
      ].join(' ')}
    >
      <div
        data-hand-origin
        aria-current={isMyTurn && !selfInactive ? 'step' : undefined}
        className={`flex w-full min-w-0 flex-col gap-1.5 rounded-[18px] border bg-(--pg-success-inset)/65 p-2 max-sm:px-0.5 ${isMyTurn && !selfInactive ? 'border-(--pg-accent) shadow-(--pg-shadow-accent-glow)' : 'border-(--pg-overlay)/12'}`}
      >
        <div className="flex min-h-[44px] items-center justify-between gap-1 sm:gap-2">
          <div className="relative flex min-w-0 items-center gap-1 sm:gap-2">
            <ChatBubble playerId={playerId} />
            <h2 className="font-display text-xs sm:text-base font-semibold whitespace-nowrap text-(--pg-text)">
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
              aria-expanded={optionsOpen}
              aria-description={hintsEnabled ? 'Beginner hints on' : 'Beginner hints off'}
              onClick={() => setOptionsOpen((open) => !open)}
              className="min-h-[44px] shrink-0 rounded-lg border border-(--pg-overlay)/30 px-2 text-xs text-(--pg-text)"
            >
              Options {hintsEnabled ? <span aria-hidden="true">✓</span> : null}
            </button>
          </div>
        </div>

        <div hidden={!optionsOpen}>
          <button
            type="button"
            aria-label="Beginner hints"
            aria-pressed={hintsEnabled}
            onClick={() => {
              const next = !hintsEnabled;
              setHintsEnabled(next);
              setBeginnerHints(next);
            }}
            className={`min-h-[44px] rounded-lg border px-2 text-xs ${hintsEnabled ? 'border-(--pg-accent) bg-(--pg-accent) text-(--pg-on-accent)' : 'border-(--pg-overlay)/30 text-(--pg-text)'}`}
          >
            Beginner hints {hintsEnabled ? <span aria-hidden="true">✓</span> : null}
          </button>
        </div>
        <Hand
          cards={handCards}
          selectedIds={selectedIds}
          raisedIds={raisedIds}
          onRaisedChange={setRaisedIds}
          {...(hints ? { disabledIds: hints.disabledIds } : {})}
          onSelect={(ids) => {
            setNotice(null);
            setSelectedIds(ids);
          }}
          onChange={onHandOrderChange}
          sortOptions={THIRTEEN_SORT_OPTIONS}
          hideControls={!optionsOpen}
          disabled={submitting || selfInactive}
        />

        {/* Action Controls */}
        <div className="flex flex-col gap-1">
          <div className="grid grid-cols-3 gap-3 sm:gap-4">
            <Button
              variant="ghost"
              size="md"
              disabled={
                canStagePass
                  ? submitting || passAlreadyQueued
                  : (recommendPass ? false : !passEval.canPass) || submitting
              }
              loading={Boolean(recommendPass && submitting)}
              onClick={canStagePass ? handleStagePass : handlePass}
              className={[
                'min-w-0 bg-transparent! shadow-none! font-medium! leading-tight text-(--pg-text)! hover:bg-(--pg-overlay)/10! max-sm:gap-1.5 max-sm:px-2 max-sm:text-xs',
                recommendPass
                  ? 'border-[3px]! border-solid! border-(--pg-accent)! py-1! text-sm! leading-[1.1]! max-sm:px-1! max-sm:text-xs!'
                  : canStagePass
                    ? 'whitespace-nowrap border-2! border-dashed! border-(--pg-overlay)/55!'
                    : 'border-2! border-dashed! border-(--pg-overlay)/55!',
              ].join(' ')}
            >
              {recommendPass && submitting ? null : (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                  className={recommendPass || canStagePass ? 'shrink-0 max-sm:hidden' : 'shrink-0'}
                >
                  <path d="M3 3l5 5-5 5" />
                  <path d="M12 3v10" />
                </svg>
              )}
              {canStagePass ? 'Stage pass' : recommendPass ? 'Pass — no legal play' : 'Pass'}
            </Button>
            <Button
              variant="primary"
              size="md"
              disabled={recommendPass || !playEval.canPlay || submitting}
              loading={Boolean(!recommendPass && submitting)}
              onClick={handlePlay}
              className="col-span-2 min-w-0 border-2! border-solid! border-(--pg-overlay)/20! font-bold! leading-tight max-sm:gap-1.5 max-sm:px-2 max-sm:text-xs"
            >
              {!recommendPass && submitting ? null : (
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 16 16"
                  fill="currentColor"
                  aria-hidden="true"
                  className="shrink-0"
                >
                  <path d="M4 3.5v9l8-4.5z" />
                </svg>
              )}
              {playEval.combo
                ? `Play ${formatComboName(playEval.combo.kind, playEval.combo.length)}`
                : 'Play'}
            </Button>
          </div>

          <div className="flex h-[44px] items-center justify-between gap-2">
            <div className="min-w-0">
              <p
                role="status"
                data-testid="pre-move-notice"
                className={`${isMyTurn && !selfInactive ? 'line-clamp-1' : 'line-clamp-2'} text-xs leading-tight text-(--pg-accent-text-warm)`}
              >
                {notice}
              </p>
              {(!notice || (isMyTurn && !selfInactive)) && (
                <p
                  data-testid="play-disabled-reason"
                  className={`break-words text-xs leading-tight ${isMyTurn && notice ? 'line-clamp-1' : 'line-clamp-2'} ${isMyTurn && !selfInactive ? 'font-semibold text-(--pg-accent-text-warm)' : 'text-(--pg-success-text-pale)/90'}`}
                >
                  {prompt}
                </p>
              )}
            </div>

            {!isMyTurn && !selfInactive ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={selectedIds.length === 0 || submitting}
                onClick={() => handleStageSelected('follow')}
                className="shrink-0 border border-(--pg-overlay)/20!"
              >
                Stage pre-move
              </Button>
            ) : null}
            {!isMyTurn && !selfInactive ? (
              <Button
                size="sm"
                variant="ghost"
                disabled={selectedIds.length === 0 || submitting}
                onClick={() => handleStageSelected('lead')}
                className="shrink-0 border border-(--pg-overlay)/20!"
              >
                Stage lead
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {/* Pre-move Staging Tray */}
      {!selfInactive ? (
        <StagingTray
          cards={stagedCards}
          stages={staging.stages.map((stage) => ({
            when: stage.when,
            cards: stagedCards.filter((card) => stage.cardIds.includes(card.id)),
          }))}
          onRemoveStage={onRemoveStage}
          stateVersion={version}
          stagedAtVersion={null}
          statusMessage={
            notice ??
            (staging.stages[0]?.when === 'pass'
              ? 'Passes on your turn; dropped if the pile clears or you must lead'
              : staging.stages[0]?.when === 'lead'
                ? 'Plays only if you lead the next pile; otherwise the queue stops'
                : staging.stages[0]?.when === 'follow'
                  ? 'Waiting for your turn — plays automatically when your turn arrives'
                  : undefined)
          }
          emptyMessage="Select cards and stage a pre-move to play automatically on your turn"
          onClear={() => cancelPreMove('cleared by player')}
          className="h-full"
        />
      ) : null}
    </div>
  );
}
