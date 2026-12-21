import { strict as assert } from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';

function workflow(name) {
  return JSON.parse(execFileSync('yq', ['-o=json', '.', `.github/workflows/${name}.yml`]));
}

const ci = workflow('ci');
const publish = workflow('npm-publish');
const verify = workflow('verify-npm');
const validation = workflow('validate');

function run(script, env = {}) {
  const result = spawnSync('bash', ['--noprofile', '--norc', '-euo', 'pipefail', '-c', script], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  });
  if (result.error) throw result.error;
  return result;
}

test('CI runs on all PRs and main and requires every PR job', () => {
  assert.equal(ci.on.pull_request, null);
  assert.deepEqual(ci.on.push.branches, ['main']);
  const { gate, alert, ...jobs } = ci.jobs;
  assert.equal(gate.name, 'CI');
  assert.equal(gate.if, 'always()');
  assert.equal(alert.needs, 'gate');
  assert.deepEqual(gate.needs.toSorted(), Object.keys(jobs).toSorted());
  for (const event of ['push', 'pull_request']) {
    const results = {};
    for (const key of gate.needs) {
      results[key] = {
        result: key === 'dependency-review' && event === 'push' ? 'skipped' : 'success',
      };
    }
    const check = () =>
      run(gate.steps[0].run, { JOBS: JSON.stringify(results), GITHUB_EVENT_NAME: event });
    assert.equal(check().status, 0);
    for (const key of gate.needs) {
      const expected = results[key].result;
      for (const result of ['skipped', 'cancelled', 'failure']) {
        if (result === expected) continue;
        results[key].result = result;
        assert.notEqual(check().status, 0, `${key} ${result} was accepted on ${event}`);
      }
      results[key].result = expected;
    }
  }
});

test('every remote action is pinned and checkouts discard credentials', () => {
  for (const { jobs } of [ci, publish, verify, validation]) {
    for (const job of Object.values(jobs)) {
      if (!job.steps) continue;
      assert.equal(job['runs-on'], 'ubuntu-24.04');
      assert.ok(job['timeout-minutes'] > 0);
      for (const { uses, with: inputs } of job.steps) {
        if (!uses) continue;
        assert.match(uses, /@[a-f0-9]{40}$/u);
        if (uses.startsWith('actions/checkout@')) {
          assert.equal(inputs['persist-credentials'], false);
        }
        if (uses.startsWith('actions/setup-node@')) {
          assert.equal(inputs['package-manager-cache'], false);
        }
      }
    }
  }
});

test('only a published release may publish the tested tarball, and only once', () => {
  assert.deepEqual(publish.on, { release: { types: ['published'] } });
  assert.equal(publish.jobs.candidate.uses, ci.jobs.candidate.uses);
  assert.match(publish.jobs.candidate.if, /permitio\/permit-strapi/u);
  const gate = validation.jobs.validate.steps.map((step) => step.run).join('\n');
  assert.match(gate, /git merge-base --is-ancestor/u);
  assert.match(gate, /npm-release\.mjs validate/u);
  const job = publish.jobs.publish;
  assert.deepEqual(job.needs, ['candidate', 'approval']);
  assert.equal(publish.jobs.approval.environment, 'release');
  assert.equal(publish.jobs.approval.needs, 'candidate');
  assert.equal(job.permissions['id-token'], 'write');
  assert.equal(job.env.NODE_AUTH_TOKEN, '');
  assert.ok(!JSON.stringify(publish).includes('NPM_TOKEN'));
  const { steps } = job;
  const lookup = steps.findIndex((step) => step.id === 'registry');
  const uploads = steps.filter((step) => step.run?.startsWith('npm publish '));
  const download = steps.findIndex((step) => step.run?.endsWith('npm-release.mjs verify'));
  assert.equal(uploads.length, 1);
  assert.ok(lookup !== -1 && lookup < steps.indexOf(uploads[0]));
  assert.match(steps[lookup].run, /sha256sum --check/u);
  assert.equal(uploads[0].if, "steps.registry.outputs.published == 'false'");
  assert.match(uploads[0].run, /candidate\/plugin\.tgz --ignore-scripts/u);
  assert.ok(download > steps.indexOf(uploads[0]));
  assert.equal(steps[download].if, undefined);
  assert.ok(steps[download]['timeout-minutes'] > 10);
});

test('a manual verification cannot publish or run scripts from the release archive', () => {
  assert.deepEqual(verify.permissions, { actions: 'read', contents: 'read' });
  assert.deepEqual(Object.keys(verify.on), ['workflow_dispatch']);
  assert.match(verify.jobs.verify.if, /refs\/heads\/main/u);
  assert.equal(verify.jobs.verify.permissions, undefined);
  assert.equal(verify.jobs.verify.environment, undefined);
  assert.ok(!JSON.stringify(verify).includes('npm publish'));
  assert.equal(verify.jobs.verify.steps.at(-1).run, 'node .github/scripts/npm-release.mjs verify');
});

test('manual verification only accepts completed release runs with matching artifacts', () => {
  const repo = 'permitio/permit-strapi';
  const source = {
    repository: { full_name: repo },
    event: 'release',
    status: 'completed',
    path: '.github/workflows/npm-publish.yml',
    head_branch: 'v1.0.1',
  };
  function check(overrides, expired = false) {
    return run(
      `gh() {
        if [[ "$2" == */artifacts* ]]; then echo "$ARTIFACTS"; else echo "$SOURCE"; fi
      }
      source .github/scripts/release-run.sh`,
      {
        RUN_ID: '123',
        GITHUB_REPOSITORY: repo,
        SOURCE: JSON.stringify({ ...source, ...overrides }),
        ARTIFACTS: JSON.stringify({ artifacts: [{ id: 42, name: 'npm-package-1', expired }] }),
      },
    );
  }
  assert.equal(check({}).stdout, 'tag=v1.0.1\nartifact=42\n');
  for (const overrides of [
    { event: 'push' },
    { repository: { full_name: 'other/repo' } },
    { path: '.github/workflows/ci.yml' },
    { status: 'in_progress' },
    { head_branch: 'main' },
  ]) {
    assert.notEqual(check(overrides).status, 0);
  }
  assert.notEqual(check({}, true).status, 0);
});

test('an empty, incomplete or failed scan cannot pass as a clean audit', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'plugin-audit-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const metadata = {
    totalDependencies: 1,
    vulnerabilities: { critical: 0, high: 0, moderate: 0, low: 0 },
  };
  const packages = { Type: 'pnpm', Target: 'pnpm-lock.yaml', Packages: [{ Name: 'permitio' }] };
  function check({ report = { metadata, advisories: {} }, scans = [packages], status = 0 }) {
    return run(
      `cd "$RUNNER_TEMP"
      touch pnpm-lock.yaml
      pnpm() { echo "$REPORT"; return "$STATUS"; }
      trivy() { echo "$SCAN" >"$RUNNER_TEMP/trivy.json"; }
      source "$AUDIT"`,
      {
        RUNNER_TEMP: directory,
        AUDIT: resolve('.github/scripts/audit.sh'),
        REPORT: JSON.stringify(report),
        SCAN: JSON.stringify({ SchemaVersion: 2, Results: scans }),
        STATUS: String(status),
      },
    );
  }
  assert.equal(check({}).status, 0);
  assert.equal(check({ scans: [] }).status, 2);
  assert.equal(check({ scans: [{ ...packages, Packages: [] }] }).status, 2);
  assert.equal(check({ report: { error: 'Unavailable' } }).status, 2);
  assert.equal(check({ status: 2 }).status, 2);
  const vulnerabilities = [{ Severity: 'HIGH', FixedVersion: '1.2.3' }];
  assert.equal(check({ scans: [{ ...packages, Vulnerabilities: vulnerabilities }] }).status, 1);
  metadata.vulnerabilities.high = 1;
  assert.equal(check({}).status, 2);
  assert.equal(check({ status: 1, report: { metadata, advisories: { id: {} } } }).status, 1);
});

test('the secret gate rejects missing commits, scan errors and redacted findings', (context) => {
  const directory = mkdtempSync(join(tmpdir(), 'plugin-gitleaks-'));
  context.after(() => rmSync(directory, { recursive: true, force: true }));
  const head = 'a'.repeat(40);
  const base = 'b'.repeat(40);
  function check({ status = 0, log = '1 commit scanned', commit = base }) {
    const result = run(
      `git() {
        case "$1" in
          rev-parse) echo false ;;
          cat-file) return 0 ;;
          rev-list) echo 1 ;;
        esac
      }
      gitleaks() {
        [[ "$*" == *"--pretty=medium $SCAN_BASE..$SCAN_HEAD"* ]] || return 9
        echo "$LOG"
        echo "scanner output stays private"
        return "$STATUS"
      }
      source .github/scripts/scan-commits.sh`,
      {
        RUNNER_TEMP: directory,
        SCAN_BASE: commit,
        SCAN_HEAD: head,
        LOG: log,
        STATUS: String(status),
      },
    );
    assert.doesNotMatch(result.stdout + result.stderr, /scanner output stays private/u);
    return result.status;
  }
  assert.equal(check({}), 0);
  assert.equal(check({ status: 12 }), 1);
  assert.equal(check({ status: 1 }), 2);
  assert.equal(check({ commit: '' }), 2);
  assert.equal(check({ log: '0 commits scanned' }), 2);
  assert.equal(check({ log: '1 commit scanned, stderr is not empty' }), 2);
});
