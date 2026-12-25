import type { CardId, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import { evaluatePlaySelection } from './logic.js';

export interface StagingState {
  readonly cardIds: readonly CardId[];
  readonly seenVersion: number | null;
  readonly hadLastPlay: boolean;
}

export const EMPTY_STAGING_STATE: StagingState = {
  cardIds: [],
  seenVersion: null,
  hadLastPlay: false,
};

/** Clears all staged cards. */
export function clearStaging(): StagingState {
  return EMPTY_STAGING_STATE;
}

/** Stages selected cards still in hand at the current board version. */
export function stageSelection(
  selectedIds: readonly CardId[],
  handIds: readonly CardId[],
  version: number,
  hadLastPlay: boolean,
): StagingState {
  const hand = new Set(handIds);
  const cardIds = [...new Set(selectedIds.filter((id) => hand.has(id)))];
  return cardIds.length ? { cardIds, seenVersion: version, hadLastPlay } : EMPTY_STAGING_STATE;
}

/** Cancels on version gaps or trick resets because the original pre-move context may have changed. */
export function advance(
  staging: StagingState,
  view: ThirteenView,
  playerId: string,
  version: number,
):
  | { type: 'keep'; state: StagingState }
  | { type: 'submit'; action: ThirteenAction }
  | { type: 'cancel'; reason: string } {
  if (!staging.cardIds.length || version === staging.seenVersion)
    return { type: 'keep', state: staging };
  if (staging.seenVersion === null || version !== staging.seenVersion + 1)
    return { type: 'cancel', reason: 'missed a table update' };
  if (staging.cardIds.some((id) => !view.hand.includes(id)))
    return { type: 'cancel', reason: 'staged cards are no longer in your hand' };
  if (view.knockedOut.includes(playerId)) return { type: 'cancel', reason: 'you were knocked out' };
  if (view.finishedOrder.includes(playerId)) return { type: 'cancel', reason: 'you finished' };
  if (view.over) return { type: 'cancel', reason: 'the game is over' };
  if (staging.hadLastPlay && !view.lastPlay) return { type: 'cancel', reason: 'the trick reset' };
  if (view.currentTurn !== playerId)
    return {
      type: 'keep',
      state: { ...staging, seenVersion: version, hadLastPlay: view.lastPlay !== null },
    };
  const result = evaluatePlaySelection(view, playerId, staging.cardIds);
  return result.canPlay && result.action
    ? { type: 'submit', action: result.action }
    : { type: 'cancel', reason: result.disabledReason ?? 'staged cards cannot be played' };
}
