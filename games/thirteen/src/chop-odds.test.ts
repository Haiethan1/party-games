import { describe, expect, it } from 'vitest';
import { createRng, rngFor } from '@party-games/game-kit';
import { createDeck, dealHands } from './cards.js';
import { DEFAULT_THIRTEEN_CONFIG } from './config.js';
import { initThirteenFromHands } from './plugin.js';
import { classifyChops, collectPile, playGame, riffleAndCut, simulate } from './chop-odds.js';

describe('chop odds', () => {
  it('classifies quads and overlapping pair runs without allowing twos', () => {
    expect(classifyChops(['3S', '3C', '3D', '3H'])).toEqual({
      quad: true,
      pair3: false,
      pair4: false,
    });
    expect(classifyChops(['3S', '3C', '4S', '4C', '5S', '5C'])).toEqual({
      quad: false,
      pair3: true,
      pair4: false,
    });
    expect(classifyChops(['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C'])).toEqual({
      quad: false,
      pair3: true,
      pair4: true,
    });
    expect(classifyChops(['KS', 'KC', 'AS', 'AC', '2S', '2C'])).toEqual({
      quad: false,
      pair3: false,
      pair4: false,
    });
  });

  it('preserves every card through the shuffle and a completed game pile', () => {
    const deck = createDeck().map((card) => card.id);
    const shuffled = riffleAndCut(deck, 3, createRng('shuffle'));
    expect(shuffled).toHaveLength(52);
    expect(new Set(shuffled)).toEqual(new Set(deck));
    const hands = dealHands(rngFor('pile', 0), DEFAULT_THIRTEEN_CONFIG.suitOrder);
    const initial = initThirteenFromHands(hands);
    const terminal = playGame(initial, createRng('bots'));
    const pile = collectPile(terminal);
    expect(pile).toEqual([
      ...terminal.history.flatMap((event) => (event.type === 'play' ? event.cards : [])),
      ...terminal.players.flatMap((player) => terminal.hands[player] ?? []),
    ]);
    expect(pile).toHaveLength(52);
    expect(new Set(pile)).toEqual(new Set(deck));
  });

  it('repeats exactly with the same seed', () => {
    expect(simulate('repeat', 5, 3)).toEqual(simulate('repeat', 5, 3));
  });
});
