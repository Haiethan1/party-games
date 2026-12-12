// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  AuthApiError,
  SESSION_STORAGE_KEY,
  clearSession,
  createInvite,
  fetchAuthConfig,
  fetchLeaderboard,
  fetchMe,
  formatAuthError,
  loadSession,
  redeemInvite,
  saveSession,
  type AuthSession,
} from './auth.js';

const SAMPLE_SESSION: AuthSession = {
  token: 'tok-abc',
  member: {
    id: 'm1',
    name: 'Alice',
    groupId: 'g1',
    groupName: 'Friday Crew',
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('auth session storage', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('saves, loads, and clears session under pg.session', () => {
    expect(loadSession()).toBeNull();

    saveSession(SAMPLE_SESSION);
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBe(JSON.stringify(SAMPLE_SESSION));
    expect(loadSession()).toEqual(SAMPLE_SESSION);

    clearSession();
    expect(loadSession()).toBeNull();
    expect(window.localStorage.getItem(SESSION_STORAGE_KEY)).toBeNull();
  });

  it('returns null for malformed stored JSON', () => {
    window.localStorage.setItem(SESSION_STORAGE_KEY, '{bad json');
    expect(loadSession()).toBeNull();

    window.localStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify({ token: '' }));
    expect(loadSession()).toBeNull();
  });
});

describe('auth API client', () => {
  const fetchMock = vi.fn<typeof fetch>();

  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    vi.stubEnv('VITE_SERVER_URL', '');
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    fetchMock.mockReset();
  });

  it('fetchAuthConfig returns server config and prefixes VITE_SERVER_URL when set', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ required: true }));
    expect(await fetchAuthConfig()).toEqual({ required: true });
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/config');

    vi.stubEnv('VITE_SERVER_URL', 'http://localhost:3101/');
    fetchMock.mockResolvedValueOnce(jsonResponse({ required: false }));
    expect(await fetchAuthConfig()).toEqual({ required: false });
    expect(fetchMock).toHaveBeenLastCalledWith('http://localhost:3101/api/auth/config');
  });

  it('fetchAuthConfig falls back to required: false on 404', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Not Found', { status: 404 }));
    expect(await fetchAuthConfig()).toEqual({ required: false });
  });

  it('redeemInvite posts invite and name and returns session on 200', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse(SAMPLE_SESSION));
    const res = await redeemInvite('inv-1', 'Alice');
    expect(res).toEqual(SAMPLE_SESSION);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/redeem', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: 'inv-1', name: 'Alice' }),
    });
  });

  it('redeemInvite throws AuthApiError with server error code on 4xx', async () => {
    fetchMock.mockResolvedValueOnce(
      jsonResponse({ error: { code: 'name-taken', message: 'Name already in use' } }, 409),
    );

    await expect(redeemInvite('inv-1', 'Alice')).rejects.toMatchObject({
      name: 'AuthApiError',
      code: 'name-taken',
      status: 409,
      message: 'Name already in use',
    });
  });

  it('fetchMe returns member on 200 and null on 401', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ member: SAMPLE_SESSION.member }));
    expect(await fetchMe('tok-abc')).toEqual(SAMPLE_SESSION.member);
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', {
      headers: { Authorization: 'Bearer tok-abc' },
    });

    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: 'unauthorized' } }, 401));
    expect(await fetchMe('bad-tok')).toBeNull();
  });

  it('fetchMe throws AuthApiError on non-401 failure', async () => {
    fetchMock.mockResolvedValueOnce(new Response('Server error', { status: 500 }));
    await expect(fetchMe('tok-abc')).rejects.toBeInstanceOf(AuthApiError);
  });

  it('createInvite posts with Bearer header and returns invite token', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ invite: 'inv-xyz' }));
    expect(await createInvite('tok-abc')).toBe('inv-xyz');
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/invites', {
      method: 'POST',
      headers: { Authorization: 'Bearer tok-abc' },
    });
  });

  it('fetchLeaderboard requests /api/leaderboard with Bearer header', async () => {
    const rows = [
      { name: 'Alice', points: 12 },
      { name: 'Bob', points: -12 },
    ];
    fetchMock.mockResolvedValueOnce(jsonResponse(rows));
    expect(await fetchLeaderboard('tok-abc')).toEqual(rows);
    expect(fetchMock).toHaveBeenCalledWith('/api/leaderboard', {
      headers: { Authorization: 'Bearer tok-abc' },
    });
  });

  it('formatAuthError returns friendly messages for known error codes', () => {
    expect(formatAuthError('invalid-invite')).toMatch(/invalid or has expired/i);
    expect(formatAuthError('name-taken')).toMatch(/already taken/i);
    expect(formatAuthError('invalid-name')).toMatch(/1-24/);
    expect(formatAuthError('rate-limited')).toMatch(/too many attempts/i);
    expect(formatAuthError('other', 'Fallback')).toBe('Fallback');
  });
});
