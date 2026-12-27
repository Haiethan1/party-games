import { SUITS, type Suit } from './cards.js';

export type BreakerKind = 'pair_run_3' | 'quad' | 'pair_run_4';
export type TwoComboKind = 'single_2' | 'pair_2' | 'triple_2';

export interface BreakerRulesConfig {
  /** Breaker strength ladder ordered low to high. */
  readonly ladder: readonly BreakerKind[];
  /** Which 2-combos each breaker kind can beat. */
  readonly beatsTwoCombos: Record<BreakerKind, readonly TwoComboKind[]>;
}

export interface PenaltyValuesConfig {
  /** Extra points paid per black 2 (spades/clubs). */
  readonly blackTwo: number;
  /** Extra points paid per red 2 (diamonds/hearts). */
  readonly redTwo: number;
}

export interface BasePayoutsConfig {
  /** Points 4th place pays 1st place before multipliers/penalties. */
  readonly fourthToFirst: number;
  /** Points 3rd place pays 2nd place. */
  readonly thirdToSecond: number;
}

export interface ThirteenConfig {
  /** Winner of the previous game in this lobby; without one the 3S holder starts. */
  leader?: string;
  suitOrder?: readonly [Suit, Suit, Suit, Suit];
  breakerRules?: Partial<BreakerRulesConfig>;
  instantWinPerOpponent?: number;
  knockoutMultiplier?: number;
  penalties?: Partial<PenaltyValuesConfig>;
  /** Points added to the debt each time a chop is itself chopped, by the winning chop's kind. */
  chopBonus?: Partial<Record<BreakerKind, number>>;
  basePayouts?: Partial<BasePayoutsConfig>;
}

export interface ResolvedThirteenConfig {
  readonly leader?: string;
  readonly suitOrder: readonly [Suit, Suit, Suit, Suit];
  readonly breakerRules: BreakerRulesConfig;
  readonly instantWinPerOpponent: number;
  readonly knockoutMultiplier: number;
  readonly penalties: PenaltyValuesConfig;
  readonly chopBonus: Record<BreakerKind, number>;
  readonly basePayouts: BasePayoutsConfig;
}

const VALID_BREAKER_KINDS = new Set<BreakerKind>(['pair_run_3', 'quad', 'pair_run_4']);
const VALID_TWO_COMBOS = new Set<TwoComboKind>(['single_2', 'pair_2', 'triple_2']);

export const DEFAULT_THIRTEEN_CONFIG: ResolvedThirteenConfig = {
  suitOrder: ['spades', 'clubs', 'diamonds', 'hearts'],
  breakerRules: {
    ladder: ['pair_run_3', 'quad', 'pair_run_4'],
    beatsTwoCombos: {
      pair_run_3: ['single_2'],
      quad: ['single_2', 'pair_2'],
      pair_run_4: ['single_2', 'pair_2'],
    },
  },
  instantWinPerOpponent: 3,
  knockoutMultiplier: 1,
  penalties: {
    blackTwo: 1,
    redTwo: 2,
  },
  chopBonus: {
    pair_run_3: 2,
    quad: 2,
    pair_run_4: 2,
  },
  basePayouts: {
    fourthToFirst: 2,
    thirdToSecond: 1,
  },
};

function assertNonNegativeInt(name: string, value: number): number {
  if (!Number.isInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative integer, got ${value}`);
  }
  return value;
}

function validateSuitOrder(
  suitOrder: readonly [Suit, Suit, Suit, Suit],
): readonly [Suit, Suit, Suit, Suit] {
  if (suitOrder.length !== 4 || new Set(suitOrder).size !== 4) {
    throw new RangeError('suitOrder must contain all 4 suits exactly once');
  }
  for (const s of suitOrder) {
    if (!SUITS.includes(s)) {
      throw new RangeError(`Invalid suit in suitOrder: ${String(s)}`);
    }
  }
  return [suitOrder[0], suitOrder[1], suitOrder[2], suitOrder[3]];
}

/** Merges partial ThirteenConfig with defaults and validates all fields. */
export function resolveConfig(config?: ThirteenConfig): ResolvedThirteenConfig {
  const suitOrder = validateSuitOrder(config?.suitOrder ?? DEFAULT_THIRTEEN_CONFIG.suitOrder);

  const rawLadder = config?.breakerRules?.ladder ?? DEFAULT_THIRTEEN_CONFIG.breakerRules.ladder;
  if (rawLadder.length === 0 || new Set(rawLadder).size !== rawLadder.length) {
    throw new RangeError('breakerRules.ladder must be a non-empty list of unique breaker kinds');
  }
  for (const b of rawLadder) {
    if (!VALID_BREAKER_KINDS.has(b)) {
      throw new RangeError(`Invalid breaker kind in ladder: ${String(b)}`);
    }
  }

  const rawBeats = config?.breakerRules?.beatsTwoCombos;
  const beatsTwoCombos: Record<BreakerKind, readonly TwoComboKind[]> = {
    pair_run_3: [
      ...(rawBeats?.pair_run_3 ?? DEFAULT_THIRTEEN_CONFIG.breakerRules.beatsTwoCombos.pair_run_3),
    ],
    quad: [...(rawBeats?.quad ?? DEFAULT_THIRTEEN_CONFIG.breakerRules.beatsTwoCombos.quad)],
    pair_run_4: [
      ...(rawBeats?.pair_run_4 ?? DEFAULT_THIRTEEN_CONFIG.breakerRules.beatsTwoCombos.pair_run_4),
    ],
  };
  for (const kind of Object.keys(beatsTwoCombos) as BreakerKind[]) {
    for (const tc of beatsTwoCombos[kind]) {
      if (!VALID_TWO_COMBOS.has(tc)) {
        throw new RangeError(`Invalid two-combo kind in beatsTwoCombos.${kind}: ${String(tc)}`);
      }
    }
  }

  return {
    ...(config?.leader !== undefined ? { leader: config.leader } : {}),
    suitOrder,
    breakerRules: {
      ladder: [...rawLadder],
      beatsTwoCombos,
    },
    instantWinPerOpponent: assertNonNegativeInt(
      'instantWinPerOpponent',
      config?.instantWinPerOpponent ?? DEFAULT_THIRTEEN_CONFIG.instantWinPerOpponent,
    ),
    knockoutMultiplier: assertNonNegativeInt(
      'knockoutMultiplier',
      config?.knockoutMultiplier ?? DEFAULT_THIRTEEN_CONFIG.knockoutMultiplier,
    ),
    penalties: {
      blackTwo: assertNonNegativeInt(
        'penalties.blackTwo',
        config?.penalties?.blackTwo ?? DEFAULT_THIRTEEN_CONFIG.penalties.blackTwo,
      ),
      redTwo: assertNonNegativeInt(
        'penalties.redTwo',
        config?.penalties?.redTwo ?? DEFAULT_THIRTEEN_CONFIG.penalties.redTwo,
      ),
    },
    chopBonus: {
      pair_run_3: assertNonNegativeInt(
        'chopBonus.pair_run_3',
        config?.chopBonus?.pair_run_3 ?? DEFAULT_THIRTEEN_CONFIG.chopBonus.pair_run_3,
      ),
      quad: assertNonNegativeInt(
        'chopBonus.quad',
        config?.chopBonus?.quad ?? DEFAULT_THIRTEEN_CONFIG.chopBonus.quad,
      ),
      pair_run_4: assertNonNegativeInt(
        'chopBonus.pair_run_4',
        config?.chopBonus?.pair_run_4 ?? DEFAULT_THIRTEEN_CONFIG.chopBonus.pair_run_4,
      ),
    },
    basePayouts: {
      fourthToFirst: assertNonNegativeInt(
        'basePayouts.fourthToFirst',
        config?.basePayouts?.fourthToFirst ?? DEFAULT_THIRTEEN_CONFIG.basePayouts.fourthToFirst,
      ),
      thirdToSecond: assertNonNegativeInt(
        'basePayouts.thirdToSecond',
        config?.basePayouts?.thirdToSecond ?? DEFAULT_THIRTEEN_CONFIG.basePayouts.thirdToSecond,
      ),
    },
  };
}
