// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { ioMock } = vi.hoisted(() => ({
  ioMock: vi.fn<(...args: unknown[]) => { connected: boolean }>(() => ({ connected: false })),
}));

vi.mock('socket.io-client', () => ({
  io: ioMock,
}));

import { saveSession } from './auth.js';
import { createGameSocket, getServerUrl } from './socket.js';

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
  beforeEach(() => {
    window.localStorage.clear();
    ioMock.mockClear();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('omits auth when no session token exists', () => {
    vi.stubEnv('VITE_SERVER_URL', '');
    createGameSocket();
    expect(ioMock).toHaveBeenCalledTimes(1);
    const opts = ioMock.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(opts).not.toHaveProperty('auth');
  });

  it('passes auth token when session exists in localStorage', () => {
    vi.stubEnv('VITE_SERVER_URL', 'http://localhost:3001');
    saveSession({
      token: 'secret-tok',
      member: { id: 'm1', name: 'Alice', groupId: 'g1', groupName: 'Friends' },
    });

    createGameSocket();
    expect(ioMock).toHaveBeenCalledWith(
      'http://localhost:3001',
      expect.objectContaining({
        auth: { token: 'secret-tok' },
      }),
    );
  });
});
