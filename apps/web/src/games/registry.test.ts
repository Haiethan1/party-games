import { describe, expect, it } from 'vitest';
import { games, getGame, getGameForView } from './registry.js';

describe('game registry', () => {
  it('looks up games in hub order and selects views by shape', () => {
    expect(games.map((game) => game.id)).toEqual(['challenge24', 'thirteen']);
    expect(getGame('missing')).toBeUndefined();
    expect(getGame('challenge24')?.label).toBe('Challenge 24');
    expect(getGameForView({ transfers: [] } as never).id).toBe('thirteen');
    expect(getGameForView({ wins: {} } as never).id).toBe('challenge24');
  });

  it('builds create options and validates timer input', () => {
    const options = getGame('thirteen')!.hub.initialOptions;
    expect(options).toEqual({ hardMode: false, turnSeconds: '30' });
    expect(getGame('challenge24')?.hub.initialOptions).toEqual({});
    expect(getGame('challenge24')?.hub.createPayload(options)).toEqual({
      payload: { turnSeconds: 120 },
    });
    expect(getGame('thirteen')?.hub.createPayload(options)).toEqual({ payload: {} });
    expect(getGame('thirteen')?.hub.createPayload({ hardMode: true, turnSeconds: '45' })).toEqual({
      payload: { turnSeconds: 45 },
    });
    expect(getGame('thirteen')?.hub.createPayload({ hardMode: true, turnSeconds: 'x' })).toEqual({
      error: 'Seconds per turn must be a whole number from 5 to 300.',
    });
  });
  it('initializes and saves each game’s lobby settings', () => {
    const c24 = getGame('challenge24')!.lobby;
    expect(c24.initial(undefined, undefined)).toEqual({
      roundsInput: '10',
      maxNumberInput: '9',
      turnSecondsInput: '',
    });
    const c24Values = c24.initial({ rounds: 5, maxNumber: 12 }, 45);
    expect(c24.savePayload(c24Values)).toEqual({
      config: { rounds: 5, maxNumber: 12 },
      turnSeconds: 45,
    });
    expect(c24.summary({ rounds: 5, maxNumber: 12 }, 45)).toBe(
      'Rounds: 5 · Max number: 12 · Turn timer: 45s',
    );
    const thirteen = getGame('thirteen')!.lobby;
    expect(thirteen.initial(undefined, undefined)).toEqual({
      turnTimerEnabled: false,
      turnSecondsInput: '30',
    });
    expect(thirteen.savePayload(thirteen.initial(undefined, undefined))).toEqual({});
    expect(thirteen.savePayload(thirteen.initial(undefined, 45))).toEqual({ turnSeconds: 45 });
    expect(thirteen.summary(undefined, undefined)).toBe('Turn timer: Off');
  });

  it('validates lobby inputs and detects unsaved settings', () => {
    const c24 = getGame('challenge24')!.lobby;
    const defaults = c24.initial(undefined, undefined);
    expect(c24.inputError(defaults)).toBeNull();
    expect(
      c24.unsaved({ ...defaults, roundsInput: ' ', maxNumberInput: '' }, undefined, undefined),
    ).toBe(false);
    expect(c24.unsaved({ ...defaults, roundsInput: '11' }, undefined, undefined)).toBe(true);
    for (const value of ['1.5', '-1', '1e2', '9007199254740992']) {
      expect(c24.inputError({ ...defaults, roundsInput: value })).toBe(
        'Enter whole numbers for the settings.',
      );
      expect(c24.unsaved({ ...defaults, roundsInput: value }, undefined, undefined)).toBe(true);
    }
    expect(
      c24.savePayload({
        ...defaults,
        roundsInput: ' 12 ',
        maxNumberInput: '',
        turnSecondsInput: ' 45 ',
      }),
    ).toEqual({ config: { rounds: 12 }, turnSeconds: 45 });
    const thirteen = getGame('thirteen')!.lobby;
    const off = thirteen.initial(undefined, undefined);
    expect(thirteen.inputError({ ...off, turnSecondsInput: 'bad' })).toBeNull();
    expect(thirteen.unsaved(off, undefined, undefined)).toBe(false);
    expect(thirteen.unsaved({ ...off, turnTimerEnabled: true }, undefined, undefined)).toBe(true);
    expect(thirteen.unsaved(thirteen.initial(undefined, 45), undefined, 45)).toBe(false);
    expect(
      thirteen.unsaved(
        { ...thirteen.initial(undefined, 45), turnTimerEnabled: false },
        undefined,
        45,
      ),
    ).toBe(true);
    for (const value of ['', '1.5', '9007199254740992']) {
      expect(thirteen.inputError({ ...off, turnTimerEnabled: true, turnSecondsInput: value })).toBe(
        'Enter whole numbers for the settings.',
      );
    }
  });

  it('reports room update effects', () => {
    const names = new Map([['p1', 'Alex']]);
    const c24 = getGame('challenge24')!.room;
    const previous = {
      wins: { p1: 0 },
      over: false,
      round: 0,
      rounds: 2,
      hand: [1, 2, 3, 4],
    } as never;
    const next = { wins: { p1: 1 }, over: false, round: 0, rounds: 2, hand: [1, 2, 3, 4] } as never;
    expect(c24.update(null, next, names, null)).toEqual({
      cues: ['deal'],
      announcement: 'Round 1 of 2. Numbers: 1, 2, 3, 4.',
    });
    expect(c24.update(previous, next, names, null)).toEqual({
      cues: ['win'],
      announcement: 'Alex won the hand.',
      winner: { playerId: 'p1', toast: { title: 'Alex got it!', variant: 'success' } },
    });
    expect(c24.update(previous, { wins: { p1: 1 }, over: true } as never, names, null)).toEqual({
      cues: ['win'],
      announcement: 'Alex won the hand.',
      winner: { playerId: 'p1' },
    });
    expect(
      getGame('thirteen')!.room.update(
        null,
        { handCounts: {}, lastPlay: null, over: false } as never,
        names,
        null,
      ),
    ).toEqual({ toasts: [], cues: [], announcement: undefined });
  });

  it('proves actions from authoritative views with confirmAction', () => {
    const c24 = getGame('challenge24')!.room;
    expect(
      c24.confirmAction(
        { wins: { p1: 0, p2: 0 } } as never,
        { wins: { p1: 1, p2: 0 } } as never,
        { type: 'answer', expression: '6*4' },
        'p1',
      ),
    ).toBe(true);
    expect(
      c24.confirmAction(
        { wins: { p1: 0, p2: 0 } } as never,
        { wins: { p1: 0, p2: 1 } } as never,
        { type: 'answer', expression: '6*4' },
        'p1',
      ),
    ).toBe(false);

    const thirteen = getGame('thirteen')!.room;
    expect(
      thirteen.confirmAction(
        { hand: ['3S', '4S'] } as never,
        { hand: ['4S'] } as never,
        { type: 'play', cards: ['3S'] },
        'p1',
      ),
    ).toBe(true);
    expect(
      thirteen.confirmAction(
        { hand: ['3S', '4S'] } as never,
        { hand: ['3S', '4S'] } as never,
        { type: 'play', cards: ['3S'] },
        'p1',
      ),
    ).toBe(false);
    expect(
      thirteen.confirmAction(
        { hand: ['3S', '4S'], passed: [] } as never,
        { hand: ['3S', '4S'], passed: ['p1'] } as never,
        { type: 'pass' },
        'p1',
      ),
    ).toBe(false);
    // New deal: next.hand contains a card not in prev.hand
    expect(
      thirteen.confirmAction(
        { hand: ['3S', '4S'] } as never,
        { hand: ['4S', '9H'] } as never,
        { type: 'play', cards: ['3S'] },
        'p1',
      ),
    ).toBe(false);
    expect(
      thirteen.tableMovedOn?.({ hand: ['3S', '4S'] } as never, { hand: ['4S', '9H'] } as never),
    ).toBe(true);
    expect(
      thirteen.tableMovedOn?.({ hand: ['3S', '4S'] } as never, { hand: ['4S'] } as never),
    ).toBe(false);
  });
});
