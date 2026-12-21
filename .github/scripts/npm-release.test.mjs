import { strict as assert } from 'node:assert';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';

const { alreadyPublished, releaseVersion, verifyPublished } = await import(
  pathToFileURL(resolve('.github/scripts/npm-release.mjs'))
);

const name = '@permitio/permit-strapi';
const version = '1.0.10';
const archive = Buffer.from('tested bytes');
const integrity = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
const manifest = { name, version };

function registry(latest = version, overrides = {}) {
  return {
    name,
    'dist-tags': { latest },
    versions: { [latest]: { name, version: latest, dist: { integrity } } },
    ...overrides,
  };
}

function simulate(download) {
  let elapsed = 0;
  return {
    version,
    archive,
    download,
    log: () => {},
    now: () => elapsed,
    wait: async (ms) => {
      elapsed += ms;
    },
  };
}

function npmError(code) {
  return Object.assign(new Error(code), { stderr: `npm error code ${code}\n` });
}

test('a stable release must exactly identify the reviewed package', () => {
  for (const tag of [version, `v${version}`]) {
    assert.equal(releaseVersion(manifest, tag, 'false'), version);
  }
  for (const tag of [undefined, '', 'latest', '1.0.9', '1.0.10-beta.0', '01.0.10']) {
    assert.throws(() => releaseVersion(manifest, tag, 'false'), /stable/u);
  }
  assert.throws(() => releaseVersion({ name: 'other', version }, version, 'false'), /stable/u);
  assert.throws(() => releaseVersion(manifest, version, 'true'), /stable/u);
});

test('a new version can be written once, then downloaded after npm propagation', async () => {
  let metadata = registry('1.0.9');
  const request = async (url) => {
    assert.equal(url, 'https://registry.npmjs.org/@permitio%2fpermit-strapi?write=true');
    return Response.json(metadata);
  };
  let writes = 0;
  const attempt = simulate(async () => {
    if (attempt.now() < 30_000) throw npmError('E404');
    return archive;
  });
  for (const expected of [false, true]) {
    const published = await alreadyPublished(version, archive, request);
    assert.equal(published, expected);
    if (!published) {
      writes++;
      metadata = registry();
    }
    await verifyPublished(attempt);
  }
  assert.equal(attempt.now(), 30_000);
  assert.equal(writes, 1);
});

test('a registry failure or incomplete response must block any write', async () => {
  for (const status of [403, 404, 500]) {
    const request = async () => new Response(null, { status });
    await assert.rejects(
      alreadyPublished(version, archive, request),
      new RegExp(`HTTP ${status}`, 'u'),
    );
  }
  for (const overrides of [
    { name: 'other' },
    { versions: {} },
    { 'dist-tags': {} },
    { 'dist-tags': { latest: 'missing' } },
  ]) {
    const request = async () => Response.json(registry(version, overrides));
    await assert.rejects(alreadyPublished(version, archive, request), /Incomplete/u);
  }
});

test('a conflicting archive and a downgrade both fail before publication', async () => {
  const data = registry();
  const request = async () => Response.json(data);
  await assert.rejects(alreadyPublished(version, Buffer.from('other'), request), /integrity/u);
  await assert.rejects(alreadyPublished('1.0.9', archive, request), /latest/u);
});

test('a rerun of an older matching version leaves the newer latest tag alone', async () => {
  const data = registry('1.0.11');
  data.versions[version] = registry().versions[version];
  assert.equal(await alreadyPublished(version, archive, async () => Response.json(data)), true);
});

test('only temporary registry errors can trigger a retry', async () => {
  for (const code of ['ETARGET', 'E429', 'E503', 'ETIMEDOUT', 'ECONNRESET']) {
    const attempt = simulate(async () => {
      if (!attempt.now()) throw npmError(code);
      return archive;
    });
    await verifyPublished(attempt);
    assert.equal(attempt.now(), 15_000);
  }
  for (const code of ['E401', 'E403', 'EINTEGRITY']) {
    const attempt = simulate(async () => {
      throw npmError(code);
    });
    await assert.rejects(verifyPublished(attempt), new RegExp(code, 'u'));
    assert.equal(attempt.now(), 0);
  }
});

test('a timeout is bounded and distinguished from a mismatched download', async () => {
  let lastTimeout;
  const attempt = simulate(async (requested, timeout) => {
    assert.equal(requested, version);
    assert.ok(timeout <= 60_000);
    lastTimeout = timeout;
    throw npmError('E404');
  });
  await assert.rejects(verifyPublished(attempt), /within 10 minutes. Re-run failed jobs/u);
  assert.equal(attempt.now(), 600_000);
  assert.equal(lastTimeout, 15_000);
  const mismatch = simulate(async () => Buffer.from('other'));
  await assert.rejects(verifyPublished(mismatch), /differs from the tested archive/u);
  assert.equal(mismatch.now(), 0);
});
