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
services. Workflow tests use fake webhooks. Run `node .github/scripts/slack-previews.ts` to
render sample messages locally. Generated previews stay out of git.

Create a feature branch and open a pull request against `main`. Describe the user-visible change
and how you tested it. Include the updated `pnpm-lock.yaml` with any dependency changes.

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
