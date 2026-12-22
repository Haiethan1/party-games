// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

const { ioMock } = vi.hoisted(() => ({
  ioMock: vi.fn<(...args: unknown[]) => { connected: boolean }>(() => ({ connected: false })),
}));

vi.mock('socket.io-client', () => ({
  io: ioMock,
}));

import { createGameSocket, formatServerError, getServerUrl } from './socket.js';

describe('getServerUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('returns undefined for same-origin when VITE_SERVER_URL is empty', () => {
    vi.stubEnv('VITE_SERVER_URL', '');
    expect(getServerUrl()).toBeUndefined();
  });

  it('returns trimmed URL when VITE_SERVER_URL is set', () => {
    vi.stubEnv('VITE_SERVER_URL', ' http://localhost:3101 ');
    expect(getServerUrl()).toBe('http://localhost:3101');
  });
});

describe('createGameSocket', () => {
  it('connects with auto-reconnect and sends no credentials', () => {
    ioMock.mockClear();
    createGameSocket('http://x');
    expect(ioMock).toHaveBeenCalledWith(
      'http://x',
      expect.objectContaining({ reconnection: true }),
    );
    expect(ioMock.mock.calls[0]?.[1]).not.toHaveProperty('auth');
  });
});

describe('formatServerError', () => {
  it('formats removed error code cleanly', () => {
    expect(formatServerError({ code: 'removed', message: 'You were removed from this room' })).toBe(
      'You were removed from this room.',
    );
  });

  it('tells a player whose room is gone to refresh', () => {
    expect(formatServerError({ code: 'not-in-room', message: "Room 'ABCD' not found" })).toBe(
      'You are no longer connected to this room. Refresh the page to rejoin.',
    );
  });

  it.each(['internal', 'something-new'])('hides raw text for %s', (code) => {
    expect(formatServerError({ code, message: 'TypeError: x is undefined' })).toBe(
      'Something went wrong. Please try again.',
    );
  });

  it.each(['timeout', 'invalid', 'not-enough-players'])('keeps the message for %s', (code) => {
    expect(formatServerError({ code, message: 'Readable reason' })).toBe('Readable reason');
  });
});
