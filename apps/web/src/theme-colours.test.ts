import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';

it('uses semantic colours outside fixed card artwork and felt', () => {
  const root = fileURLToPath(new URL('../../..', import.meta.url));
  const allowed = new Set([
    'packages/ui-kit/src/cards/Card.tsx',
    'packages/ui-kit/src/cards/OpponentHand.tsx',
    'packages/ui-kit/src/table/CardTable.tsx',
  ]);
  const hits = ['apps/web/src', 'packages/ui-kit/src'].flatMap((dir) =>
    readdirSync(join(root, dir), { recursive: true, encoding: 'utf8' })
      .filter((file) => /\.tsx?$/.test(file) && !/\.test\./.test(file))
      .flatMap((file) => {
        const relative = `${dir}/${file}`;
        if (allowed.has(relative)) return [];
        return readFileSync(join(root, relative), 'utf8')
          .split('\n')
          .filter((line) =>
            /#[\da-f]{3,8}\b|rgba?\(|\b(?:white|black)\/\d+/i.test(line.replace(/\/\/.*$/, '')),
          )
          .map((line) => `${relative}: ${line.trim()}`);
      }),
  );
  expect(hits).toEqual([]);
});
