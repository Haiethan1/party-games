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
});
