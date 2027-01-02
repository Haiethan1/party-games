import { createRng, rngFor, type Ctx, type PlayerId } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { chooseBotAction, type ThirteenBotView } from './bot.js';
import { initThirteenFromHands, thirteen, type ThirteenAction } from './plugin.js';

function makeView(overrides: Partial<ThirteenBotView> = {}): ThirteenBotView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '4C', '5D', '6H', 'KD', '2S'],
    handCounts: { p1: 6, p2: 8, p3: 7, p4: 9 },
    currentTurn: 'p1',
    lastPlay: null,
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    ...overrides,
  };
}

describe('chooseBotAction', () => {
  it('leads with lowest combo preferring longer combos that dump low cards', () => {
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', 'KH', '2S'],
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['4C'] },
      { type: 'play', cards: ['3S', '4C', '5D'] },
      { type: 'play', cards: ['3S', '4C', '5D', '6H'] },
      { type: 'play', cards: ['KH'] },
      { type: 'play', cards: ['2S'] },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['3S', '4C', '5D', '6H'] });
  });

  it('prefers low singles over dumping high runs like Q-K-A when leading', () => {
    const view = makeView({
      hand: ['3S', 'QD', 'KH', 'AS', '2C'],
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['QD', 'KH', 'AS'] },
      { type: 'play', cards: ['2C'] },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['3S'] });
  });

  it('avoids spending 2s or breakers when leading if non-expensive options exist', () => {
    const view = makeView({
      hand: ['7S', '7C', '7D', '7H', 'KS'],
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['7S', '7C', '7D', '7H'] },
      { type: 'play', cards: ['KS'] },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['KS'] });
  });

  it('plays the lowest legal beating combo when following without spending 2s or breakers', () => {
    const view = makeView({
      hand: ['4S', '8D', 'KC', '2H'],
      lastPlay: { player: 'p2', cards: ['6S'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['8D'] },
      { type: 'play', cards: ['KC'] },
      { type: 'play', cards: ['2H'] },
      { type: 'pass' },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['8D'] });
  });

  it('passes rather than spending 2s or breakers when opponents still have >3 cards', () => {
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', '2H'],
      handCounts: { p1: 5, p2: 7, p3: 6, p4: 8 },
      lastPlay: { player: 'p2', cards: ['AS'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['2H'] }, { type: 'pass' }];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'pass' });
  });

  it('spends a 2 or breaker when passing would let an opponent go out', () => {
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', '2H'],
      handCounts: { p1: 5, p2: 2, p3: 6, p4: 8 },
      lastPlay: { player: 'p2', cards: ['AS'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['2H'] }, { type: 'pass' }];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['2H'] });
  });

  it('spends a 2 or breaker when the bot is the only player with >3 cards left', () => {
    const view = makeView({
      hand: ['5S', '6C', '7D', '8H', '2S'],
      handCounts: { p1: 5, p2: 3, p3: 3, p4: 0 },
      finishedOrder: ['p4'],
      lastPlay: { player: 'p2', cards: ['KH'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['2S'] }, { type: 'pass' }];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['2S'] });
  });

  it('plays a 2 or breaker when it immediately empties the hand to win', () => {
    const view = makeView({
      hand: ['2H'],
      handCounts: { p1: 1, p2: 7, p3: 6, p4: 8 },
      lastPlay: { player: 'p2', cards: ['AS'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['2H'] }, { type: 'pass' }];
    const chosen = chooseBotAction(view, legalActions, () => 0);
    expect(chosen).toEqual({ type: 'play', cards: ['2H'] });
  });

  it('property test: 200 full 4-bot games always terminate, stay legal, and settle to zero', () => {
    const players: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];
    const botFn = thirteen.bot;
    expect(botFn).toBeTypeOf('function');

    for (let i = 0; i < 200; i++) {
      const seed = `bot-prop-${i}`;
      let state = thirteen.init(seed, undefined, players);
      let step = 0;

      while (!thirteen.isTerminal(state)) {
        expect(step, `Seed ${seed} exceeded max steps`).toBeLessThan(600);
        const actor = state.currentTurn;
        expect(actor).not.toBeNull();
        const actorId = actor as PlayerId;

        const legal = thirteen.legalActions(state, actorId);
        expect(legal.length).toBeGreaterThan(0);

        const view = thirteen.viewFor(state, actorId);
        const action = botFn!(view, legal, rngFor(seed, step));

        expect(legal).toContainEqual(action);

        const ctx: Ctx = { seed, step, at: 1_700_000_000_000 + step * 900 };
        expect(thirteen.validate(state, action, actorId, ctx)).toEqual({ ok: true });
        state = thirteen.apply(state, action, actorId, ctx);
        step += 1;
      }

      const deltas = thirteen.settle(state);
      const sum = Object.values(deltas).reduce((acc, v) => acc + v, 0);
      expect(sum).toBe(0);
      expect(Object.keys(deltas).sort()).toEqual([...players].sort());
      // Exercise createRng usage so rng parameter behavior is also deterministic
      expect(createRng(seed).int(4)).toBeLessThan(4);
    }
  });

  it('normal difficulty matches omitted difficulty and consumes rngInt identically', () => {
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', 'KD', '2S'],
      lastPlay: { player: 'p2', cards: ['2C'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['2S'] }, { type: 'pass' }];
    const callsDefault: number[] = [];
    const callsNormal: number[] = [];
    const a = chooseBotAction(view, legalActions, (n) => {
      callsDefault.push(n);
      return 0;
    });
    const b = chooseBotAction(
      view,
      legalActions,
      (n) => {
        callsNormal.push(n);
        return 0;
      },
      'normal',
    );
    expect(b).toEqual(a);
    expect(callsNormal).toEqual(callsDefault);
  });

  it('easy takes an immediate winning play even when rng would pick randomly', () => {
    const view = makeView({
      hand: ['8D'],
      lastPlay: { player: 'p2', cards: ['6S'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['8D'] }, { type: 'pass' }];
    // rngInt returning max-1 would pick pass if easy didn't prioritize winning
    const chosen = chooseBotAction(view, legalActions, (max) => max - 1, 'easy');
    expect(chosen).toEqual({ type: 'play', cards: ['8D'] });
  });

  it('easy sometimes picks a random legal action and sometimes plays normal based on rngInt', () => {
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', 'KD', '2S'],
      lastPlay: null,
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['3S', '4C', '5D', '6H'] },
      { type: 'play', cards: ['2S'] },
    ];
    // Coin flip 0 -> random legal action (index 2 = 2S)
    const randomPick = chooseBotAction(view, legalActions, (max) => (max === 2 ? 0 : 2), 'easy');
    expect(randomPick).toEqual({ type: 'play', cards: ['2S'] });

    // Coin flip 1 -> falls through to normal
    const normalPick = chooseBotAction(view, legalActions, (max) => (max === 2 ? 1 : 0), 'easy');
    expect(normalPick).toEqual(chooseBotAction(view, legalActions, () => 0, 'normal'));
  });

  it('hard preserves a combo instead of breaking it when following', () => {
    // Hand holds a clean run 5-6-7-8 and no single higher than 4 other than cards in the run.
    // Normal breaks the run by playing 6D over 4S; Hard should pass to keep the 4-card run intact.
    const view = makeView({
      hand: ['5S', '6D', '7C', '8H', '9S', 'KD'],
      handCounts: { p1: 6, p2: 7, p3: 6, p4: 8 },
      lastPlay: { player: 'p2', cards: ['4S'], comboKind: 'single', length: 1 },
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['5S'] },
      { type: 'play', cards: ['6D'] },
      { type: 'play', cards: ['7C'] },
      { type: 'play', cards: ['8H'] },
      { type: 'play', cards: ['9S'] },
      { type: 'play', cards: ['KD'] },
      { type: 'pass' },
    ];
    // Playing KD leaves the 5-card run intact (2 combos -> 1 combo), whereas playing 5S breaks the run
    const chosen = chooseBotAction(view, legalActions, () => 0, 'hard');
    expect(chosen).not.toEqual({ type: 'play', cards: ['5S'] });
    expect(chosen).not.toEqual({ type: 'play', cards: ['6D'] });
    expect(chosen).not.toEqual({ type: 'play', cards: ['7C'] });
    expect(chosen).not.toEqual({ type: 'play', cards: ['8H'] });
    expect(chosen).not.toEqual({ type: 'play', cards: ['9S'] });
  });

  it('hard plans its exit by choosing the lead that leaves the fewest remaining combos', () => {
    // Hand: 3S, 4C, 5D, 6H, 6S (a pair of 6s + run 3-4-5, or run 3-4-5-6 + single 6).
    // Both partition to 2 combos, so add 7D: 3-4-5 + 6-6 + 7 (3 combos) vs 3-4-5-6-7 + 6 (2 combos).
    // Leading 3S-4C-5D-6H-7D leaves just a single 6S (1 combo to go out!).
    // Leading 3S-4C-5D leaves 6H, 6S, 7D (2 combos).
    const view = makeView({
      hand: ['3S', '4C', '5D', '6H', '6S', '7D'],
      handCounts: { p1: 6, p2: 8, p3: 7, p4: 9 },
      lastPlay: null,
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['3S', '4C', '5D'] },
      { type: 'play', cards: ['3S', '4C', '5D', '6H'] },
      { type: 'play', cards: ['3S', '4C', '5D', '6H', '7D'] },
      { type: 'play', cards: ['6H', '6S'] },
      { type: 'play', cards: ['7D'] },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0, 'hard');
    expect(chosen).toEqual({ type: 'play', cards: ['3S', '4C', '5D', '6H', '7D'] });
  });

  it('hard reacts to an opponent holding 1 card by not leading a low single', () => {
    const view = makeView({
      hand: ['3S', '8D', 'KC', 'AD'],
      handCounts: { p1: 4, p2: 1, p3: 6, p4: 7 },
      lastPlay: null,
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['8D'] },
      { type: 'play', cards: ['KC'] },
      { type: 'play', cards: ['AD'] },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0, 'hard');
    expect(chosen).toEqual({ type: 'play', cards: ['AD'] });
  });

  it('hard avoids passing when it has not played yet and an opponent is close to winning', () => {
    const view = makeView({
      hand: ['5S', '6D', '7C', '8H', '9S', 'KD'],
      handCounts: { p1: 6, p2: 2, p3: 5, p4: 7 },
      lastPlay: { player: 'p2', cards: ['4S'], comboKind: 'single', length: 1 },
      hasPlayed: { p1: false, p2: true, p3: true, p4: true },
    });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['5S'] },
      { type: 'play', cards: ['6D'] },
      { type: 'pass' },
    ];
    const chosen = chooseBotAction(view, legalActions, () => 0, 'hard');
    expect(chosen.type).toBe('play');
  });

  it('changing opponents hidden hands does not change bot choice for any difficulty', () => {
    const players: PlayerId[] = ['p1', 'p2', 'p3', 'p4'];
    const baseHands: [string[], string[], string[], string[]] = [
      ['3S', '4C', '5D', '6H', '7S', '7C', '7D', '9D', '10H', 'JS', 'QC', 'KD', '2S'],
      ['3C', '4D', '5H', '6S', '8C', '8D', '8H', '9H', '10S', 'JC', 'QD', 'KH', 'AS'],
      ['3D', '4H', '5S', '6C', '7H', '9S', '10C', 'JD', 'QH', 'KS', 'AC', 'AD', '2C'],
      ['3H', '4S', '5C', '6D', '8S', '9C', '10D', 'JH', 'QS', 'KC', 'AH', '2D', '2H'],
    ];
    const swappedHands: [string[], string[], string[], string[]] = [
      [...baseHands[0]],
      [...baseHands[3]],
      [...baseHands[1]],
      [...baseHands[2]],
    ];
    const s1 = initThirteenFromHands(baseHands, undefined, players, 'hidden-test');
    const s2 = initThirteenFromHands(swappedHands, undefined, players, 'hidden-test');
    expect(s1.currentTurn).toBe('p1');
    expect(s2.currentTurn).toBe('p1');
    const v1 = thirteen.viewFor(s1, 'p1');
    const v2 = thirteen.viewFor(s2, 'p1');
    const l1 = thirteen.legalActions(s1, 'p1');
    const l2 = thirteen.legalActions(s2, 'p1');
    expect(v1).toEqual(v2);
    expect(l1).toEqual(l2);
    for (const difficulty of ['easy', 'normal', 'hard'] as const) {
      const a1 = thirteen.bot!(v1, l1, rngFor('hidden-test', 0), difficulty);
      const a2 = thirteen.bot!(v2, l2, rngFor('hidden-test', 0), difficulty);
      expect(a1).toEqual(a2);
    }
  });
});
