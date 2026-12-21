import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    maxWorkers: 2,
    include: ['{admin,server}/src/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['server/src/**/*.ts'],
      reporter: ['text', 'lcov'],
      thresholds: {
        lines: 80,
        statements: 75,
        functions: 80,
        branches: 72,
        'server/src/middlewares/permit-auth.ts': {
          lines: 100,
          statements: 97,
          functions: 100,
          branches: 92,
        },
      },
    },
  },
});
