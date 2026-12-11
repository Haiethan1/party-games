import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: [
      '{packages,apps,games}/**/*.{test,spec}.{ts,tsx,js,mjs}',
      'scripts/hooks/lib.test.mjs',
    ],
  },
});
