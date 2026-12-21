import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { parseAudit, parseTrivy } from '#ci/audit-reports.ts';

function report(name: string) {
  return join(import.meta.dirname, 'testdata', 'security-slack', name + '.json');
}

const clean = JSON.parse(readFileSync(report('clean'), 'utf8'));
const alert = JSON.parse(readFileSync(report('alert'), 'utf8'));

test('the scheduled scan accepts completed scans with or without advisories', () => {
  assert.deepEqual(parseAudit(clean), []);
  assert.deepEqual(
    parseAudit(alert).map(({ severity }) => severity),
    ['critical', 'low'],
  );
});

test('reject missing, invalid or inconsistent counts', () => {
  const metadata = clean.metadata;
  for (const data of [
    null,
    {},
    [],
    { error: { message: 'offline' } },
    { ...clean, metadata: { ...metadata, totalDependencies: 0 } },
    { ...clean, metadata: { ...metadata, vulnerabilities: { high: -1 } } },
    { ...alert, metadata: clean.metadata },
    { ...alert, advisories: { '123': {} } },
    { ...clean, metadata: alert.metadata },
  ]) {
    assert.throws(() => parseAudit(data), /pnpm audit/u);
  }
});

const trivy = JSON.parse(readFileSync(report('trivy-alert'), 'utf8'));

test('Trivy can omit vulnerabilities on a completed clean scan', () => {
  assert.deepEqual(parseTrivy(JSON.parse(readFileSync(report('trivy-clean'), 'utf8'))), []);
  assert.deepEqual(parseTrivy(trivy), [
    { name: 'example', id: 'CVE-example', severity: 'high', fix: '2.1.2' },
  ]);
});

test('Trivy must report a complete scan of this lockfile', () => {
  const [result] = trivy.Results;
  for (const data of [
    {},
    { ...trivy, Results: [] },
    { ...trivy, Results: [{ ...result, Packages: [] }] },
    { ...trivy, Results: [{ ...result, Target: 'other' }] },
    { ...trivy, Results: [{ ...result, Vulnerabilities: {} }] },
    { ...trivy, Results: [{ ...result, Vulnerabilities: [{}] }] },
  ])
    assert.throws(() => parseTrivy(data), /Trivy/u);
});
