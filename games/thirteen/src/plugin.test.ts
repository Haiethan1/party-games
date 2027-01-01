import { readFileSync } from 'node:fs';
import { createRng, type Ctx, type PlayerId } from '@party-games/game-kit';
import { runContractSuite } from '@party-games/verify/contract-suite';
import { describe, expect, it } from 'vitest';
import { createRegistry } from '../../../apps/server/src/registry.js';
import { createDeck, type CardId } from './cards.js';
import { detectInstantWin } from './combos.js';
import {
  DEFAULT_THIRTEEN_CONFIG,
  initThirteenFromHands,
  thirteen,
  type ThirteenAction,
  type ThirteenState,
} from './index.js';

runContractSuite(thirteen, {
  playerCounts: [4],
});

const PLAYERS: readonly PlayerId[] = ['p1', 'p2', 'p3', 'p4'];

const ctxAt = (seed: string, step: number): Ctx => ({
  seed,
  step,
  at: 1_700_000_000_000 + step * 1000,
});

function buildRemainingHands(
  partial: [CardId[], CardId[], CardId[], CardId[]],
): [CardId[], CardId[], CardId[], CardId[]] {
  const used = new Set<CardId>(partial.flat());
  const pool = createDeck()
    .map((c) => c.id)
    .filter((id) => !used.has(id));

  for (let attempt = 0; attempt < 64; attempt++) {
    const remaining = createRng(`fill-hands-${attempt}`).shuffle(pool);
    const out: [CardId[], CardId[], CardId[], CardId[]] = [
      [...partial[0]],
      [...partial[1]],
      [...partial[2]],
      [...partial[3]],
    ];
    let idx = 0;
    for (let seat = 0; seat < 4; seat++) {
      const hand = out[seat]!;
      while (hand.length < 13) {
        const card = remaining[idx++];
        if (!card) {
          throw new Error('Ran out of deck cards while building test hands');
        }
        hand.push(card);
      }
    }
    if (out.every((h) => detectInstantWin(h) === null)) {
      return out;
    }
  }
  throw new Error('Could not fill hands without accidental instant win');
}

function playStep(
  state: ThirteenState,
  actor: PlayerId,
  action: ThirteenAction,
  step = 0,
): ThirteenState {
  const verdict = thirteen.validate(state, action, actor, ctxAt(state.seed, step));
  expect(verdict, `Expected valid action for ${actor}: ${JSON.stringify(action)}`).toEqual({
    ok: true,
  });
  return thirteen.apply(state, action, actor, ctxAt(state.seed, step));
}

describe('thirteen server registry', () => {
  it('adds 15 seconds to the first timed turn', () => {
    expect(thirteen.firstTurnExtraMs).toBe(15_000);
  });

  it('registers thirteen under gameId "thirteen"', () => {
    const registry = createRegistry();
    expect(registry['thirteen']).toBe(thirteen);
  });
});

describe('thirteen first play & 3S rule', () => {
  it('holder of 3S leads first trick and first play must include 3S', () => {
    const hands = buildRemainingHands([
      ['4S', '5S', '6S'],
      ['3S', '3C', '4C', '5C', '6C'],
      ['7S', '8S', '9S'],
      ['10S', 'JS', 'QS'],
    ]);
    const state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);

    expect(state.currentTurn).toBe('p2');
    expect(state.trickLeader).toBe('p2');
    expect(state.isFirstPlayOfGame).toBe(true);

    // Leader cannot pass
    expect(thirteen.validate(state, { type: 'pass' }, 'p2', ctxAt('t', 0)).ok).toBe(false);
    // Non-leader cannot play
    expect(thirteen.validate(state, { type: 'play', cards: ['4S'] }, 'p1', ctxAt('t', 0)).ok).toBe(
      false,
    );
    // First play without 3S is rejected
    expect(thirteen.validate(state, { type: 'play', cards: ['3C'] }, 'p2', ctxAt('t', 0)).ok).toBe(
      false,
    );
    // First play including 3S (e.g., pair of 3s) is accepted
    const s1 = playStep(state, 'p2', { type: 'play', cards: ['3S', '3C'] }, 0);
    expect(s1.isFirstPlayOfGame).toBe(false);
    expect(s1.currentTurn).toBe('p3');
  });
});

describe('passing, lockout, and 4-pairs exception', () => {
  it('locks out passed players until trick resets, EXCEPT 4-pairs top breaker', () => {
    const hands = buildRemainingHands([
      ['6S', '6C', '7S', '7C', '8S', '8C', '9S', '9C', 'AS'],
      ['3S', '4D', '5D'],
      ['2S', '2H', '3D', '10D'],
      ['4H', '5H', '10H'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    expect(state.over).toBe(false);
    expect(state.currentTurn).toBe('p2');

    // p2 opens with 3S
    state = playStep(state, 'p2', { type: 'play', cards: ['3S'] }, 0);
    // p3 plays 10D
    state = playStep(state, 'p3', { type: 'play', cards: ['10D'] }, 1);
    // p4 passes
    state = playStep(state, 'p4', { type: 'pass' }, 2);
    // p1 passes on 10D
    state = playStep(state, 'p1', { type: 'pass' }, 3);
    // p2 passes -> trick resets to p3
    state = playStep(state, 'p2', { type: 'pass' }, 4);
    expect(state.currentTurn).toBe('p3');
    expect(state.lastPlay).toBeNull();

    // New trick: p3 leads 3D, p4 passes, p1 passes (locked out), p2 plays 4D
    state = playStep(state, 'p3', { type: 'play', cards: ['3D'] }, 5);
    state = playStep(state, 'p4', { type: 'pass' }, 6);
    state = playStep(state, 'p1', { type: 'pass' }, 7);
    state = playStep(state, 'p2', { type: 'play', cards: ['4D'] }, 8);

    // Now p3 plays 2S! Notice p4 and p1 already passed earlier in this trick.
    state = playStep(state, 'p3', { type: 'play', cards: ['2S'] }, 9);

    // Turn MUST stop at p1 (even though p1 passed) because p1 holds 4-pairs beating 2S!
    // Meanwhile p4 (who passed and has no 4-pairs) was skipped.
    expect(state.currentTurn).toBe('p1');

    // Locked-out p1 CANNOT play a normal single like AS over 2S
    expect(thirteen.validate(state, { type: 'play', cards: ['AS'] }, 'p1', ctxAt('t', 10)).ok).toBe(
      false,
    );

    // p1 CAN play the 4-pair breaker over 2S!
    state = playStep(
      state,
      'p1',
      { type: 'play', cards: ['6S', '6C', '7S', '7C', '8S', '8C', '9S', '9C'] },
      10,
    );
    // Breaker-on-2 transfer recorded immediately: p3 pays p1 1 point for black 2 (2S)
    expect(state.transfers).toEqual([{ from: 'p3', to: 'p1', amount: 1, reason: 'breaker-on-2' }]);
  });

  it('does not loop infinitely if a passed player declines to play 4-pairs', () => {
    const hands = buildRemainingHands([
      ['6S', '6C', '7S', '7C', '8S', '8C', '9S', '9C', '3D', '4H', '5H', '10S', 'JS'],
      ['3S', '4D', '5D'],
      ['2S'],
      ['10H'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    expect(state.over).toBe(false);
    state = playStep(state, 'p2', { type: 'play', cards: ['3S'] }, 0);
    state = playStep(state, 'p3', { type: 'play', cards: ['2S'] }, 1);
    state = playStep(state, 'p4', { type: 'pass' }, 2);
    // p1 declines 4-pairs by passing on 2S
    state = playStep(state, 'p1', { type: 'pass' }, 3);
    // p2 passes -> trick resets to p3 (p1 is NOT re-prompted for the same 2S play)
    state = playStep(state, 'p2', { type: 'pass' }, 4);
    expect(state.currentTurn).toBe('p3');
    expect(state.lastPlay).toBeNull();
  });
});

describe('instant win at deal', () => {
  it('lets every qualifying seat win, cancelling the payments between winners', () => {
    const hands: [CardId[], CardId[], CardId[], CardId[]] = [
      ['3S', '4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', 'AS', '2S'], // wait: 13-straight!
      ['3C', '3D', '4C', '4D', '5C', '5D', '6C', '6D', '7C', '7D', '8C', '8D', '9C'], // 6 pairs!
      ['9D', '10C', '10D', 'JC', 'JD', 'QC', 'QD', 'KC', 'KD', 'AC', 'AD', '2C', '2D'], // 6 pairs!
      ['3H', '4H', '5H', '6H', '7H', '8H', '9H', '10H', 'JH', 'QH', 'KH', 'AH', '2H'], // 13-straight!
    ];
    // Every seat qualifies here, so everyone wins and the payments cancel out.
    const state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    expect(thirteen.isTerminal(state)).toBe(true);
    expect(state.instantWins).toEqual({
      p1: 'thirteen_straight',
      p2: 'five_pair_run',
      p3: 'five_pair_run',
      p4: 'thirteen_straight',
    });
    expect(thirteen.settle(state)).toEqual({ p1: 0, p2: 0, p3: 0, p4: 0 });
  });

  it('ranks instant winners by hand type, then highest pair and suit', () => {
    const sixNines = '3S 3C 4S 4C 5S 5C 7S 7C 8C 8D 9C 9D QC'.split(' ');
    const sixJacks = '3D 3H 4D 4H 5D 5H 7D 7H 10D 10H JD JH QD'.split(' ');
    const none = '6S 6D 6H 8H 9H 10C JC QH KC KD AC AD AH'.split(' ');
    const fourTwos = '2S 2C 2D 2H AS KS QS JS 10S 9S 8S 6C KH'.split(' ');
    const state = initThirteenFromHands(
      [sixNines, sixJacks, none, fourTwos],
      DEFAULT_THIRTEEN_CONFIG,
      PLAYERS,
    );
    expect(state.rankings).toEqual(['p4', 'p2', 'p1', 'p3']);
  });

  const rankingsOf = (...hands: [string, string, string, string]) =>
    initThirteenFromHands(
      hands.map((h) => h.split(' ')) as [CardId[], CardId[], CardId[], CardId[]],
      DEFAULT_THIRTEEN_CONFIG,
      PLAYERS,
    ).rankings;

  it('puts a straight above a pair run above six pairs', () => {
    expect(
      rankingsOf(
        '8C 8D 9C 9D JC JD QC QD AC AD 2C 2D 3H',
        '3C 3D 4C 4D 5C 5D 6C 6D 7C 7D 8H 9H 10H',
        'KC KD KH AH 2H 4H 5H 6H 7H JH QH 10C 10D',
        '3S 4S 5S 6S 7S 8S 9S 10S JS QS KS AS 2S',
      ),
    ).toEqual(['p4', 'p2', 'p1', 'p3']);
  });

  it('breaks an equal top pair by suit', () => {
    expect(
      rankingsOf(
        '3D 3H 4D 4H 6D 6H 7D 7H 9D 9H AC AD KS',
        '3S 3C 4S 4C 6S 6C 7S 7C 9S 9C AS AH KD',
        '5S 5C 5D 8S 10S 10C JS JC QS QC 2S 2C KC',
        '5H 8C 8D 8H 10D 10H JD JH QD QH KH 2D 2H',
      )?.slice(0, 2),
    ).toEqual(['p2', 'p1']);
  });

  it('compares pair runs by the run, not by a side pair of 2s', () => {
    expect(
      rankingsOf(
        '3S 3C 4S 4C 5S 5C 6S 6C 7S 7C 2D 2H KS',
        '8S 8C 9S 9C 10S 10C JS JC QS QC AD AH KC',
        '3D 3H 4D 5D 6D 7D 7H 8D 9D 10D JD QD KD',
        '4H 5H 6H 8H 9H 10H JH QH KH AS AC 2S 2C',
      )?.slice(0, 2),
    ).toEqual(['p2', 'p1']);
  });

  it('pays each of two winners from each non-winner', () => {
    const p1: CardId[] = [
      '3S',
      '4C',
      '5D',
      '6H',
      '7S',
      '8C',
      '9D',
      '10H',
      'JS',
      'QC',
      'KD',
      'AH',
      '3C',
    ];
    const p2: CardId[] = [
      '4S',
      '4D',
      '5S',
      '5C',
      '6S',
      '6C',
      '7C',
      '7H',
      '8S',
      '8D',
      '9S',
      '9C',
      'AS',
    ];
    const p3: CardId[] = [
      '10S',
      '10C',
      'JC',
      'JD',
      'QS',
      'QD',
      'KS',
      'KC',
      'AC',
      'AD',
      '2S',
      '2C',
      '2D',
    ];
    const used = new Set<CardId>([...p1, ...p2, ...p3]);
    const p4: CardId[] = createDeck()
      .map((c) => c.id)
      .filter((id) => !used.has(id));
    const hands: [CardId[], CardId[], CardId[], CardId[]] = [p1, p2, p3, p4];
    const state = initThirteenFromHands(hands, { instantWinPerOpponent: 5 }, PLAYERS);
    expect(thirteen.isTerminal(state)).toBe(true);
    expect(state.instantWins).toEqual({ p2: 'five_pair_run', p3: 'five_pair_run' });
    expect(state.rankings).toEqual(['p3', 'p2', 'p1', 'p4']);
    expect(thirteen.settle(state)).toEqual({ p1: -10, p2: 10, p3: 10, p4: -10 });
  });
});

describe('knock-out, 2-penalty, and breaker-on-2 payouts', () => {
  it('applies knockoutMultiplier and held 2-penalty when 1st finishes before an opponent plays', () => {
    // p1 holds 3S + a 12-card run (3..A) -> can go out in 2 plays! Wait: 3S + 4..A run = 11 cards?
    // Better: p1 holds 3S + 4S..AS (12-card run: 3S,4S,5S,6S,7S,8S,9S,10S,JS,QS,KS,AS = 12 cards) + 2S? No, play 12-card run including 3S, then play 2S!
    // That way p1 goes out on turn 2 before p3 or p4 can stop p1 if they pass on 12-card run (nobody else has 12-card run!)
    // Let's trace:
    // p1 plays 12-card run (3S..AS).
    // p2, p3, p4 pass -> p1 wins trick, leads 2S (Wait: if p1 leads 2S, game ends if p1 goes out? Check!)
    // Actually if p2 plays something and p3/p4 pass, p2 has played (not KO), while p3 and p4 have NOT played (KO)!
    const hands: [CardId[], CardId[], CardId[], CardId[]] = [
      ['3S', '4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', 'AS', '3C'],
      ['4C', '5C', '6C', '7C', '8C', '9C', '10C', 'JC', 'QC', 'KC', 'AC', '3D', '4D'],
      ['3H', '4H', '5H', '6H', '7H', '8H', '9H', '10H', 'JH', 'QH', 'KH', '2C', '2H'], // holds black 2 + red 2!
      ['5D', '6D', '7D', '8D', '9D', '10D', 'JD', 'QD', 'KD', 'AD', 'AH', '2S', '2D'], // holds black 2 + red 2!
    ];
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    expect(state.currentTurn).toBe('p1');

    // p1 plays 12-card run (3S..AS), leaving only 3C!
    state = playStep(
      state,
      'p1',
      {
        type: 'play',
        cards: ['3S', '4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', 'AS'],
      },
      0,
    );
    // Nobody can beat a 12-card run -> p2, p3, p4 pass -> p1 leads 3C and wins 1st!
    state = playStep(state, 'p2', { type: 'pass' }, 1);
    state = playStep(state, 'p3', { type: 'pass' }, 2);
    state = playStep(state, 'p4', { type: 'pass' }, 3);
    expect(state.currentTurn).toBe('p1');

    // p1 plays last card 3C -> p1 is 1st! p2, p3, p4 have NOT played a single card -> all 3 knocked out!
    state = playStep(state, 'p1', { type: 'play', cards: ['3C'] }, 4);
    expect(thirteen.isTerminal(state)).toBe(true);
    expect(state.knockedOut).toEqual(['p2', 'p3', 'p4']);
    expect(state.rankings).toEqual(['p1', 'p2', 'p3', 'p4']);

    // Base KO payment: the normal 4th-to-1st amount, 2 (knockoutMultiplier 1), plus held-2 penalties.
    // Held 2s: p2 has 0, p3 has 2C(1) + 2H(2) = 3, p4 has 2S(1) + 2D(2) = 3.
    // Total: p2 = -2, p3 = -5, p4 = -5, p1 = +12. Sum = 0!
    const deltas = thirteen.settle(state);
    expect(deltas).toEqual({ p1: 12, p2: -2, p3: -5, p4: -5 });
    expect(thirteen.viewFor(state, 'p1').pointDeltas).toEqual(deltas);
    expect(thirteen.viewFor(state, 'p1').payments).toEqual([
      { from: 'p2', to: 'p1', amount: 2, reason: 'knockout' },
      { from: 'p3', to: 'p1', amount: 2, reason: 'knockout' },
      { from: 'p4', to: 'p1', amount: 2, reason: 'knockout' },
      { from: 'p3', to: 'p1', amount: 3, reason: 'twos' },
      { from: 'p4', to: 'p1', amount: 3, reason: 'twos' },
    ]);
  });

  it('continues play for 2nd/3rd when 1 player is knocked out', () => {
    // p1 empties hand in 2 tricks, after p2 and p3 each play once, while p4 never plays.
    const hands: [CardId[], CardId[], CardId[], CardId[]] = [
      ['3S', '4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', 'AS', '3C'],
      ['4C', '5C', '6C', '7C', '8C', '9C', '10C', 'JC', 'QC', 'KC', 'AC', '4D', 'AH'],
      ['5D', '6D', '7D', '8D', '9D', '10D', 'JD', 'QD', 'KD', 'AD', '2S', '2C', '2D'],
      ['3H', '4H', '5H', '6H', '7H', '8H', '9H', '10H', 'JH', 'QH', 'KH', '3D', '2H'],
    ];
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    // p1 plays 3S
    state = playStep(state, 'p1', { type: 'play', cards: ['3S'] }, 0);
    // p2 plays 4D (so p2 hasPlayed = true)
    state = playStep(state, 'p2', { type: 'play', cards: ['4D'] }, 1);
    // p3 plays 2S (so p3 hasPlayed = true)
    state = playStep(state, 'p3', { type: 'play', cards: ['2S'] }, 2);
    // p4 passes (hasPlayed = false!)
    state = playStep(state, 'p4', { type: 'pass' }, 3);
    // p1 passes, p2 passes -> p3 wins trick and leads!
    state = playStep(state, 'p1', { type: 'pass' }, 4);
    state = playStep(state, 'p2', { type: 'pass' }, 5);
    expect(state.currentTurn).toBe('p3');

    // Trick 2: p3 leads 10-card run 5D..AD, p4 passes, p1 passes, p2 plays 10-card run? No, p2 has 4C..AC (11 cards), play 4C..KC (10 cards)!
    state = playStep(
      state,
      'p3',
      { type: 'play', cards: ['5D', '6D', '7D', '8D', '9D', '10D', 'JD', 'QD', 'KD', 'AD'] },
      6,
    );
    state = playStep(state, 'p4', { type: 'pass' }, 7);
    // Wait: let p1 beat p3 with 4S..KS? Even simpler: p3 leads 5D, p4 passes, p1 plays 4S..AS (11 cards) -> wait, p1 has 12 cards left!
    // Let's check: p1 actually passed on 2S, now p1 leads? No, p3 led 10-card run, p4 passed, p1 passes, p2 passes -> p3 leads 2C, p4 passes, p1 passes, p2 passes -> p3 leads 2D...
    // Actually in our test, p3 has ['2C', '2D'] left! Let p3 lead 2C, everyone passes, p3 leads 2D, everyone passes -> p3 wins 1st, and BOTH p4 AND p1 played? p1 played 3S! So ONLY p4 hasPlayed = false!
    state = playStep(state, 'p1', { type: 'pass' }, 8);
    state = playStep(state, 'p2', { type: 'pass' }, 9);
    expect(state.currentTurn).toBe('p3');
    state = playStep(state, 'p3', { type: 'play', cards: ['2C'] }, 10);
    state = playStep(state, 'p4', { type: 'pass' }, 11);
    state = playStep(state, 'p1', { type: 'pass' }, 12);
    state = playStep(state, 'p2', { type: 'pass' }, 13);
    expect(state.currentTurn).toBe('p3');
    state = playStep(state, 'p3', { type: 'play', cards: ['2D'] }, 14);
    // p3 finished 1st and p4 never played -> p4 is knocked out immediately and skipped.
    expect(state.finishedOrder).toEqual(['p3']);
    expect(state.knockedOut).toEqual(['p4']);
    expect(state.currentTurn).toBe('p1');
    state = playStep(state, 'p1', { type: 'pass' }, 15);
    state = playStep(state, 'p2', { type: 'pass' }, 16);

    // p1 and p2 are still active, so game is NOT over yet!
    expect(thirteen.isTerminal(state)).toBe(false);
    // Lead passes to next active player after trick winner p3 -> p1!
    expect(state.currentTurn).toBe('p1');

    // Now p1 plays 11-card run (4S..AS) + 3C -> let p1 finish 2nd and p2 automatically 3rd!
    state = playStep(
      state,
      'p1',
      { type: 'play', cards: ['4S', '5S', '6S', '7S', '8S', '9S', '10S', 'JS', 'QS', 'KS', 'AS'] },
      17,
    );
    state = playStep(state, 'p2', { type: 'pass' }, 18);
    state = playStep(state, 'p1', { type: 'play', cards: ['3C'] }, 19);

    expect(thirteen.isTerminal(state)).toBe(true);
    expect(state.rankings).toEqual(['p3', 'p1', 'p2', 'p4']);
    // p4 (KO, holds 2H) pays p3: 2 (normal amount) + 2 (red 2) = 4.
    // p2 (3rd) pays p1 (2nd): 1.
    expect(thirteen.settle(state)).toEqual({ p1: 1, p2: -1, p3: 4, p4: -4 });
  });
});

describe('breaker-on-2 stacking and breaker-over-breaker', () => {
  it('pays stacking black/red 2 penalties for breaker-on-2 and moves the debt up on breaker-over-breaker', () => {
    const hands = buildRemainingHands([
      ['2S', '2H', '4D', '5D'],
      ['3S', '6S', '6C', '7S', '7C', '8S', '8C'],
      ['9S', '9C', '9D', '9H'],
      ['10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    // p2 opens with 3S
    state = playStep(state, 'p2', { type: 'play', cards: ['3S'] }, 0);
    state = playStep(state, 'p3', { type: 'pass' }, 1);
    state = playStep(state, 'p4', { type: 'pass' }, 2);
    // p1 plays 2S (single black 2)
    state = playStep(state, 'p1', { type: 'play', cards: ['2S'] }, 3);
    // p2 breaks 2S with 3-pairs (6-7-8) -> p1 pays p2 1 point
    state = playStep(state, 'p2', { type: 'play', cards: ['6S', '6C', '7S', '7C', '8S', '8C'] }, 4);
    expect(state.transfers).toEqual([{ from: 'p1', to: 'p2', amount: 1, reason: 'breaker-on-2' }]);

    // p3 passed at step 1, so p3 is locked out for non-top breakers (quad).
    expect(
      thirteen.validate(
        state,
        { type: 'play', cards: ['9S', '9C', '9D', '9H'] },
        'p3',
        ctxAt('t', 5),
      ).ok,
    ).toBe(false);

    // p4 passed at step 2, EXCEPT p4 holds 4-pairs (10-J-Q-K), so turn stops on p4.
    // 4-pairs over 3-pairs: p1 is off the hook, p2 pays p4 the 2 value + 2 bonus.
    expect(state.currentTurn).toBe('p4');
    state = playStep(
      state,
      'p4',
      { type: 'play', cards: ['10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'] },
      5,
    );
    expect(state.transfers).toEqual([{ from: 'p2', to: 'p4', amount: 3, reason: 'breaker-on-2' }]);
  });

  it('charges the chopped player for every 2 played in the trick', () => {
    const hands = buildRemainingHands([
      ['2S'],
      ['2H', '4D'],
      ['3S', '9S', '9C', '9D', '9H'],
      ['5S'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    state = playStep(state, 'p3', { type: 'play', cards: ['3S'] });
    state = playStep(state, 'p4', { type: 'play', cards: ['5S'] });
    state = playStep(state, 'p1', { type: 'play', cards: ['2S'] });
    state = playStep(state, 'p2', { type: 'play', cards: ['2H'] });
    state = playStep(state, 'p3', { type: 'play', cards: ['9S', '9C', '9D', '9H'] });
    expect(state.transfers).toEqual([{ from: 'p2', to: 'p3', amount: 3, reason: 'breaker-on-2' }]);
  });

  it('adds 2 to the debt for every chop that gets chopped', () => {
    const hands = buildRemainingHands([
      ['2S'],
      ['3S', '6S', '6C', '7S', '7C', '8S', '8C'],
      ['4S', '9S', '9C', '9D', '9H'],
      ['5S', '10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    state = playStep(state, 'p2', { type: 'play', cards: ['3S'] });
    state = playStep(state, 'p3', { type: 'play', cards: ['4S'] });
    state = playStep(state, 'p4', { type: 'play', cards: ['5S'] });
    state = playStep(state, 'p1', { type: 'play', cards: ['2S'] });
    state = playStep(state, 'p2', { type: 'play', cards: ['6S', '6C', '7S', '7C', '8S', '8C'] });
    state = playStep(state, 'p3', { type: 'play', cards: ['9S', '9C', '9D', '9H'] });
    expect(state.transfers).toEqual([{ from: 'p2', to: 'p3', amount: 3, reason: 'breaker-on-2' }]);
    state = playStep(state, 'p4', {
      type: 'play',
      cards: ['10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'],
    });
    expect(state.transfers).toEqual([{ from: 'p3', to: 'p4', amount: 5, reason: 'breaker-on-2' }]);
  });

  it('charges nothing for chopping a last card, but chopping that chop still pays', () => {
    const hands = buildRemainingHands([
      ['2S'],
      ['3S', '6S', '6C', '7S', '7C', '8S', '8C'],
      ['4S', '9S', '9C', '9D', '9H'],
      ['5S'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    state = playStep(state, 'p2', { type: 'play', cards: ['3S'] });
    state = playStep(state, 'p3', { type: 'play', cards: ['4S'] });
    state = playStep(state, 'p4', { type: 'play', cards: ['5S'] });
    state = playStep(state, 'p1', { type: 'play', cards: ['2S'] });
    // As if that 2 had been p1's last card, with an older chop already on the books.
    const earlier = { from: 'p4', to: 'p3', amount: 2, reason: 'breaker-on-2' as const };
    state = {
      ...state,
      hands: { ...state.hands, p1: [] },
      finishedOrder: ['p1'],
      transfers: [earlier],
    };
    state = playStep(state, 'p2', { type: 'play', cards: ['6S', '6C', '7S', '7C', '8S', '8C'] });
    expect(state.transfers).toEqual([earlier]);
    state = playStep(state, 'p3', { type: 'play', cards: ['9S', '9C', '9D', '9H'] });
    expect(state.transfers).toEqual([
      earlier,
      { from: 'p2', to: 'p3', amount: 3, reason: 'breaker-on-2' },
    ]);
  });

  it('pays nothing when a chop with no 2 underneath is chopped', () => {
    const hands = buildRemainingHands([
      ['3S', '6S', '6C', '7S', '7C', '8S', '8C'],
      ['9S', '9C', '9D', '9H'],
      [],
      [],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    state = playStep(state, 'p1', { type: 'play', cards: ['3S'] });
    state = playStep(state, 'p2', { type: 'pass' });
    state = playStep(state, 'p3', { type: 'pass' });
    state = playStep(state, 'p4', { type: 'pass' });
    state = playStep(state, 'p1', { type: 'play', cards: ['6S', '6C', '7S', '7C', '8S', '8C'] });
    // A led breaker has no 2 under it, so chopping it moves no points.
    state = playStep(state, 'p2', { type: 'play', cards: ['9S', '9C', '9D', '9H'] });
    expect(state.transfers).toEqual([]);
    // Still listed as a chop; the lead itself is not one.
    expect(state.history.map((e) => e.type === 'play' && e.chop).slice(-2)).toEqual([false, true]);
  });

  it.each([
    // [finished, knocked out, held cards, expected deltas]
    [['p1', 'p2', 'p3', 'p4'], [], { p4: ['2S', '2H'] }, { p1: 2, p2: 1, p3: 2, p4: -5 }],
    [['p1', 'p2', 'p3'], ['p4'], { p3: ['2C'], p4: ['2D'] }, { p1: 4, p2: 2, p3: -2, p4: -4 }],
    [['p1', 'p2'], ['p3', 'p4'], { p2: ['2H'] }, { p1: 4, p2: 0, p3: -2, p4: -2 }],
  ])('pays held 2s to whoever beat the holder (%j, out %j)', (finished, out, held, expected) => {
    const state: ThirteenState = {
      ...thirteen.init('held-twos', undefined, [...PLAYERS]),
      hands: { p1: [], p2: [], p3: [], p4: [], ...(held as Record<string, CardId[]>) },
      finishedOrder: finished,
      knockedOut: out,
      rankings: [...finished, ...out],
      transfers: [],
      instantWins: {},
      over: true,
    };
    expect(thirteen.settle(state)).toEqual(expected);
  });

  it('stacks black + red 2s when 4-pairs breaks pair of 2s (2S + 2H => 3 points)', () => {
    const hands = buildRemainingHands([
      ['2S', '2H'],
      ['3S', '3C'],
      ['10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'],
      ['4D', '5D'],
    ]);
    let state = initThirteenFromHands(hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    state = playStep(state, 'p2', { type: 'play', cards: ['3S', '3C'] }, 0);
    state = playStep(state, 'p3', { type: 'pass' }, 1);
    state = playStep(state, 'p4', { type: 'pass' }, 2);
    state = playStep(state, 'p1', { type: 'play', cards: ['2S', '2H'] }, 3);
    // p2 passes, p3 (passed!) wakes up for 4-pairs!
    state = playStep(state, 'p2', { type: 'pass' }, 4);
    expect(state.currentTurn).toBe('p3');
    state = playStep(
      state,
      'p3',
      { type: 'play', cards: ['10S', '10C', 'JS', 'JC', 'QS', 'QC', 'KS', 'KC'] },
      5,
    );
    expect(state.transfers).toEqual([{ from: 'p1', to: 'p3', amount: 3, reason: 'breaker-on-2' }]);
  });
});

describe('system actions & view security', () => {
  it('handles system/timeout (auto-pass if legal else lowest legal play) and rejects disconnect/reconnect/abandon', () => {
    const seed = 'timeout-test-seed';
    let state = thirteen.init(seed, undefined, [...PLAYERS]);
    if (thirteen.isTerminal(state)) {
      state = thirteen.init('timeout-test-seed-2', undefined, [...PLAYERS]);
    }
    const starter = state.currentTurn!;
    expect(
      thirteen.validate(state, { type: 'system/disconnect' }, 'system', ctxAt(seed, 0)).ok,
    ).toBe(false);
    expect(
      thirteen.validate(state, { type: 'system/reconnect' }, 'system', ctxAt(seed, 0)).ok,
    ).toBe(false);
    expect(thirteen.validate(state, { type: 'system/abandon' }, 'system', ctxAt(seed, 0)).ok).toBe(
      false,
    );

    // Timeout on leader plays lowest legal play (3S)
    state = thirteen.apply(state, { type: 'system/timeout' }, 'system', ctxAt(seed, 0));
    expect(state.lastPlay?.player).toBe(starter);
    expect(state.lastPlay?.cards).toEqual(['3S']);
    expect(state.isFirstPlayOfGame).toBe(false);

    // Timeout on follower auto-passes
    const follower = state.currentTurn!;
    state = thirteen.apply(
      state,
      { type: 'system/timeout', player: follower },
      'system',
      ctxAt(seed, 1),
    );
    expect(state.passedAtPlayCount[follower]).toBe(1);
  });

  it('never exposes seed or other players hands in viewFor and secretsOf matches own hand', () => {
    const seed = 'super-secret-thirteen-seed';
    const state = thirteen.init(seed, undefined, [...PLAYERS]);

    for (const p of PLAYERS) {
      const view = thirteen.viewFor(state, p);
      const viewJson = JSON.stringify(view);
      expect(viewJson).not.toContain(seed);
      expect(view.hand).toEqual(state.hands[p]);
      expect(thirteen.secretsOf(state, p)).toEqual(state.hands[p]);
      expect(view.pointDeltas).toEqual(state.over ? thirteen.settle(state) : null);
      expect(view.payments).toEqual([]);

      for (const other of PLAYERS) {
        if (other === p) continue;
        for (const secretCard of thirteen.secretsOf(state, other)) {
          expect(viewJson).not.toContain(secretCard);
        }
      }
    }
    expect(thirteen.secretsOf(state, 'outsider')).toEqual([]);
    expect(thirteen.viewFor(state, 'outsider').hand).toEqual([]);
  });
});

describe('settle zero-sum property across random full games', () => {
  function assertCardConservation(state: ThirteenState, playedCards: readonly CardId[]): void {
    const inHands = PLAYERS.flatMap((p) => state.hands[p] ?? []);
    const allCards = [...inHands, ...playedCards];
    expect(allCards).toHaveLength(52);
    expect(new Set(allCards).size).toBe(52);
  }

  it('terminates and settles to zero-sum integers across many seeded random games', () => {
    const numGames = 100;
    for (let g = 0; g < numGames; g++) {
      const seed = `prop-game-${g}`;
      const rng = createRng(seed);
      let state = thirteen.init(seed, undefined, [...PLAYERS]);
      const playedCards: CardId[] = [];
      let step = 0;

      // Card conservation invariant: remaining hands + played cards == 52 distinct ids
      assertCardConservation(state, playedCards);

      while (!thirteen.isTerminal(state)) {
        const actor = state.currentTurn;
        expect(actor).not.toBeNull();
        const actions = thirteen.legalActions(state, actor as PlayerId);
        expect(actions.length).toBeGreaterThan(0);

        const chosen = rng.pick(actions);
        if (chosen.type === 'play') {
          playedCards.push(...chosen.cards);
        }
        state = thirteen.apply(state, chosen, actor as PlayerId, ctxAt(seed, step));
        step += 1;
        expect(step).toBeLessThan(1000);

        assertCardConservation(state, playedCards);
      }

      const deltas = thirteen.settle(state);
      const sum = PLAYERS.reduce((acc, p) => {
        const val = deltas[p];
        expect(Number.isInteger(val)).toBe(true);
        return acc + (val ?? 0);
      }, 0);
      expect(sum).toBe(0);

      const net: Record<PlayerId, number> = { p1: 0, p2: 0, p3: 0, p4: 0 };
      for (const { from, to, amount } of thirteen.viewFor(state, 'p1').payments) {
        expect(amount).toBeGreaterThan(0);
        net[from]! -= amount;
        net[to]! += amount;
      }
      expect(net).toEqual(deltas);
    }
  });
});

describe('leader carried over from the previous game', () => {
  const players = ['p1', 'p2', 'p3', 'p4'];

  it('lets the given player lead any combo, with no 3S rule', () => {
    const state = thirteen.init('rematch', { leader: 'p3' }, players);
    expect(state.currentTurn).toBe('p3');
    expect(state.isFirstPlayOfGame).toBe(false);
  });

  it('falls back to the 3S holder when the leader is not seated', () => {
    const state = thirteen.init('rematch', { leader: 'p9' }, players);
    expect(state.hands[state.currentTurn!]).toContain('3S');
    expect(state.isFirstPlayOfGame).toBe(true);
  });
});

describe('round history', () => {
  const chopped = (state: ThirteenState) =>
    state.history.flatMap((e) => (e.type === 'play' && e.transfer ? [e.transfer] : []));

  interface Scenario {
    readonly hands: [CardId[], CardId[], CardId[], CardId[]];
    readonly actions: (ThirteenAction & { actor: PlayerId })[];
  }
  const scenarios = (
    JSON.parse(
      readFileSync(new URL('../scenarios/chops-and-chop-on-chop.json', import.meta.url), 'utf8'),
    ) as { play: (Scenario & { name: string })[] }
  ).play;

  it.each(scenarios)('keeps the history transfers equal to the settled ones: $name', (c) => {
    let state = initThirteenFromHands(c.hands, DEFAULT_THIRTEEN_CONFIG, PLAYERS);
    for (const [i, { actor, ...action }] of c.actions.entries()) {
      state = playStep(state, actor, action, i);
      expect(state.history).toHaveLength(i + 1);
      expect(state.history[i]).toMatchObject({ player: actor, ...action });
      expect(chopped(state)).toEqual(state.transfers);
    }
  });

  it('shows every player the same played cards once the game is over, and nothing before', () => {
    for (let game = 0; game < 50; game++) {
      const rng = createRng(`history-${game}`);
      let state = thirteen.init(`history-${game}`, undefined, [...PLAYERS]);
      let steps = 0;
      while (!state.over) {
        expect(thirteen.viewFor(state, state.currentTurn!).history).toEqual([]);
        const legal = thirteen.legalActions(state, state.currentTurn!);
        state = playStep(state, state.currentTurn!, legal[rng.int(legal.length)]!, steps++);
      }
      const { history } = thirteen.viewFor(state, 'p1');
      expect(history).toHaveLength(steps);
      expect(chopped(state)).toEqual(state.transfers);
      for (const p of PLAYERS) expect(thirteen.viewFor(state, p).history).toEqual(history);

      // Played and still-held cards partition the deck, so no unplayed card is listed.
      const played = history.flatMap((e) => (e.type === 'play' ? e.cards : []));
      const all = [...played, ...Object.values(state.hands).flat()];
      expect(all).toHaveLength(52);
      expect(new Set(all).size).toBe(52);
    }
  });

  it('shows every viewer the played cards, split at the trick still on the table', () => {
    let endedByPlay = 0;
    for (let game = 0; game < 50; game++) {
      const rng = createRng(`pile-${game}`);
      let state = thirteen.init(`pile-${game}`, undefined, [...PLAYERS]);
      let steps = 0;
      while (!state.over) {
        const legal = thirteen.legalActions(state, state.currentTurn!);
        const action = legal[rng.int(legal.length)]!;
        state = playStep(state, state.currentTurn!, action, steps++);
        const { pile, earlierPlays, lastPlay } = thirteen.viewFor(state, 'p1');
        if (action.type === 'play' && !lastPlay) endedByPlay++;
        expect(pile.at(-1) ?? null).toEqual(lastPlay);
        const plays = state.history.flatMap((e) =>
          e.type === 'play'
            ? [{ player: e.player, cards: e.cards, comboKind: e.comboKind, length: e.length }]
            : [],
        );
        expect([...earlierPlays, ...pile]).toEqual(plays);
        const held = new Set(Object.values(state.hands).flat());
        expect(plays.flatMap((e) => e.cards).filter((id) => held.has(id))).toEqual([]);
        for (const viewer of [...PLAYERS, 'spectator']) {
          const view = thirteen.viewFor(state, viewer);
          expect([view.pile, view.earlierPlays]).toEqual([pile, earlierPlays]);
        }
      }
    }
    // The case where a play is only ever visible among the earlier ones.
    expect(endedByPlay).toBeGreaterThan(0);
  });

  it('records the move a timeout makes', () => {
    const state = thirteen.init('history-timeout', undefined, [...PLAYERS]);
    const next = thirteen.apply(state, { type: 'system/timeout' }, 'system', ctxAt(state.seed, 1));
    expect(next.history).toEqual([expect.objectContaining({ player: state.currentTurn })]);
  });
});
