import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../../..');

/** Every workspace package the server depends on (transitively) must be COPY'd in the server-build stage. */
function workspaceDeps(dir: string, seen = new Set<string>()): Set<string> {
  const pkg = JSON.parse(readFileSync(join(root, dir, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>;
  };
  for (const name of Object.keys(pkg.dependencies ?? {})) {
    if (!name.startsWith('@party-games/') || seen.has(name)) continue;
    const short = name.slice('@party-games/'.length);
    const found = ['packages', 'games', 'apps']
      .map((d) => join(d, short))
      .find((d) => existsSync(join(root, d, 'package.json')));
    if (!found) continue;
    seen.add(name);
    seen.add(found);
    workspaceDeps(found, seen);
  }
  return seen;
}

describe('Dockerfile server-build stage', () => {
  it('copies every workspace package the server depends on', () => {
    const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');
    const stage = dockerfile.split(/^FROM /m).find((s) => s.includes(' AS server-build')) ?? '';
    const copied = [...stage.matchAll(/^COPY (\S+) /gm)].map((m) => m[1]?.replace(/\/$/, ''));
    const dirs = [...workspaceDeps('apps/server')].filter((s) => /^(packages|games)[\\/]/.test(s));
    expect(dirs.length).toBeGreaterThan(2);
    for (const d of dirs) {
      // Either the package itself or its whole parent directory (e.g. `COPY games ./games`).
      const posix = d.replaceAll('\\', '/');
      expect(copied.includes(posix) || copied.includes(posix.split('/')[0]), posix).toBe(true);
    }
    expect(readdirSync(join(root, 'games'))).toContain('thirteen');
  });

  it('deps stage copies package.json of every workspace package (frozen-lockfile install)', () => {
    const dockerfile = readFileSync(join(root, 'Dockerfile'), 'utf8');
    const stage = dockerfile.split(/^FROM /m).find((s) => s.includes(' AS deps')) ?? '';
    const line = stage.match(/^COPY --parents (.+) \.\/$/m)?.[1]?.split(' ');
    for (const parent of ['apps', 'packages', 'games']) {
      expect(line, parent).toContain(`${parent}/*/package.json`);
    }
  });
});
