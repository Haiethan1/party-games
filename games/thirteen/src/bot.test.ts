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

  it('normal difficulty matches golden actions and rng draws from origin/develop', () => {
    const cases: {
      name: string;
      view: ThirteenBotView;
      legal: ThirteenAction[];
      rngVal: number;
      expected: ThirteenAction;
      expectedDraws: number[];
    }[] = [
      {
        name: 'lead-run-vs-single',
        view: makeView({ hand: ['3S', '4C', '5D', '6H', 'KD', '2S'] }),
        legal: [
          { type: 'play', cards: ['3S'] },
          { type: 'play', cards: ['3S', '4C', '5D'] },
          { type: 'play', cards: ['3S', '4C', '5D', '6H'] },
          { type: 'play', cards: ['KD'] },
          { type: 'play', cards: ['2S'] },
        ],
        rngVal: 0,
        expected: { type: 'play', cards: ['3S', '4C', '5D', '6H'] },
        expectedDraws: [],
      },
      {
        name: 'follow-tie-rng',
        view: makeView({
          hand: ['4S', '5C', '4H', '5S', '6D', 'KS'],
          lastPlay: { player: 'p2', cards: ['3S', '4C', '5D'], comboKind: 'run', length: 3 },
        }),
        legal: [
          { type: 'play', cards: ['4S', '5C', '6D'] },
          { type: 'play', cards: ['4H', '5S', '6D'] },
        ],
        rngVal: 1,
        expected: { type: 'play', cards: ['4H', '5S', '6D'] },
        expectedDraws: [2],
      },
      {
        name: 'follow-lowest-non-expensive',
        view: makeView({
          hand: ['4S', '7D', 'JC', 'QH', '2H'],
          handCounts: { p1: 5, p2: 7, p3: 6, p4: 8 },
          lastPlay: { player: 'p2', cards: ['6S'], comboKind: 'single', length: 1 },
        }),
        legal: [
          { type: 'play', cards: ['7D'] },
          { type: 'play', cards: ['JC'] },
          { type: 'play', cards: ['QH'] },
          { type: 'play', cards: ['2H'] },
          { type: 'pass' },
        ],
        rngVal: 0,
        expected: { type: 'play', cards: ['7D'] },
        expectedDraws: [],
      },
      {
        name: 'follow-pass-save-two',
        view: makeView({
          hand: ['3S', '4C', '5D', '8H', '2H'],
          handCounts: { p1: 5, p2: 7, p3: 6, p4: 8 },
          lastPlay: { player: 'p2', cards: ['AS'], comboKind: 'single', length: 1 },
        }),
        legal: [{ type: 'play', cards: ['2H'] }, { type: 'pass' }],
        rngVal: 0,
        expected: { type: 'pass' },
        expectedDraws: [],
      },
      {
        name: 'follow-spend-two-urgent',
        view: makeView({
          hand: ['3S', '4C', '5D', '8H', '2H'],
          handCounts: { p1: 5, p2: 3, p3: 6, p4: 8 },
          lastPlay: { player: 'p2', cards: ['AS'], comboKind: 'single', length: 1 },
        }),
        legal: [{ type: 'play', cards: ['2H'] }, { type: 'pass' }],
        rngVal: 0,
        expected: { type: 'play', cards: ['2H'] },
        expectedDraws: [],
      },
    ];
    for (const c of cases) {
      const draws: number[] = [];
      const chosen = chooseBotAction(
        c.view,
        c.legal,
        (n) => {
          draws.push(n);
          return c.rngVal % n;
        },
        'normal',
      );
      expect(chosen, c.name).toEqual(c.expected);
      expect(draws, c.name).toEqual(c.expectedDraws);
    }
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
    // 5-6-7-8-9 plus KD: only KD beats the 4 without breaking the run.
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
    const chosen = chooseBotAction(view, legalActions, () => 0, 'hard');
    expect(chosen).toEqual({ type: 'play', cards: ['KD'] });
  });

  it('hard plans its exit where normal leaves an extra turn', () => {
    // Normal sheds the pair of 3s and is left with 4 and 5; one 3 or the run leaves a single combo.
    const view = makeView({ hand: ['3S', '3C', '4D', '5H'], lastPlay: null });
    const legalActions: ThirteenAction[] = [
      { type: 'play', cards: ['3S'] },
      { type: 'play', cards: ['3S', '3C'] },
      { type: 'play', cards: ['3S', '4D', '5H'] },
      { type: 'play', cards: ['5H'] },
    ];
    expect(chooseBotAction(view, legalActions, () => 0, 'normal')).toEqual(legalActions[1]);
    expect([legalActions[0], legalActions[2]]).toContainEqual(
      chooseBotAction(view, legalActions, () => 0, 'hard'),
    );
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

  it('hard splits a pair to avoid a knock-out only while it has not played', () => {
    const legalActions: ThirteenAction[] = [{ type: 'play', cards: ['5S'] }, { type: 'pass' }];
    const choose = (played: boolean) =>
      chooseBotAction(
        makeView({
          hand: ['5S', '5C', 'KD', 'KH'],
          handCounts: { p1: 4, p2: 7, p3: 6, p4: 4 },
          lastPlay: { player: 'p2', cards: ['4S'], comboKind: 'single', length: 1 },
          hasPlayed: { p1: played, p2: true, p3: true, p4: true },
        }),
        legalActions,
        () => 0,
        'hard',
      );
    expect(choose(true)).toEqual({ type: 'pass' });
    expect(choose(false)).toEqual({ type: 'play', cards: ['5S'] });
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
