import { defineConfig } from 'vitest/config';

// Two groups: quick rules, and tests on a real Postgres that is started for the run and removed after it.
export default defineConfig({
  resolve: { alias: { '@': import.meta.dirname } },
  test: {
    projects: [
      { extends: true, test: { name: 'rules', include: ['tests/*.test.ts'] } },
      { extends: true, test: { name: 'database', include: ['tests/db/*.test.ts'], globalSetup: ['tests/db/server.ts'], testTimeout: 20000, hookTimeout: 60000 } },
    ],
  },
});
