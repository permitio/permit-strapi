import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    tsconfigPaths: true,
    // A running Strapi app provides these two to the admin panel.
    alias: {
      '@strapi/strapi/admin': new URL('admin/src/testing/strapi-admin.tsx', import.meta.url)
        .pathname,
      'react-router-dom': new URL('admin/src/testing/react-router-dom.ts', import.meta.url)
        .pathname,
    },
  },
  test: {
    // Node can't load the published ES modules of these two on its own, a bundler can.
    server: { deps: { inline: ['@strapi/design-system', '@strapi/ui-primitives'] } },
    maxWorkers: 2,
    // Nothing listens there. A test that uses the real SDK by mistake must not reach Permit.
    env: { PERMIT_API_URL: 'http://127.0.0.1:9' },
    include: ['{admin,server}/src/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      include: ['{admin,server}/src/**/*.{ts,tsx}'],
      exclude: ['admin/src/testing/**', 'server/src/test/**'],
      reporter: ['text', 'lcov'],
      thresholds: {
        lines: 80,
        statements: 75,
        functions: 80,
        branches: 72,
        'server/src/**/*.ts': { lines: 90, statements: 90, functions: 90, branches: 85 },
        'server/src/gate/**/*.ts': {
          lines: 100,
          statements: 100,
          functions: 100,
          branches: 100,
        },
      },
    },
  },
});
