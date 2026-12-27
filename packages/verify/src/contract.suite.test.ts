import { describe, expect, it, vi } from 'vitest';
import { resolveContractTimeoutMs } from './contract.suite.js';

describe('resolveContractTimeoutMs', () => {
  it('keeps the 60s default for 200 or fewer games', () => {
    vi.stubEnv('FUZZ_GAMES', '');
    try {
      expect(resolveContractTimeoutMs()).toBe(60_000);
      expect(resolveContractTimeoutMs({ games: 5 })).toBe(60_000);
      expect(resolveContractTimeoutMs({ games: 200 })).toBe(60_000);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('scales timeout proportionally when FUZZ_GAMES or opts.games exceeds 200', () => {
    vi.stubEnv('FUZZ_GAMES', '5000');
    try {
      expect(resolveContractTimeoutMs()).toBeGreaterThan(60_000);
      expect(resolveContractTimeoutMs()).toBe(1_500_000);
      expect(resolveContractTimeoutMs({ games: 1000 })).toBe(300_000);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
