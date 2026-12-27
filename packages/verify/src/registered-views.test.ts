import { describe, expect, it } from 'vitest';
import { challenge24, type Challenge24State } from '@party-games/challenge24';
import { SPECTATOR_ID } from '@party-games/game-kit';
import { thirteen, type ThirteenState, type ThirteenView } from '@party-games/thirteen';
import { createRegistry } from '../../../apps/server/src/registry.js';
import { checkPlugin, viewLeaves } from './contract.js';

// Challenge 24 deals a public hand on demand; it stores no private hands or deck.
// Thirteen deals all 52 cards at once; unplayed cards remain private even at game end.
function assertThirteenView(state: ThirteenState, viewer: string, view: unknown): void {
  expect(state).not.toHaveProperty('deck');
  const leaves = viewLeaves(view);
  for (const player of state.players) {
    if (player === viewer) continue;
    for (const card of state.hands[player] ?? []) {
      expect(leaves.has(card), `${viewer} sees ${player}'s hidden card ${card}`).toBe(false);
    }
  }
}

function checkThirteen(viewFor: typeof thirteen.viewFor = thirteen.viewFor): void {
  const failures = checkPlugin(
    {
      ...thirteen,
      viewFor(state, player) {
        const view = viewFor(state, player);
        assertThirteenView(state, player, view);
        assertThirteenView(state, SPECTATOR_ID, viewFor(state, SPECTATOR_ID));
        return view;
      },
    },
    { games: 4, partialLegalActions: true },
  );
  expect(failures).toEqual([]);
}

const coverage: Record<string, () => void> = {
  challenge24: () => {
    const failures = checkPlugin(
      {
        ...challenge24,
        viewFor(state: Challenge24State, player) {
          expect(state).not.toHaveProperty('deck');
          expect(state).not.toHaveProperty('hands');
          const view = challenge24.viewFor(state, player);
          expect(view.hand).toEqual(state.hand);
          expect(challenge24.viewFor(state, SPECTATOR_ID).hand).toEqual(state.hand);
          return view;
        },
      },
      { games: 4, partialLegalActions: true },
    );
    expect(failures).toEqual([]);
  },
  thirteen: () => checkThirteen(),
};

describe('registered game views', () => {
  it('requires explicit hidden-card coverage for every registered game', () => {
    const registry = createRegistry();
    expect(Object.keys(coverage).sort()).toEqual(Object.keys(registry).sort());
    expect(registry['challenge24']).toBe(challenge24);
    expect(registry['thirteen']).toBe(thirteen);
  });

  for (const [id, check] of Object.entries(coverage)) {
    it(`checks every view throughout seeded ${id} games`, check);
  }

  it('detects a hidden hand even if secretsOf omits it', () => {
    const state = thirteen.init('canary', {}, ['p1', 'p2', 'p3', 'p4']);
    const view: ThirteenView = { ...thirteen.viewFor(state, 'p1'), hand: state.hands['p2']! };
    expect(() => assertThirteenView(state, 'p1', view)).toThrow('hidden card');
  });

  it('detects a leak introduced after a move', () => {
    expect(() =>
      checkThirteen((state, player) => {
        const view = thirteen.viewFor(state, player);
        if (state.isFirstPlayOfGame) return view;
        const other = state.players.find((p) => p !== player && (state.hands[p]?.length ?? 0) > 0);
        return other ? { ...view, hand: [...view.hand, ...state.hands[other]!] } : view;
      }),
    ).toThrow('hidden card');
  });

  it('detects a hand leaked only to spectators', () => {
    expect(() =>
      checkThirteen((state, player) => {
        const view = thirteen.viewFor(state, player);
        if (player !== SPECTATOR_ID) return view;
        return { ...view, hand: state.hands[state.players[0]!]! };
      }),
    ).toThrow('spectator sees');
  });
});
