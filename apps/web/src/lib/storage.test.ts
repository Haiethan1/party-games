// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { clearSeat, getClientId, loadSeat, loadSeats, saveSeat } from './storage.js';

describe('seat storage', () => {
  it('retains known avatars and drops unknown avatars without losing seats', () => {
    window.localStorage.setItem(
      'party-games:seat',
      JSON.stringify([
        { seatToken: 'one', code: 'ABCD', name: 'Alice', avatar: '🐱' },
        { seatToken: 'two', code: 'EFGH', name: 'Bob', avatar: 'unknown' },
      ]),
    );
    expect(loadSeat('ABCD')?.avatar).toBe('🐱');
    expect(loadSeat('EFGH')).toEqual({ seatToken: 'two', code: 'EFGH', name: 'Bob' });
  });
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('stores one seat per room code newest-first without overwriting other rooms', () => {
    const abcd = { seatToken: 'tok-a', code: 'ABCD', name: 'Alice' };
    const wxyz = { seatToken: 'tok-w', code: 'WXYZ', name: 'Bob' };

    saveSeat(abcd);
    saveSeat(wxyz);

    expect(loadSeat('ABCD')).toEqual(abcd);
    expect(loadSeat('WXYZ')).toEqual(wxyz);
    expect(loadSeats()).toEqual([wxyz, abcd]);
  });

  it('compares room codes case-insensitively and moves updated room to newest', () => {
    const abcd1 = { seatToken: 'tok-a1', code: 'ABCD', name: 'Alice' };
    const wxyz = { seatToken: 'tok-w', code: 'WXYZ', name: 'Bob' };
    const abcd2 = { seatToken: 'tok-a2', code: 'abcd', name: 'Alicia' };

    saveSeat(abcd1);
    saveSeat(wxyz);
    saveSeat(abcd2);

    expect(loadSeat('ABCD')).toEqual(abcd2);
    expect(loadSeat('abcd')).toEqual(abcd2);
    expect(loadSeats()).toEqual([abcd2, wxyz]);
  });

  it('clears only the requested room code', () => {
    const abcd = { seatToken: 'tok-a', code: 'ABCD', name: 'Alice' };
    const wxyz = { seatToken: 'tok-w', code: 'WXYZ', name: 'Bob' };

    saveSeat(abcd);
    saveSeat(wxyz);
    clearSeat('abcd');

    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeat('WXYZ')).toEqual(wxyz);
    expect(loadSeats()).toEqual([wxyz]);
  });

  it('caps stored seats at the 5 newest rooms', () => {
    for (let i = 1; i <= 6; i += 1) {
      saveSeat({ seatToken: `tok-${i}`, code: `RM0${i}`, name: `Player ${i}` });
    }

    expect(loadSeat('RM01')).toBeNull();
    expect(loadSeats().map((s) => s.code)).toEqual(['RM06', 'RM05', 'RM04', 'RM03', 'RM02']);
  });

  it('honours a legacy single-object value under party-games:seat', () => {
    const legacy = { seatToken: 'tok-old', code: 'ABCD', name: 'Alice' };
    window.localStorage.setItem('party-games:seat', JSON.stringify(legacy));

    expect(loadSeat('ABCD')).toEqual(legacy);
    expect(loadSeats()).toEqual([legacy]);

    const wxyz = { seatToken: 'tok-w', code: 'WXYZ', name: 'Bob' };
    saveSeat(wxyz);
    expect(loadSeat('ABCD')).toEqual(legacy);
    expect(loadSeat('WXYZ')).toEqual(wxyz);

    clearSeat('ABCD');
    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeat('WXYZ')).toEqual(wxyz);

    window.localStorage.setItem('party-games:seat', JSON.stringify(legacy));
    clearSeat('ABCD');
    expect(loadSeat('ABCD')).toBeNull();
    expect(window.localStorage.getItem('party-games:seat')).toBeNull();
  });

  it('ignores corrupt data and swallows storage errors', () => {
    window.localStorage.setItem('party-games:seat', '{not-json');
    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeats()).toEqual([]);

    window.localStorage.setItem('party-games:seat', JSON.stringify({ code: 'ABCD' }));
    expect(loadSeat('ABCD')).toBeNull();

    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    const removeSpy = vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('blocked');
    });

    expect(loadSeat('ABCD')).toBeNull();
    expect(loadSeats()).toEqual([]);
    expect(() => saveSeat({ seatToken: 't', code: 'ABCD', name: 'Alice' })).not.toThrow();
    expect(() => clearSeat('ABCD')).not.toThrow();

    getSpy.mockRestore();
    setSpy.mockRestore();
    removeSpy.mockRestore();
  });
});

describe('clientId storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('generates and persists a per-browser clientId via crypto.getRandomValues', () => {
    const getRandomValuesSpy = vi.spyOn(crypto, 'getRandomValues');
    const first = getClientId();
    const second = getClientId();

    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(second).toBe(first);
    expect(getRandomValuesSpy).toHaveBeenCalledTimes(1);
    getRandomValuesSpy.mockRestore();
  });

  it('falls back gracefully when localStorage throws', () => {
    const getSpy = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    const setSpy = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });

    expect(() => getClientId()).not.toThrow();
    expect(getClientId()).toMatch(/^[0-9a-f]{32}$/);

    getSpy.mockRestore();
    setSpy.mockRestore();
  });
});

describe('watch storage', () => {
  it('tracks each normalized room independently in this tab', async () => {
    const { isWatching, setWatching } = await import('./storage.js');
    window.sessionStorage.clear();
    setWatching(' abcd ', true);
    setWatching('WXYZ', true);
    expect(isWatching('ABCD')).toBe(true);
    setWatching('abcd', false);
    expect(isWatching('ABCD')).toBe(false);
    expect(isWatching('wxyz')).toBe(true);
  });
});
