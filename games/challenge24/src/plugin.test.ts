import { rngFor, type Ctx } from '@party-games/game-kit';
import { runContractSuite } from '@party-games/verify/contract-suite';
import { describe, expect, it } from 'vitest';
import { dealHand } from './deal.js';
import { challenge24, type Challenge24Action } from './plugin.js';
import { solve } from './solver.js';

runContractSuite(challenge24, {
  playerCounts: [2, 3, 4],
  partialLegalActions: true,
});

const ctxAt = (seed: string, step: number): Ctx => ({
  seed,
  step,
  at: 1_700_000_000_000 + step * 1000,
});

function findSeedWithDistinctHands(prefix: string): string {
  for (let i = 0; i < 50; i++) {
    const candidate = `${prefix}-${i}`;
    const h0 = [...dealHand(rngFor(candidate, 0), 9)].sort((a, b) => a - b);
    const h1 = [...dealHand(rngFor(candidate, 1), 9)].sort((a, b) => a - b);
    if (JSON.stringify(h0) !== JSON.stringify(h1)) {
      return candidate;
    }
  }
  throw new Error('Could not find seed with distinct round 0 and round 1 hands');
}

describe('challenge24 timer', () => {
  it('does not add time to the first turn', () => {
    expect(challenge24.firstTurnExtraMs).toBeUndefined();
  });
});

describe('challenge24 scenarios', () => {
  it('first correct answer wins the round and a later answer in the same round targets the NEXT hand', () => {
    const seed = findSeedWithDistinctHands('race-round-seed');
    const s0 = challenge24.init(seed, { rounds: 3, maxNumber: 9 }, ['alice', 'bob']);
    const round0Hand = s0.hand;
    const round1ExpectedHand = dealHand(rngFor(seed, 1), 9);
    expect(round0Hand).not.toEqual(round1ExpectedHand);

    const p1Answer = solve(round0Hand);
    expect(p1Answer).not.toBeNull();

    const actionAlice: Challenge24Action = { type: 'answer', expression: p1Answer as string };
    expect(challenge24.validate(s0, actionAlice, 'alice', ctxAt(seed, 0))).toEqual({ ok: true });

    const s1 = challenge24.apply(s0, actionAlice, 'alice', ctxAt(seed, 0));
    expect(s1.wins).toEqual({ alice: 1, bob: 0 });
    expect(s1.round).toBe(1);
    expect(s1.hand).toEqual(round1ExpectedHand);

    // Bob's late answer for round 0's hand is validated against round 1's hand and rejected
    const bobLateVerdict = challenge24.validate(s1, actionAlice, 'bob', ctxAt(seed, 1));
    expect(bobLateVerdict.ok).toBe(false);
  });

  it('system/timeout advances the round without awarding a win and terminates after final round', () => {
    const seed = 'timeout-seed';
    let state = challenge24.init(seed, { rounds: 2, maxNumber: 9 }, ['p1', 'p2', 'p3']);

    expect(
      challenge24.validate(state, { type: 'system/timeout' }, 'system', ctxAt(seed, 0)),
    ).toEqual({ ok: true });
    state = challenge24.apply(state, { type: 'system/timeout' }, 'system', ctxAt(seed, 0));

    expect(state.round).toBe(1);
    expect(state.wins).toEqual({ p1: 0, p2: 0, p3: 0 });
    expect(challenge24.isTerminal(state)).toBe(false);

    // An unsolved final pool is returned to the players
    expect(state.pool).toBe(6);
    state = challenge24.apply(state, { type: 'system/timeout' }, 'system', ctxAt(seed, 1));
    expect(challenge24.isTerminal(state)).toBe(true);
    expect(challenge24.settle(state)).toEqual({ p1: 0, p2: 0, p3: 0 });
  });

  it('pays each hand pool to its winner, carries an unsolved one over, and settles zero-sum', () => {
    const seed = 'settle-seed';
    let state = challenge24.init(seed, { rounds: 4, maxNumber: 9 }, ['p1', 'p2', 'p3']);

    // p1 wins twice, p2 wins once, one timeout
    state = challenge24.apply(
      state,
      { type: 'answer', expression: solve(state.hand) as string },
      'p1',
      ctxAt(seed, 0),
    );
    state = challenge24.apply(
      state,
      { type: 'answer', expression: solve(state.hand) as string },
      'p2',
      ctxAt(seed, 1),
    );
    state = challenge24.apply(state, { type: 'system/timeout' }, 'system', ctxAt(seed, 2));
    state = challenge24.apply(
      state,
      { type: 'answer', expression: solve(state.hand) as string },
      'p1',
      ctxAt(seed, 3),
    );

    expect(challenge24.isTerminal(state)).toBe(true);
    // n=3. Hand 1: p1 takes 3. Hand 2: p2 takes 3. Hand 3 times out, so its 3 carry into
    // hand 4, which p1 takes for 6. Net: p1 +5, p2 -1, p3 -4.
    const deltas = challenge24.settle(state);
    expect(deltas).toEqual({ p1: 5, p2: -1, p3: -4 });
    expect(state.pool).toBe(0);
    expect(Object.values(deltas).reduce((a, b) => a + b, 0)).toBe(0);
  });

  it('never leaks seed or future hands in viewFor and returns no secrets', () => {
    const seed = findSeedWithDistinctHands('super-secret-seed-xyz');
    const state = challenge24.init(seed, { rounds: 5, maxNumber: 9 }, ['p1', 'p2']);
    const futureHand1 = dealHand(rngFor(seed, 1), 9);

    const view = challenge24.viewFor(state, 'p1');
    expect(Object.keys(view).sort()).toEqual([
      'hand',
      'over',
      'players',
      'pool',
      'round',
      'rounds',
      'wins',
    ]);
    expect(JSON.stringify(view)).not.toContain(seed);
    expect(JSON.stringify(view)).not.toContain(JSON.stringify(futureHand1));
    expect(JSON.stringify(state)).not.toContain(JSON.stringify(futureHand1));
    expect(challenge24.secretsOf(state, 'p1')).toEqual([]);
    expect(challenge24.secretsOf(state, 'p2')).toEqual([]);
  });

  it('rejects malformed or unauthorized actions and ignores extra fields', () => {
    const seed = 'validation-seed';
    const state = challenge24.init(seed, { rounds: 2, maxNumber: 9 }, ['p1', 'p2']);
    const expr = solve(state.hand) as string;

    // Extra fields on valid action are ignored
    const withExtra = { type: 'answer', expression: expr, bogus: 'ignored' } as Challenge24Action;
    expect(challenge24.validate(state, withExtra, 'p1', ctxAt(seed, 0))).toEqual({ ok: true });

    // Malformed expressions rejected
    expect(
      challenge24.validate(state, { type: 'answer', expression: '1 + 1' }, 'p1', ctxAt(seed, 0)).ok,
    ).toBe(false);
    expect(
      challenge24.validate(
        state,
        { type: 'answer', expression: 123 as unknown as string },
        'p1',
        ctxAt(seed, 0),
      ).ok,
    ).toBe(false);

    // Player cannot send system actions; system cannot send player actions or disconnect
    expect(challenge24.validate(state, { type: 'system/timeout' }, 'p1', ctxAt(seed, 0)).ok).toBe(
      false,
    );
    expect(
      challenge24.validate(state, { type: 'system/disconnect' }, 'system', ctxAt(seed, 0)).ok,
    ).toBe(false);
    expect(
      challenge24.validate(state, { type: 'answer', expression: expr }, 'system', ctxAt(seed, 0))
        .ok,
    ).toBe(false);
  });

  it('records lastRound on solve, overwrites it on timeout, and keeps it on the final round', () => {
    const seed = 'last-round-seed';
    const s0 = challenge24.init(seed, { rounds: 3, maxNumber: 9 }, ['alice', 'bob']);
    expect(s0.lastRound).toBeUndefined();
    expect('lastRound' in challenge24.viewFor(s0, 'alice')).toBe(false);

    const expr0 = solve(s0.hand) as string;
    const s1 = challenge24.apply(
      s0,
      { type: 'answer', expression: expr0 },
      'alice',
      ctxAt(seed, 0),
    );
    expect(s1.lastRound).toEqual({ winner: 'alice', expression: expr0 });
    expect(challenge24.viewFor(s1, 'bob').lastRound).toEqual({
      winner: 'alice',
      expression: expr0,
    });

    // Timeout overwrites the earlier solver
    const s2 = challenge24.apply(s1, { type: 'system/timeout' }, 'system', ctxAt(seed, 1));
    expect(s2.lastRound).toEqual({ winner: null, expression: null });
    expect(challenge24.viewFor(s2, 'alice').lastRound).toEqual({
      winner: null,
      expression: null,
    });

    // Final round solve is kept when over is true
    const expr2 = solve(s2.hand) as string;
    const s3 = challenge24.apply(s2, { type: 'answer', expression: expr2 }, 'bob', ctxAt(seed, 2));
    expect(s3.over).toBe(true);
    expect(s3.lastRound).toEqual({ winner: 'bob', expression: expr2 });
    expect(challenge24.viewFor(s3, 'alice').lastRound).toEqual({
      winner: 'bob',
      expression: expr2,
    });

    // Old states without lastRound still work with viewFor
    const legacy = { ...s1 };
    delete legacy.lastRound;
    expect('lastRound' in challenge24.viewFor(legacy, 'alice')).toBe(false);
  });
});
