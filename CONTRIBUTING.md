# Contributing to Permit.io for Strapi

Read the [code of conduct](CODE_OF_CONDUCT.md).
[Report security issues privately](SECURITY.md).

## Set up the repository

Install the Node.js version in `.nvmrc` and the pnpm version in `package.json`. The hooks and
workflow tests also use Go, ShellCheck, shfmt, Bash, jq and [yq v4][yq].
From the repository root, run

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm exec prek install
```

Use `pnpm watch` when iterating on the admin or server code. For a manual check in a separate
Strapi application, build and pack the plugin with `pnpm build` and `pnpm pack`. Install the
resulting local archive in your test application and follow the [README](README.md).
Use an isolated Permit environment with synthetic users. The plugin changes roles and resources.

## Check your change

```sh
pnpm lint
pnpm format:check
pnpm typecheck
pnpm test
pnpm build
pnpm pack --ignore-scripts --out plugin.tgz
pnpm run verify plugin.tgz
node --test .github/scripts/*.test.mjs .github/scripts/*.test.ts
pnpm exec prek run --all-files
pnpm audit --audit-level=low
```

Use `pnpm format` to apply formatting. Keep tests independent of private credentials and external
services. The [`slack-notify`](https://github.com/permitio/actions/tree/main/slack-notify) action
posts the Slack messages of `ci.yml`, `npm-publish.yml` and `security.yml`. Its README lists the
options of their `config`. With `dry-run: true` it posts nothing.

Create a feature branch and open a pull request against `main`. Describe the user-visible change
and how you tested it. Include the updated `pnpm-lock.yaml` with any dependency changes.

## Run the end-to-end scenarios

```sh
pnpm e2e
```

This builds and packs the plugin, installs it in a new Strapi application in a temporary folder,
and checks its behavior over HTTP. It prints one line per scenario, fails if any scenario fails,
and removes the application afterwards. It takes about a minute and needs the npm registry.
Run it after a change to authorization or synchronization, and before raising the Strapi version.
The scenarios are in `e2e/scenarios.mjs`.

- By default the plugin talks to a small fake Permit in the same process. No account is needed.
- To use a real Permit, set `PERMIT_API_KEY`, `PERMIT_API_URL` and `PERMIT_PDP_URL`. The
  environment must have no resources and no users. The run creates its own policy, and deletes
  what it created at the end. Addresses that are not on this machine need `--allow-hosted`.
  Before you run it again, wait a minute and then restart the PDP. Every run creates the same users
  and roles, and a PDP can miss changes when something is deleted and soon created again.
- When Permit fails before the end, the run says that its data is still there. `pnpm e2e --reset`
  then deletes everything in the environment, not only what a run created, and stops.
- `pnpm e2e plugin.tgz` tests a package that is already built.
- The application uses the lowest Strapi version in `peerDependencies`. Set `STRAPI_VERSION` to
  try another one.
- `--keep` keeps the application and its log.

## Releases

Merging a pull request does not publish the plugin. Maintainers review the package contents,
version and changelog separately. A published GitHub release starts
[the npm workflow](.github/workflows/npm-publish.yml). It checks the release candidate
and waits for the release environment to allow publishing. It then uses npm trusted publishing
and verifies the downloaded package and its SBOM attestation. Check the workflow result before
retrying a failed release because the upload might already have completed.

For a failed download, run [Verify the published Strapi plugin](.github/workflows/verify-npm.yml)
from `main` with the completed release run ID. This checks the retained archive against npm
without uploading it again.

[yq]: https://github.com/mikefarah/yq
