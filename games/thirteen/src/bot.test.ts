import { createRng, rngFor, type Ctx, type PlayerId } from '@party-games/game-kit';
import { describe, expect, it } from 'vitest';
import { chooseBotAction, type ThirteenBotView } from './bot.js';
import { thirteen, type ThirteenAction } from './plugin.js';

function makeView(overrides: Partial<ThirteenBotView> = {}): ThirteenBotView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '4C', '5D', '6H', 'KD', '2S'],
    handCounts: { p1: 6, p2: 8, p3: 7, p4: 9 },
    currentTurn: 'p1',
    lastPlay: null,
    finishedOrder: [],
    knockedOut: [],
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
});
