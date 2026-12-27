import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadRegressions, saveRegressions } from './regressions.js';

describe('fuzz regressions', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pg-regressions-'));
  const file = join(dir, 'nested', 'game.json');
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('keeps each failing game number once, across runs', () => {
    expect(loadRegressions(file)).toEqual([]);
    saveRegressions(file, [
      { code: 'a', message: 'm', seed: 'fuzz-812' },
      { code: 'b', message: 'm', seed: 'fuzz-812' },
      { code: 'c', message: 'm' },
    ]);
    saveRegressions(file, [{ code: 'a', message: 'm', seed: 'fuzz-5' }]);
    expect(loadRegressions(file)).toEqual([5, 812]);
  });

  it('writes nothing when nothing failed on a fuzz seed', () => {
    const clean = join(dir, 'clean.json');
    saveRegressions(clean, [{ code: 'c', message: 'm' }]);
    expect(() => readFileSync(clean)).toThrow();
  });
});
