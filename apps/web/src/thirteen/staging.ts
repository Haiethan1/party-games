import type { CardId, ThirteenAction, ThirteenView } from '@party-games/thirteen';
import { evaluatePass, evaluatePlaySelection } from './logic.js';

export type StageWhen = 'follow' | 'lead' | 'pass';

export interface StagingState {
  readonly stages: readonly {
    readonly cardIds: readonly CardId[];
    readonly when: StageWhen;
  }[];
  readonly cardIds: readonly CardId[];
  readonly seenVersion: number | null;
  readonly hadLastPlay: boolean;
  readonly playerId: string | null;
  readonly players: readonly string[];
}

export const EMPTY_STAGING_STATE: StagingState = {
  stages: [],
  cardIds: [],
  seenVersion: null,
  hadLastPlay: false,
  playerId: null,
  players: [],
};

export function clearStaging(): StagingState {
  return EMPTY_STAGING_STATE;
}

export function removeStage(state: StagingState, index: number): StagingState {
  const stages = state.stages.filter((_, i) => i !== index);
  return stages.length
    ? { ...state, stages, cardIds: stages.flatMap((stage) => stage.cardIds) }
    : clearStaging();
}

export function stageSelection(
  selectedIds: readonly CardId[],
  handIds: readonly CardId[],
  version: number,
  hadLastPlay: boolean,
  state: StagingState = EMPTY_STAGING_STATE,
  when: StageWhen = 'follow',
  playerId: string | null = null,
  players: readonly string[] = [],
): StagingState {
  let cardIds: CardId[];
  if (when === 'pass') {
    if (state.stages.some((stage) => stage.when === 'pass' || stage.when === 'lead')) return state;
    cardIds = [];
  } else {
    const hand = new Set(handIds);
    if (selectedIds.some((id) => state.cardIds.includes(id))) return state;
    cardIds = [...new Set(selectedIds.filter((id) => hand.has(id)))];
    if (!cardIds.length) return state;
  }
  const stages = [...state.stages, { cardIds, when }];
  return {
    stages,
    cardIds: stages.flatMap((stage) => stage.cardIds),
    seenVersion: state.stages.length ? state.seenVersion : version,
    hadLastPlay: state.stages.length ? state.hadLastPlay : hadLastPlay,
    playerId: state.stages.length ? state.playerId : playerId,
    players: state.stages.length ? state.players : [...players],
  };
}

/** Cancels on version gaps or changed context; follow/pass stages cancel on trick resets, while lead stages wait for your next lead. */
export function advance(
  staging: StagingState,
  view: ThirteenView,
  playerId: string,
  version: number,
):
  | { type: 'keep'; state: StagingState }
  | { type: 'submit'; action: ThirteenAction }
  | { type: 'cancel'; reason: string } {
  const head = staging.stages[0];
  if (!head) return { type: 'keep', state: staging };
  if (
    staging.playerId !== null &&
    (staging.playerId !== playerId ||
      staging.players.length !== view.players.length ||
      staging.players.some((p, i) => p !== view.players[i]))
  )
    return { type: 'cancel', reason: 'your seat changed' };
  if (staging.cardIds.some((id) => !view.hand.includes(id)))
    return { type: 'cancel', reason: 'staged cards are no longer in your hand' };
  if (view.knockedOut.includes(playerId)) return { type: 'cancel', reason: 'you were knocked out' };
  if (view.finishedOrder.includes(playerId)) return { type: 'cancel', reason: 'you finished' };
  if (view.over) return { type: 'cancel', reason: 'the game is over' };
  if (version === staging.seenVersion) return { type: 'keep', state: staging };
  if (staging.seenVersion === null || version !== staging.seenVersion + 1)
    return { type: 'cancel', reason: 'missed a table update' };
  if (staging.hadLastPlay && !view.lastPlay) {
    if (head.when !== 'lead') return { type: 'cancel', reason: 'the trick reset' };
    if (view.currentTurn !== playerId) return { type: 'cancel', reason: 'another player leads' };
  }
  if (view.currentTurn !== playerId)
    return {
      type: 'keep',
      state: { ...staging, seenVersion: version, hadLastPlay: view.lastPlay !== null },
    };
  if (head.when === 'pass') {
    const result = evaluatePass(view, playerId);
    return result.canPass
      ? { type: 'submit', action: { type: 'pass' } }
      : { type: 'cancel', reason: result.disabledReason ?? 'cannot pass' };
  }
  if (head.when === 'lead' && view.lastPlay)
    return { type: 'cancel', reason: 'the pile is still active' };
  const result = evaluatePlaySelection(view, playerId, head.cardIds);
  return result.canPlay && result.action
    ? { type: 'submit', action: result.action }
    : { type: 'cancel', reason: result.disabledReason ?? 'staged cards cannot be played' };
}
