import { execFile, execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { promisify } from 'node:util';

const run = promisify(execFile);
const name = '@permitio/permit-strapi';
const registry = 'https://registry.npmjs.org';
const stable = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/u;
const retryWindow = 10 * 60_000;
const retryInterval = 15_000;
const temporary = new Set([
  'E404',
  'ETARGET',
  'E429',
  'E500',
  'E502',
  'E503',
  'E504',
  'EAI_AGAIN',
  'EAI_FAIL',
  'ECONNECTIONTIMEOUT',
  'ECONNREFUSED',
  'ECONNRESET',
  'EIDLETIMEOUT',
  'ENOTFOUND',
  'ERESPONSETIMEOUT',
  'ERR_SOCKET_TIMEOUT',
  'ETIMEDOUT',
  'ETRANSFERTIMEOUT',
]);

/** Check a fresh version list before publishing. An unknown registry state must stop the job. */
export async function alreadyPublished(version, archive, request = fetch) {
  const response = await request(`${registry}/@permitio%2fpermit-strapi?write=true`, {
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  if (response.status !== 200) {
    throw new Error(`Cannot check ${name} versions on npm (HTTP ${response.status}).`);
  }
  const data = await response.json();
  const latest = data?.['dist-tags']?.latest;
  const versions = data?.versions;
  if (
    data?.name !== name ||
    typeof latest !== 'string' ||
    !stable.test(latest) ||
    versions?.[latest]?.name !== name ||
    versions[latest].version !== latest
  ) {
    throw new Error(`Incomplete registry response for ${name}. Refusing to publish.`);
  }
  if (!Object.hasOwn(versions, version)) {
    // Publishing a missing backport as latest would silently downgrade consumers.
    if (version.localeCompare(latest, 'en', { numeric: true }) <= 0) {
      throw new Error(`Cannot replace npm latest ${latest} with ${version}.`);
    }
    return false;
  }
  const expected = `sha512-${createHash('sha512').update(archive).digest('base64')}`;
  const existing = versions[version];
  if (
    existing?.name !== name ||
    existing.version !== version ||
    existing.dist?.integrity !== expected
  ) {
    throw new Error(`The registry integrity for ${name}@${version} differs from the build.`);
  }
  return true;
}

async function downloadPackage(version, timeout) {
  const directory = await mkdtemp(join(tmpdir(), 'permit-npm-'));
  try {
    // A cache populated by npm publish would not prove that consumers can download the file.
    await run(
      'npm',
      [
        'pack',
        `${name}@${version}`,
        '--prefer-online',
        '--ignore-scripts',
        '--fetch-retries=0',
        '--color=false',
        '--registry',
        registry,
        '--cache',
        join(directory, 'cache'),
      ],
      { cwd: directory, timeout },
    );
    return await readFile(join(directory, `permitio-permit-strapi-${version}.tgz`));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

function temporaryReason(error) {
  if (error.killed) return 'download timed out';
  const code =
    /^npm error code (?<code>\S+)$/mu.exec(error.stderr ?? '')?.groups?.code ?? error.code;
  return temporary.has(code) ? code : undefined;
}

/** Retry registry delays, but reject different bytes or a permanent npm error immediately. */
export async function verifyPublished({
  version,
  archive,
  download = downloadPackage,
  now = Date.now,
  wait = sleep,
  log = console.log,
}) {
  const deadline = now() + retryWindow;
  let remaining = retryWindow;
  while (remaining > 0) {
    try {
      const bytes = await download(version, Math.min(60_000, remaining));
      if (!archive.equals(bytes)) {
        throw new Error(`Downloaded ${name}@${version} differs from the tested archive.`);
      }
      log(`Verified ${name}@${version} byte for byte against the tested archive.`);
      return;
    } catch (error) {
      const reason = temporaryReason(error);
      if (!reason) throw error;
      log(`Waiting for npm to serve ${name}@${version} (${reason}).`);
      const delay = Math.min(retryInterval, deadline - now());
      if (delay > 0) await wait(delay);
      remaining = deadline - now();
    }
  }
  throw new Error(
    `npm did not serve ${name}@${version} within 10 minutes. Re-run failed jobs to check again.`,
  );
}

/** Reject a tag that doesn't identify the reviewed stable package. */
export function releaseVersion(manifest, tag, prerelease) {
  const { version } = manifest;
  if (
    manifest.name !== name ||
    typeof version !== 'string' ||
    !stable.test(version) ||
    (tag !== version && tag !== `v${version}`) ||
    prerelease !== 'false'
  ) {
    throw new Error('Publish a stable GitHub release matching the plugin name and version.');
  }
  return version;
}

if (import.meta.main) {
  const { RELEASE_TAG: tag, PRERELEASE: prerelease } = process.env;
  const command = process.argv.at(2);
  if (command === 'validate') {
    releaseVersion(JSON.parse(await readFile('package.json', 'utf8')), tag, prerelease);
  } else if (command === 'check' || command === 'verify') {
    const path = 'candidate/plugin.tgz';
    const archive = await readFile(path);
    const manifest = JSON.parse(execFileSync('tar', ['-xOzf', path, 'package/package.json']));
    const version = releaseVersion(manifest, tag, 'false');
    if (command === 'check') {
      console.log(`published=${await alreadyPublished(version, archive)}`);
    } else {
      await verifyPublished({ version, archive });
    }
  } else {
    throw new Error('Expected validate, check or verify.');
  }
}
