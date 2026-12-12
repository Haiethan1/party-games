import { readFileSync } from 'node:fs';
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

function loadScenario<T>(filename: string): T {
  return JSON.parse(readFileSync(resolve(SCENARIOS_DIR, filename), 'utf8')) as T;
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
  expectedWinner: string | null;
  expectedReason: InstantWinReason | null;
  expectedCurrentTurn?: string;
  expectedPayouts?: [number, number, number, number];
}

const combosData = loadScenario<{ classify: ClassifyCase[]; beats: BeatsCase[] }>(
  'combos-and-beating.json',
);
const chopsData = loadScenario<{ beats: BeatsCase[]; play: PlayCase[] }>(
  'chops-and-chop-on-chop.json',
);
const knockOutData = loadScenario<{ play: PlayCase[] }>('knock-out.json');
const payoutsData = loadScenario<{ play: PlayCase[] }>('payouts-settlement.json');
const instantWinsData = loadScenario<{ detect: DetectCase[]; deal: DealCase[] }>(
  'instant-wins.json',
);

function runPlayCases(cases: readonly PlayCase[]): void {
  for (const c of cases) {
    it(c.name, () => {
      let state = initThirteenFromHands(c.hands);
      for (const step of c.actions) {
        const action: ThirteenAction =
          step.type === 'pass' ? { type: 'pass' } : { type: 'play', cards: step.cards ?? [] };
        state = thirteen.apply(state, action, step.actor, { seed: state.seed, step: 0, at: 0 });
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

describe('Thirteen scenarios: combos-and-beating', () => {
  for (const c of combosData.classify) {
    it(c.name, () => {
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

  for (const c of combosData.beats) {
    it(c.name, () => {
      const prev = classifyCombo(toCards(c.prev), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      const next = classifyCombo(toCards(c.next), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      expect(prev).not.toBeNull();
      expect(next).not.toBeNull();
      expect(beats(next!, prev!, DEFAULT_THIRTEEN_CONFIG)).toBe(c.expectedBeats);
    });
  }
});

describe('Thirteen scenarios: chops-and-chop-on-chop', () => {
  for (const c of chopsData.beats) {
    it(c.name, () => {
      const prev = classifyCombo(toCards(c.prev), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      const next = classifyCombo(toCards(c.next), DEFAULT_THIRTEEN_CONFIG.suitOrder);
      expect(prev).not.toBeNull();
      expect(next).not.toBeNull();
      expect(beats(next!, prev!, DEFAULT_THIRTEEN_CONFIG)).toBe(c.expectedBeats);
    });
  }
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
      expect(detectInstantWin(c.cards)).toBe(c.expectedReason);
    });
  }

  for (const c of instantWinsData.deal) {
    it(c.name, () => {
      const state = initThirteenFromHands(c.hands);
      expect(state.over).toBe(c.expectedOver);
      expect(state.instantWinner).toBe(c.expectedWinner);
      expect(state.instantWinReason).toBe(c.expectedReason);
      if (c.expectedCurrentTurn !== undefined) {
        expect(state.currentTurn).toBe(c.expectedCurrentTurn);
      }
      if (c.expectedPayouts !== undefined) {
        assertZeroSumPayouts(thirteen.settle(state), c.expectedPayouts);
      }
    });
  }
});
