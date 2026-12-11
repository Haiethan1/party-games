import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      '{packages,apps,games}/**/*.{test,spec}.{ts,tsx,js,mjs}',
      'scripts/hooks/lib.test.mjs',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
  },
});
