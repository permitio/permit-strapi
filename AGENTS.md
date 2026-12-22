# Working on Permit.io for Strapi

- Use the Node.js version in `.nvmrc`, pnpm pinned by `package.json` and the committed lockfile.
  Start with `pnpm install --frozen-lockfile --ignore-scripts` and `pnpm exec prek install`.
- Keep Strapi admin UI in `admin/src` and server-side enforcement in `server/src`. Check
  `server/src/gate/`, which `server/src/register.ts` installs, when changing how policies are
  applied. Include behavioral tests for allow, deny and failure paths.
- Run `pnpm lint`, `pnpm format:check`, `pnpm typecheck`, `pnpm test`, `pnpm build`,
  `pnpm pack --ignore-scripts --out plugin.tgz`, `pnpm run verify plugin.tgz` and
  `pnpm exec prek run --all-files`. Use `pnpm format` to apply fixes.
- After a change to authorization or synchronization, also run `pnpm e2e`, and check that `README.md`
  still says what the plugin does. npm and the Strapi Marketplace show it, so use absolute links.
- After workflow edits, run `node --test .github/scripts/*.test.mjs .github/scripts/*.test.ts`.
  Keep notification tests offline and generated previews untracked. Pin actions by full SHA
  and disable persisted checkout credentials.
- Keep API keys, JWTs, webhooks and other credentials out of code, logs and test fixtures.
  Never use production data for development. [Report security issues privately](SECURITY.md).
- Keep version changes and publishing separate from routine development. See
  [CONTRIBUTING.md](CONTRIBUTING.md) for setup and release checks.
