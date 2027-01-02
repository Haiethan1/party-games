import { describe, expect, it } from 'vitest';
import type { ThirteenView } from '@party-games/thirteen';
import { DEFAULT_THIRTEEN_CONFIG, enumerateLegalPlays, thirteen } from '@party-games/thirteen';
import {
  advance,
  clearStaging,
  removeStage,
  stageSelection,
  type StagingState,
} from './staging.js';
import { evaluateHints, evaluatePlaySelection } from './logic.js';

function makeView(overrides: Partial<ThirteenView> = {}): ThirteenView {
  return {
    players: ['p1', 'p2', 'p3', 'p4'],
    hand: ['3S', '7S', '7H', '9D', '2H'],
    handCounts: { p1: 5, p2: 5, p3: 5, p4: 5 },
    currentTurn: 'p2',
    trickLeader: 'p2',
    lastPlay: { player: 'p2', cards: ['5S', '5C'], comboKind: 'pair', length: 2 },
    passed: [],
    finishedOrder: [],
    knockedOut: [],
    hasPlayed: { p1: true, p2: true, p3: true, p4: true },
    isFirstPlayOfGame: false,
    instantWins: {},
    rankings: null,
    transfers: [],
    history: [],
    earlierPlays: [],
    pointDeltas: null,
    payments: [],
    over: false,
    ...overrides,
    pile:
      overrides.pile ??
      (overrides.lastPlay === undefined
        ? [{ player: 'p2', cards: ['5S', '5C'], comboKind: 'pair', length: 2 }]
        : overrides.lastPlay
          ? [overrides.lastPlay]
          : []),
  };
}

describe('thirteen staging', () => {
  it('identifies a four consecutive pair breaker for a passed player', () => {
    const view = makeView({
      currentTurn: 'p1',
      passed: ['p1'],
      lastPlay: { player: 'p2', cards: ['2S'], comboKind: 'single', length: 1 },
      hand: ['3S', '3C', '4S', '4C', '5S', '5C', '6S', '6C', '9D', 'JH', '2H'],
    });
    expect(evaluateHints(view, 'p1')).toEqual({
      disabledIds: ['9D', 'JH', '2H'],
      recommendPass: false,
    });
  });

  it('matches exhaustive selections in seeded first, leading, following and passed positions', () => {
    const seen = new Set<string>();
    for (let game = 0; game < 12; game++) {
      const seed = `hints-${game}`;
      let state = thirteen.init(seed, undefined, ['p1', 'p2', 'p3', 'p4']);
      for (let step = 0; step < 160 && !thirteen.isTerminal(state); step++) {
        const actor = state.currentTurn!;
        const actions = thirteen.legalActions(state, actor);
        const variants =
          state.lastPlay && !seen.has('passed')
            ? [state, { ...state, passedAtPlayCount: { ...state.passedAtPlayCount, [actor]: 0 } }]
            : [state];
        for (const position of variants) {
          const view = thirteen.viewFor(position, actor);
          const kind = view.isFirstPlayOfGame
            ? 'first'
            : !view.lastPlay
              ? 'leading'
              : view.passed.includes(actor)
                ? 'passed'
                : 'following';
          const positionActions = thirteen.legalActions(position, actor);
          if (!seen.has(kind) || (step % 17 === 0 && view.hand.length <= 9)) {
            seen.add(kind);
            const playable = new Set<string>();
            for (let mask = 1; mask < 2 ** view.hand.length; mask++) {
              const ids = view.hand.filter((_, i) => (mask & (1 << i)) !== 0);
              if (evaluatePlaySelection(view, actor, ids).canPlay)
                ids.forEach((id) => playable.add(id));
            }
            const hints = evaluateHints(view, actor);
            for (const id of view.hand)
              expect(hints.disabledIds.includes(id)).toBe(!playable.has(id));
            expect(hints.recommendPass).toBe(
              positionActions.length === 1 && positionActions[0]?.type === 'pass',
            );
          }
        }
        const index = (game * 31 + step * 17) % actions.length;
        state = thirteen.apply(state, actions[index]!, actor, { seed, step, at: step });
      }
    }
    expect([...seen].sort()).toEqual(['first', 'following', 'leading', 'passed']);
  });

  it('finds opening runs beyond the enumeration cap', () => {
    const view = makeView({
      currentTurn: 'p1',
      lastPlay: null,
      isFirstPlayOfGame: true,
      hand: ['3S', '4S', '4C', '4D', '5S', '5C', '5D', '6S', '6C', '7S', '7C', '8S', '8C'],
    });
    const hints = evaluateHints(view, 'p1');
    expect(hints.disabledIds).not.toContain('8S');
    expect(hints.disabledIds).not.toContain('8C');
  });
  it('queues successive follow and lead stages without reusing cards', () => {
    const view = makeView({ hand: ['4S', 'KS', '3S'], lastPlay: null });
    const first = stageSelection(
      ['4S'],
      view.hand,
      0,
      false,
      clearStaging(),
      'follow',
      'p1',
      view.players,
    );
    const second = stageSelection(['KS'], view.hand, 0, false, first, 'lead', 'p1', view.players);
    expect(second.stages).toEqual([
      { cardIds: ['4S'], when: 'follow' },
      { cardIds: ['KS'], when: 'lead' },
    ]);
    expect(
      stageSelection(['4S'], view.hand, 0, false, second, 'follow', 'p1', view.players),
    ).toEqual(second);
  });

  it('plays two follows in order and rejects an illegal second stage', () => {
    const view = makeView({
      hand: ['4S', 'KS', '3S'],
      lastPlay: { player: 'p2', cards: ['3D'], comboKind: 'single', length: 1 },
    });
    let queue = stageSelection(
      ['4S'],
      view.hand,
      0,
      true,
      clearStaging(),
      'follow',
      'p1',
      view.players,
    );
    queue = stageSelection(['KS'], view.hand, 0, true, queue, 'follow', 'p1', view.players);
    queue = stageSelection(['3S'], view.hand, 0, true, queue, 'follow', 'p1', view.players);
    expect(advance(queue, { ...view, currentTurn: 'p1' }, 'p1', 1)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['4S'] },
    });
    queue = { ...removeStage(queue, 0), seenVersion: 1, hadLastPlay: true };
    const after = {
      ...view,
      hand: ['KS', '3S'],
      currentTurn: 'p1',
      lastPlay: { player: 'p2', cards: ['QS'], comboKind: 'single' as const, length: 1 },
    };
    expect(advance(queue, after, 'p1', 2)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['KS'] },
    });
    expect(
      advance(queue, { ...after, lastPlay: { ...after.lastPlay, cards: ['2S'] } }, 'p1', 2).type,
    ).toBe('cancel');
  });

  it('validates lead conditions, identity, hand and game boundaries before version checks', () => {
    const view = makeView({ hand: ['2H', '3S', '7S'], lastPlay: null });
    const first = stageSelection(
      ['2H'],
      view.hand,
      4,
      true,
      clearStaging(),
      'follow',
      'p1',
      view.players,
    );
    const queue = stageSelection(['3S'], view.hand, 4, true, first, 'lead', 'p1', view.players);
    const lead = { ...removeStage(queue, 0), seenVersion: 5, hadLastPlay: true };
    expect(advance(lead, { ...view, currentTurn: 'p1' }, 'p1', 6)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['3S'] },
    });
    expect(advance(lead, { ...view, currentTurn: 'p2' }, 'p1', 6)).toEqual({
      type: 'cancel',
      reason: 'another player leads',
    });
    expect(advance(lead, makeView({ currentTurn: 'p1' }), 'p1', 6)).toEqual({
      type: 'cancel',
      reason: 'the pile is still active',
    });
    expect(advance(queue, { ...view, players: ['p2', 'p1', 'p3', 'p4'] }, 'p1', 4)).toEqual({
      type: 'cancel',
      reason: 'your seat changed',
    });
    expect(advance(queue, { ...view, hand: ['2H'] }, 'p1', 4)).toEqual({
      type: 'cancel',
      reason: 'staged cards are no longer in your hand',
    });
    expect(advance(queue, { ...view, over: true }, 'p1', 4)).toEqual({
      type: 'cancel',
      reason: 'the game is over',
    });
    const third = stageSelection(['7S'], view.hand, 4, true, queue, 'follow', 'p1', view.players);
    expect(removeStage(third, 1).stages.map((stage) => stage.cardIds)).toEqual([['2H'], ['7S']]);
  });

  it('cancels gaps, lost cards and trick resets, and submits legal cards', () => {
    const staged = stageSelection(['7S', '7H', 'XX'], ['7S', '7H'], 4, true);
    expect(advance(staged, makeView(), 'p1', 6)).toEqual({
      type: 'cancel',
      reason: 'missed a table update',
    });
    expect(advance(staged, makeView({ hand: ['7S'] }), 'p1', 5)).toEqual({
      type: 'cancel',
      reason: 'staged cards are no longer in your hand',
    });
    expect(advance(staged, makeView({ lastPlay: null }), 'p1', 5)).toEqual({
      type: 'cancel',
      reason: 'the trick reset',
    });
    expect(advance(staged, makeView({ currentTurn: 'p1' }), 'p1', 5)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['7S', '7H'] },
    });
    expect(clearStaging().cardIds).toEqual([]);
  });

  it('stages a single pass ignoring selected cards and rejects a second pass', () => {
    const view = makeView({ hand: ['4S', 'KS', '3S'], lastPlay: null });
    const first = stageSelection(
      ['4S'],
      view.hand,
      2,
      false,
      clearStaging(),
      'pass',
      'p1',
      view.players,
    );
    expect(first.stages).toEqual([{ cardIds: [], when: 'pass' }]);
    expect(first.cardIds).toEqual([]);
    expect(stageSelection(['KS'], view.hand, 3, true, first, 'pass', 'p1', view.players)).toBe(
      first,
    );
    const withFollow = stageSelection(
      ['4S'],
      view.hand,
      2,
      false,
      first,
      'follow',
      'p1',
      view.players,
    );
    expect(withFollow.stages).toEqual([
      { cardIds: [], when: 'pass' },
      { cardIds: ['4S'], when: 'follow' },
    ]);
  });

  it('refuses a pass queued after a lead while keeping [pass, lead] and [follow, pass]', () => {
    const view = makeView({ hand: ['4S', 'KS', '3S'], lastPlay: null });
    const lead = stageSelection(
      ['4S'],
      view.hand,
      2,
      false,
      clearStaging(),
      'lead',
      'p1',
      view.players,
    );
    expect(stageSelection([], view.hand, 3, true, lead, 'pass', 'p1', view.players)).toBe(lead);

    const passThenLead = stageSelection(
      ['KS'],
      view.hand,
      2,
      false,
      stageSelection([], view.hand, 2, false, clearStaging(), 'pass', 'p1', view.players),
      'lead',
      'p1',
      view.players,
    );
    expect(passThenLead.stages).toEqual([
      { cardIds: [], when: 'pass' },
      { cardIds: ['KS'], when: 'lead' },
    ]);

    const followThenPass = stageSelection(
      [],
      view.hand,
      2,
      false,
      stageSelection(['4S'], view.hand, 2, false, clearStaging(), 'follow', 'p1', view.players),
      'pass',
      'p1',
      view.players,
    );
    expect(followThenPass.stages).toEqual([
      { cardIds: ['4S'], when: 'follow' },
      { cardIds: [], when: 'pass' },
    ]);

    // Removing the middle stage from [follow, lead, follow] never produces [lead, pass],
    // and removing the lead from [follow, lead] leaves only [follow].
    const followLead = stageSelection(
      ['KS'],
      view.hand,
      2,
      false,
      stageSelection(['4S'], view.hand, 2, false, clearStaging(), 'follow', 'p1', view.players),
      'lead',
      'p1',
      view.players,
    );
    expect(removeStage(followLead, 1).stages.map((stage) => stage.when)).toEqual(['follow']);
  });

  it('handles pass advance rules across active, reset, lead, reconnect and invalid states', () => {
    const active = makeView({ currentTurn: 'p2' });
    const passOnActive = stageSelection(
      [],
      active.hand,
      4,
      true,
      clearStaging(),
      'pass',
      'p1',
      active.players,
    );
    expect(advance(passOnActive, active, 'p1', 4)).toEqual({ type: 'keep', state: passOnActive });
    expect(
      advance(
        passOnActive,
        makeView({
          currentTurn: 'p1',
          lastPlay: { player: 'p3', cards: ['QS', 'QC'], comboKind: 'pair', length: 2 },
        }),
        'p1',
        5,
      ),
    ).toEqual({ type: 'submit', action: { type: 'pass' } });
    expect(advance(passOnActive, makeView({ currentTurn: 'p1', lastPlay: null }), 'p1', 5)).toEqual(
      {
        type: 'cancel',
        reason: 'the trick reset',
      },
    );
    expect(advance(passOnActive, active, 'p1', 6)).toEqual({
      type: 'cancel',
      reason: 'missed a table update',
    });
    expect(
      advance(passOnActive, { ...active, players: ['p2', 'p1', 'p3', 'p4'] }, 'p1', 4),
    ).toEqual({
      type: 'cancel',
      reason: 'your seat changed',
    });
    expect(advance(passOnActive, { ...active, knockedOut: ['p1'] }, 'p1', 4)).toEqual({
      type: 'cancel',
      reason: 'you were knocked out',
    });
    expect(advance(passOnActive, { ...active, over: true }, 'p1', 4)).toEqual({
      type: 'cancel',
      reason: 'the game is over',
    });

    const empty = makeView({ currentTurn: 'p2', lastPlay: null });
    const passOnEmpty = stageSelection(
      [],
      empty.hand,
      1,
      false,
      clearStaging(),
      'pass',
      'p1',
      empty.players,
    );
    expect(advance(passOnEmpty, makeView({ currentTurn: 'p1' }), 'p1', 2)).toEqual({
      type: 'submit',
      action: { type: 'pass' },
    });
    expect(advance(passOnEmpty, makeView({ currentTurn: 'p1', lastPlay: null }), 'p1', 2)).toEqual({
      type: 'cancel',
      reason: 'Trick leader cannot pass',
    });
  });

  it('handles [follow, pass] and [pass, follow] queues when pass clears the pile', () => {
    const view = makeView({
      hand: ['7S', '7H', '9D'],
      lastPlay: { player: 'p2', cards: ['5S', '5C'], comboKind: 'pair', length: 2 },
    });
    let followThenPass = stageSelection(
      ['7S', '7H'],
      view.hand,
      0,
      true,
      clearStaging(),
      'follow',
      'p1',
      view.players,
    );
    followThenPass = stageSelection(
      [],
      view.hand,
      0,
      true,
      followThenPass,
      'pass',
      'p1',
      view.players,
    );
    expect(advance(followThenPass, { ...view, currentTurn: 'p1' }, 'p1', 1)).toEqual({
      type: 'submit',
      action: { type: 'play', cards: ['7S', '7H'] },
    });
    followThenPass = { ...removeStage(followThenPass, 0), seenVersion: 1, hadLastPlay: true };
    expect(
      advance(
        followThenPass,
        {
          ...view,
          hand: ['9D'],
          currentTurn: 'p1',
          lastPlay: { player: 'p3', cards: ['JS', 'JC'], comboKind: 'pair', length: 2 },
        },
        'p1',
        2,
      ),
    ).toEqual({ type: 'submit', action: { type: 'pass' } });

    let passThenFollow = stageSelection(
      [],
      view.hand,
      0,
      true,
      clearStaging(),
      'pass',
      'p1',
      view.players,
    );
    passThenFollow = stageSelection(
      ['9D'],
      view.hand,
      0,
      true,
      passThenFollow,
      'follow',
      'p1',
      view.players,
    );
    expect(advance(passThenFollow, { ...view, currentTurn: 'p1' }, 'p1', 1)).toEqual({
      type: 'submit',
      action: { type: 'pass' },
    });
    passThenFollow = { ...removeStage(passThenFollow, 0), seenVersion: 1, hadLastPlay: true };
    expect(
      advance(passThenFollow, { ...view, currentTurn: 'p1', lastPlay: null }, 'p1', 2),
    ).toEqual({
      type: 'cancel',
      reason: 'the trick reset',
    });
  });

  it('validates queued follow and lead submissions in seeded games', () => {
    let random = 67891;
    const pick = (n: number) => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random % n;
    };
    const players = ['p1', 'p2', 'p3', 'p4'];
    let secondSubmits = 0;
    let leadSubmits = 0;
    let passSubmits = 0;
    for (let game = 0; game < 400; game++) {
      const seed = `queue-${game}`;
      let state = thirteen.init(seed, undefined, players);
      let queue = clearStaging();
      let owner = '';
      let submitted = 0;
      for (let version = 0; version < 300 && !thirteen.isTerminal(state); version++) {
        const ctx = { seed, step: version, at: version };
        let action = undefined;
        if (queue.stages.length) {
          const head = queue.stages[0]!;
          const result = advance(queue, thirteen.viewFor(state, owner), owner, version);
          if (result.type === 'keep') queue = result.state;
          else if (result.type === 'cancel') queue = clearStaging();
          else {
            expect(thirteen.validate(state, result.action, owner, ctx)).toEqual({ ok: true });
            if (submitted > 0) secondSubmits++;
            if (head.when === 'lead') leadSubmits++;
            if (head.when === 'pass') passSubmits++;
            submitted++;
            action = result.action;
            queue = removeStage(queue, 0);
            if (queue.stages.length) queue = { ...queue, seenVersion: version, hadLastPlay: true };
          }
        }
        if (!queue.stages.length && !action) {
          const candidates = players.filter(
            (p) =>
              p !== state.currentTurn &&
              !state.finishedOrder.includes(p) &&
              !state.knockedOut.includes(p),
          );
          if (candidates.length) {
            owner = candidates[pick(candidates.length)]!;
            const view = thirteen.viewFor(state, owner);
            if (view.hand.length >= 2) {
              const first = view.hand[pick(view.hand.length)]!;
              const others = view.hand.filter((card) => card !== first);
              const firstWhen = (['follow', 'lead', 'pass'] as const)[pick(3)]!;
              queue = stageSelection(
                firstWhen === 'pass' ? [] : [first],
                view.hand,
                version,
                !!view.lastPlay,
                clearStaging(),
                firstWhen,
                owner,
                players,
              );
              const secondWhen = (['follow', 'lead', 'pass'] as const)[pick(3)]!;
              queue = stageSelection(
                secondWhen === 'pass' ? [] : [others[pick(others.length)]!],
                view.hand,
                version,
                !!view.lastPlay,
                queue,
                secondWhen,
                owner,
                players,
              );
              submitted = 0;
            }
          }
        }
        const actor = state.currentTurn!;
        const actions = thirteen.legalActions(state, actor);
        state = thirteen.apply(state, action ?? actions[pick(actions.length)]!, actor, ctx);
      }
    }
    expect(secondSubmits).toBeGreaterThan(0);
    expect(leadSubmits).toBeGreaterThan(0);
    expect(passSubmits).toBeGreaterThan(0);
  });

  it('only auto-submits plays accepted by the server in seeded games', () => {
    let random = 12345;
    const pick = (n: number) => {
      random = (Math.imul(random, 1664525) + 1013904223) >>> 0;
      return random % n;
    };
    let submits = 0,
      passSubmits = 0,
      illegal = 0,
      resets = 0;
    const players = ['p1', 'p2', 'p3', 'p4'];
    for (let game = 0; game < 100; game++) {
      const seed = `staging-${game}`;
      let state = thirteen.init(seed, undefined, players);
      let staged: StagingState = clearStaging();
      let owner = '';
      for (let version = 0; version < 600 && !thirteen.isTerminal(state); version++) {
        const ctx = { seed, step: version, at: version };
        if (staged.stages.length) {
          const head = staged.stages[0]!;
          const result = advance(staged, thirteen.viewFor(state, owner), owner, version);
          if (result.type === 'keep') staged = result.state;
          else {
            if (result.type === 'submit') {
              expect(thirteen.validate(state, result.action, owner, ctx)).toEqual({ ok: true });
              submits++;
              if (head.when === 'pass') passSubmits++;
            } else if (result.reason === 'the trick reset') resets++;
            else if (
              state.currentTurn === owner &&
              ![
                'missed a table update',
                'staged cards are no longer in your hand',
                'you finished',
                'you were knocked out',
                'the game is over',
              ].includes(result.reason)
            ) {
              expect(
                thirteen.validate(
                  state,
                  head.when === 'pass'
                    ? { type: 'pass' }
                    : { type: 'play', cards: [...staged.cardIds] },
                  owner,
                  ctx,
                ).ok,
              ).toBe(false);
              illegal++;
            }
            staged = clearStaging();
          }
        }
        if (!staged.stages.length) {
          const candidates = players.filter(
            (p) =>
              p !== state.currentTurn &&
              !state.finishedOrder.includes(p) &&
              !state.knockedOut.includes(p),
          );
          if (candidates.length) {
            owner = candidates[pick(candidates.length)]!;
            const view = thirteen.viewFor(state, owner);
            if (pick(4) === 0) {
              staged = stageSelection(
                [],
                view.hand,
                version,
                view.lastPlay !== null,
                clearStaging(),
                'pass',
                owner,
                players,
              );
            } else {
              const combos = enumerateLegalPlays(view.hand, null, DEFAULT_THIRTEEN_CONFIG);
              const cards =
                pick(3) === 0
                  ? view.hand.slice(0, 2)
                  : (combos[pick(combos.length)]?.cards.map((c) => c.id) ?? []);
              staged = stageSelection(cards, view.hand, version, view.lastPlay !== null);
            }
          }
        }
        const actor = state.currentTurn!;
        const actions = thirteen.legalActions(state, actor);
        state = thirteen.apply(state, actions[pick(actions.length)]!, actor, ctx);
      }
    }
    expect(submits).toBeGreaterThan(0);
    expect(passSubmits).toBeGreaterThan(0);
    expect(illegal).toBeGreaterThan(0);
    expect(resets).toBeGreaterThan(0);
  });
});
