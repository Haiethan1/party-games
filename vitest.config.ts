import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      '{packages,apps,games}/**/*.{test,spec}.{ts,tsx,js,mjs}',
      'scripts/hooks/lib.test.mjs',
    ],
    exclude: ['**/node_modules/**', '**/dist/**', '**/e2e/**'],
    // PGlite boots a WASM Postgres per test; under load (parallel files, CI) 5s is not enough.
    testTimeout: 30_000,
    coverage: {
      provider: 'v8',
      reporter: ['text-summary'],
      include: ['{apps,games,packages}/*/src/**/*.{ts,tsx,js,mjs}'],
      exclude: ['**/*.{test,spec}.*', '**/*.d.ts'],
    },
  },
});
