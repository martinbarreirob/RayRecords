import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    // The integration suites create their indexes on a real Mongo, all at once: on a busy machine
    // the default 10 s is not enough.
    hookTimeout: 30_000,
  },
});
