import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

function queue(pages: string, status = '0') {
  const dir = mkdtempSync(join(tmpdir(), 'dependabot-queue-'));
  try {
    writeFileSync(
      join(dir, 'gh'),
      '#!/usr/bin/env bash\nset -euo pipefail\nprintf "%s" "$PAGES"\nexit "$STATUS"\n',
      { mode: 0o755 },
    );
    const output = join(dir, 'out');
    writeFileSync(output, '');
    const script = join(import.meta.dirname, 'dependabot-queue.sh');
    const result = spawnSync('bash', [script], {
      env: {
        PATH: `${dir}:${process.env['PATH']}`,
        GITHUB_REPOSITORY: 'example/project',
        GITHUB_OUTPUT: output,
        PAGES: pages,
        STATUS: status,
      },
    });
    return { status: result.status, output: readFileSync(output, 'utf8') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const bot = (days: number) => ({
  user: { login: 'dependabot[bot]' },
  created_at: new Date(Date.now() - (days + 0.5) * 86_400_000).toISOString().split('.')[0] + 'Z',
});

test('counts Dependabot pull requests across pages and finds the oldest', () => {
  const pages = [[bot(1)], [bot(9), { user: { login: 'contributor' } }]];
  const result = queue(pages.map((page) => JSON.stringify(page)).join('\n'));
  assert.deepEqual(result, { status: 0, output: 'open=2\noldest_days=9\n' });
});

test('an empty queue has no age', () => {
  assert.deepEqual(queue('[]'), { status: 0, output: 'open=0\noldest_days=\n' });
});

test('an API failure or malformed result never supplies a queue count', () => {
  for (const [pages, status] of [
    ['', '1'],
    ['[]', '1'],
    ['{}', '0'],
    ['not JSON', '0'],
  ] as const) {
    const result = queue(pages, status);
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '');
  }
});
