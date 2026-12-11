import { afterEach, describe, expect, it, vi } from 'vitest';
import { getServerUrl } from './socket.js';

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
