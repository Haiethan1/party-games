import { existsSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { createRegistry } from './registry.js';

const GAMES_DIR = resolve(import.meta.dirname, '../../../games');

describe('createRegistry', () => {
  it('registers every game package under games/ with key = plugin.id = directory name', () => {
    const gameDirs = readdirSync(GAMES_DIR, { withFileTypes: true })
      .filter(
        (entry) => entry.isDirectory() && existsSync(join(GAMES_DIR, entry.name, 'package.json')),
      )
      .map((entry) => entry.name)
      .sort();

    expect(gameDirs.length).toBeGreaterThan(0);

    const registry = createRegistry();
    expect(Object.keys(registry).sort()).toEqual(gameDirs);

    for (const dir of gameDirs) {
      expect(registry[dir]?.id).toBe(dir);
    }
  });
});
