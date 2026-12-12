import type { CardId, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import { isStagingStale } from '@party-games/ui-kit';
import { evaluatePlaySelection } from './logic.js';

export interface StagingState {
  readonly cardIds: readonly CardId[];
  readonly stagedAtVersion: number | null;
}

export interface StagingEvaluation {
  readonly stale: boolean;
  readonly canSubmit: boolean;
  readonly action: ThirteenAction | null;
  readonly statusMessage: string | undefined;
}

export const EMPTY_STAGING_STATE: StagingState = {
  cardIds: [],
  stagedAtVersion: null,
};

/** Stages the selected cards at the current board version, keeping only cards in hand. */
export function stageSelection(
  selectedIds: readonly CardId[],
  handIds: readonly CardId[],
  version: number,
): StagingState {
  const handSet = new Set(handIds);
  const seen = new Set<CardId>();
  const cardIds: CardId[] = [];
  for (const id of selectedIds) {
    if (handSet.has(id) && !seen.has(id)) {
      seen.add(id);
      cardIds.push(id);
    }
  }
  if (cardIds.length === 0) {
    return EMPTY_STAGING_STATE;
  }
  return { cardIds, stagedAtVersion: version };
}

/** Clears all staged cards. */
export function clearStaging(): StagingState {
  return EMPTY_STAGING_STATE;
}

/** Removes staged cards that left the player's hand; clears staging if empty. */
export function reconcileStaging(staging: StagingState, handIds: readonly CardId[]): StagingState {
  if (staging.cardIds.length === 0) {
    return staging.stagedAtVersion === null ? staging : EMPTY_STAGING_STATE;
  }
  const handSet = new Set(handIds);
  const kept = staging.cardIds.filter((id) => handSet.has(id));
  if (kept.length === 0) {
    return EMPTY_STAGING_STATE;
  }
  if (kept.length === staging.cardIds.length) {
    return staging;
  }
  return { cardIds: kept, stagedAtVersion: staging.stagedAtVersion };
}

/** Re-checks staged cards against the current hand and board version, clearing stale missing cards. */
export function recheckStaging(
  staging: StagingState,
  handIds: readonly CardId[],
  currentVersion: number,
): StagingState {
  const reconciled = reconcileStaging(staging, handIds);
  if (reconciled.cardIds.length === 0) {
    return EMPTY_STAGING_STATE;
  }
  return {
    cardIds: reconciled.cardIds,
    stagedAtVersion: currentVersion,
  };
}

/** Evaluates whether the staged cards are stale, submittable now, and what status hint to show. */
export function evaluateStaging(
  staging: StagingState,
  view: ThirteenView,
  playerId: string,
  currentVersion: number,
): StagingEvaluation {
  if (staging.cardIds.length === 0) {
    return { stale: false, canSubmit: false, action: null, statusMessage: undefined };
  }

  const stale = isStagingStale(currentVersion, staging.stagedAtVersion, staging.cardIds.length);
  if (stale) {
    return { stale: true, canSubmit: false, action: null, statusMessage: undefined };
  }

  const playEval = evaluatePlaySelection(view, playerId, staging.cardIds);
  if (view.currentTurn !== playerId) {
    return {
      stale: false,
      canSubmit: false,
      action: null,
      statusMessage: 'Waiting for your turn — ready to submit when your turn arrives',
    };
  }

  if (!playEval.canPlay) {
    return {
      stale: false,
      canSubmit: false,
      action: null,
      statusMessage: playEval.disabledReason ?? 'Staged cards cannot be played right now',
    };
  }

  return {
    stale: false,
    canSubmit: true,
    action: playEval.action,
    statusMessage: 'Ready to play staged combo',
  };
}
