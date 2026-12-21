import { defineConfig } from 'tsdown';

export default defineConfig({
  entry: {
    'admin/index': 'admin/src/index.ts',
    'server/index': 'server/src/index.ts',
  },
  format: ['esm', 'cjs'],
  platform: 'neutral',
  target: 'es2022',
  loader: { '.png': 'dataurl' },
  dts: true,
  clean: true,
  failOnWarn: true,
  // The declaration plugin always emits this notice on TS 7. Test both output
  // formats with the installed compiler in verify and keep every other warning fatal.
  suppressWarnings: [/^TypeScript Go is experimental\. Some options will be unavailable\.$/u],
});
