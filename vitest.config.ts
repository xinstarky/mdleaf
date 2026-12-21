import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    alias: {
      '@mdleaf/core': fileURLToPath(new URL('./packages/core/src/index.ts', import.meta.url)),
      '@mdleaf/plugins': fileURLToPath(new URL('./packages/plugins/src/index.ts', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: [
      'packages/*/test/**/*.test.ts',
      'tooling/*/test/**/*.test.ts',
      'apps/*/test/**/*.test.ts',
    ],
  },
});
