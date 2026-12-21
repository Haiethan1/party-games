import { readdirSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_THIRTEEN_CONFIG,
  beats,
  classifyCombo,
  detectInstantWin,
  initThirteenFromHands,
  parseCardId,
  thirteen,
  type Card,
  type CardId,
  type ComboKind,
  type InstantWinReason,
  type ThirteenAction,
} from './index.js';

const PLAYERS = ['p1', 'p2', 'p3', 'p4'] as const;
const SCENARIOS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../scenarios');
const loadedFiles = new Set<string>();

function assertAllowedKeys(obj: object, allowed: readonly string[], label: string): void {
  const allowedSet = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!allowedSet.has(key)) {
      throw new Error(`Unknown key "${key}" in ${label}`);
    }
  }
}

function loadScenario<T extends object>(
  filename: string,
  sections: readonly (keyof T & string)[],
): T {
  loadedFiles.add(filename);
  const parsed: unknown = JSON.parse(readFileSync(resolve(SCENARIOS_DIR, filename), 'utf8'));
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Scenario file ${filename} must be a JSON object`);
  }
  assertAllowedKeys(parsed, ['topic', ...sections], filename);
  const record = parsed as Record<string, unknown>;
  for (const section of sections) {
    const value = record[section];
    if (!Array.isArray(value) || value.length === 0) {
      throw new Error(`Scenario file ${filename} section "${section}" must be a non-empty array`);
    }
  }
  return parsed as T;
}

function toCards(ids: readonly CardId[]): Card[] {
  return ids.map((id) => {
    const card = parseCardId(id);
    if (!card) {
      throw new Error(`Invalid card id in scenario: ${id}`);
    }
    return card;
  });
}

function assertZeroSumPayouts(
  settled: Record<string, number>,
  expectedPayouts: readonly [number, number, number, number],
): void {
  const actual = PLAYERS.map((p) => settled[p]);
  expect(actual).toEqual(expectedPayouts);
  const sum = Object.values(settled).reduce((acc, v) => acc + v, 0);
  expect(sum).toBe(0);
}

interface ClassifyCase {
  name: string;
  cards: CardId[];
  expectedKind: ComboKind | null;
  expectedLength?: number;
  expectedTopCard?: CardId;
}

interface BeatsCase {
  name: string;
  prev: CardId[];
  next: CardId[];
  expectedBeats: boolean;
}

interface PlayActionSpec {
  actor: string;
  type: 'play' | 'pass';
  cards?: CardId[];
}

interface PlayCase {
  name: string;
  hands: [CardId[], CardId[], CardId[], CardId[]];
  actions: PlayActionSpec[];
  expectedTransfers?: Array<{ from: string; to: string; amount: number }>;
  expectedOver?: boolean;
  expectedKnockedOut?: string[];
  expectedRankings?: string[];
  expectedPayouts?: [number, number, number, number];
}

interface DetectCase {
  name: string;
  cards: CardId[];
  expectedReason: InstantWinReason | null;
}

interface DealCase {
  name: string;
  hands: [CardId[], CardId[], CardId[], CardId[]];
  expectedOver: boolean;
  expectedWinners: Record<string, InstantWinReason>;
  expectedCurrentTurn?: string;
  expectedPayouts?: [number, number, number, number];
}

const CLASSIFY_KEYS = [
  'name',
  'cards',
  'expectedKind',
  'expectedLength',
  'expectedTopCard',
] as const;
const BEATS_KEYS = ['name', 'prev', 'next', 'expectedBeats'] as const;
const PLAY_EXPECTED_KEYS = [
  'expectedTransfers',
  'expectedOver',
  'expectedKnockedOut',
  'expectedRankings',
  'expectedPayouts',
] as const;
const PLAY_KEYS = ['name', 'hands', 'actions', ...PLAY_EXPECTED_KEYS] as const;
const ACTION_KEYS = ['actor', 'type', 'cards'] as const;
const DETECT_KEYS = ['name', 'cards', 'expectedReason'] as const;
const DEAL_KEYS = [
  'name',
  'hands',
  'expectedOver',
  'expectedWinners',
  'expectedCurrentTurn',
  'expectedPayouts',
] as const;

const combosData = loadScenario<{ classify: ClassifyCase[]; beats: BeatsCase[] }>(
  'combos-and-beating.json',
  ['classify', 'beats'],
);
const chopsData = loadScenario<{ beats: BeatsCase[]; play: PlayCase[] }>(
  'chops-and-chop-on-chop.json',
  ['beats', 'play'],
);
const knockOutData = loadScenario<{ play: PlayCase[] }>('knock-out.json', ['play']);
const payoutsData = loadScenario<{ play: PlayCase[] }>('payouts-settlement.json', ['play']);
const instantWinsData = loadScenario<{ detect: DetectCase[]; deal: DealCase[] }>(
  'instant-wins.json',
  ['detect', 'deal'],
);

function runClassifyCases(cases: readonly ClassifyCase[]): void {
  for (const c of cases) {
    it(c.name, () => {
      assertAllowedKeys(c, CLASSIFY_KEYS, `classify case "${c.name}"`);
      expect('expectedKind' in c, `classify case "${c.name}" missing expectedKind`).toBe(true);
      const combo = classifyCombo(toCards(c.cards), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      if (c.expectedKind === null) {
        expect(combo).toBeNull();
      } else {
        expect(combo?.kind).toBe(c.expectedKind);
        if (c.expectedLength !== undefined) {
          expect(combo?.length).toBe(c.expectedLength);
        }
        if (c.expectedTopCard !== undefined) {
          expect(combo?.topCard.id).toBe(c.expectedTopCard);
        }
      }
    });
  }
}

function runBeatsCases(cases: readonly BeatsCase[]): void {
  for (const c of cases) {
    it(c.name, () => {
      assertAllowedKeys(c, BEATS_KEYS, `beats case "${c.name}"`);
      expect('expectedBeats' in c, `beats case "${c.name}" missing expectedBeats`).toBe(true);
      const prev = classifyCombo(toCards(c.prev), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      const next = classifyCombo(toCards(c.next), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      expect(prev).not.toBeNull();
      expect(next).not.toBeNull();
      expect(beats(next!, prev!, DEFAULT_THIRTEEN_CONFIG)).toBe(c.expectedBeats);
    });
  }
}

function runPlayCases(cases: readonly PlayCase[]): void {
  for (const c of cases) {
    it(c.name, () => {
      assertAllowedKeys(c, PLAY_KEYS, `play case "${c.name}"`);
      expect(
        PLAY_EXPECTED_KEYS.some((k) => k in c),
        `play case "${c.name}" must have at least one expected* key`,
      ).toBe(true);

      let state = initThirteenFromHands(c.hands);
      for (const [stepIndex, step] of c.actions.entries()) {
        assertAllowedKeys(step, ACTION_KEYS, `play case "${c.name}" step ${stepIndex}`);
        expect(
          PLAYERS.includes(step.actor as (typeof PLAYERS)[number]),
          `${c.name} step ${stepIndex}: invalid actor "${String(step.actor)}"`,
        ).toBe(true);

        let action: ThirteenAction;
        if (step.type === 'pass') {
          expect(
            step.cards,
            `${c.name} step ${stepIndex}: pass must not have cards`,
          ).toBeUndefined();
          action = { type: 'pass' };
        } else if (step.type === 'play') {
          expect(
            Array.isArray(step.cards) && step.cards.length > 0,
            `${c.name} step ${stepIndex}: play requires non-empty cards`,
          ).toBe(true);
          action = { type: 'play', cards: step.cards! };
        } else {
          throw new Error(
            `${c.name} step ${stepIndex}: invalid action type "${String(step.type)}"`,
          );
        }

        const ctx = { seed: state.seed, step: stepIndex, at: 0 };
        const verdict = thirteen.validate(state, action, step.actor, ctx);
        expect(
          verdict,
          `${c.name} step ${stepIndex} (${step.actor} ${step.type}) failed validation: ${verdict.ok ? '' : verdict.reason}`,
        ).toEqual({ ok: true });
        state = thirteen.apply(state, action, step.actor, ctx);
      }
      if (c.expectedTransfers !== undefined) {
        expect(state.transfers.map(({ from, to, amount }) => ({ from, to, amount }))).toEqual(
          c.expectedTransfers,
        );
      }
      if (c.expectedOver !== undefined) {
        expect(state.over).toBe(c.expectedOver);
      }
      if (c.expectedKnockedOut !== undefined) {
        expect(state.knockedOut).toEqual(c.expectedKnockedOut);
      }
      if (c.expectedRankings !== undefined) {
        expect(state.rankings).toEqual(c.expectedRankings);
      }
      if (c.expectedPayouts !== undefined) {
        assertZeroSumPayouts(thirteen.settle(state), c.expectedPayouts);
      }
    });
  }
}

describe('Thirteen scenarios: completeness', () => {
  it('loads every .json file in scenarios/', () => {
    const actualFiles = readdirSync(SCENARIOS_DIR)
      .filter((f) => f.endsWith('.json'))
      .sort();
    expect([...loadedFiles].sort()).toEqual(actualFiles);
  });
});

describe('Thirteen scenarios: combos-and-beating', () => {
  runClassifyCases(combosData.classify);
  runBeatsCases(combosData.beats);
});

describe('Thirteen scenarios: chops-and-chop-on-chop', () => {
  runBeatsCases(chopsData.beats);
  runPlayCases(chopsData.play);
});

describe('Thirteen scenarios: knock-out', () => {
  runPlayCases(knockOutData.play);
});

describe('Thirteen scenarios: payouts-settlement', () => {
  runPlayCases(payoutsData.play);
});

describe('Thirteen scenarios: instant-wins', () => {
  for (const c of instantWinsData.detect) {
    it(c.name, () => {
      assertAllowedKeys(c, DETECT_KEYS, `detect case "${c.name}"`);
      expect('expectedReason' in c, `detect case "${c.name}" missing expectedReason`).toBe(true);
      expect(detectInstantWin(c.cards)).toBe(c.expectedReason);
    });
  }

  for (const c of instantWinsData.deal) {
    it(c.name, () => {
      assertAllowedKeys(c, DEAL_KEYS, `deal case "${c.name}"`);
      expect(
        'expectedOver' in c && 'expectedWinners' in c,
        `deal case "${c.name}" missing expectedOver or expectedWinners`,
      ).toBe(true);
      const state = initThirteenFromHands(c.hands);
      expect(state.over).toBe(c.expectedOver);
      expect(state.instantWins).toEqual(c.expectedWinners);
      if (c.expectedCurrentTurn !== undefined) {
        expect(state.currentTurn).toBe(c.expectedCurrentTurn);
      }
      if (c.expectedPayouts !== undefined) {
        assertZeroSumPayouts(thirteen.settle(state), c.expectedPayouts);
      }
    });
  }
});
