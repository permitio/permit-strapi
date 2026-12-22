/**
 * Runs the plugin in a real Strapi application and checks its behavior over HTTP.
 * See "Run the end-to-end scenarios" in CONTRIBUTING.md.
 */
import assert from 'node:assert/strict';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { clear, inventory, startPermit, stopPermit } from './permit.mjs';
import { createApp } from './app.mjs';
import { parseArgs } from 'node:util';
import { runScenarios } from './scenarios.mjs';
import { tmpdir } from 'node:os';

const { values: flags, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    'allow-hosted': { type: 'boolean', default: false },
    keep: { type: 'boolean', default: false },
    reset: { type: 'boolean', default: false },
  },
});

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];
const isLocal = (url) => LOCAL_HOSTS.includes(new URL(url).hostname);

/** Reads the connection to a real Permit. Without one, the scenarios use the fake. */
function realPermit() {
  const { PERMIT_API_KEY: apiKey, PERMIT_API_URL: apiUrl, PERMIT_PDP_URL: pdpUrl } = process.env;
  // The application and the install scripts of its packages get the environment, without the key.
  delete process.env.PERMIT_API_KEY;
  if (!apiKey && !apiUrl && !pdpUrl) return null;
  const isComplete = apiKey && apiUrl && pdpUrl;
  assert.ok(isComplete, 'Set all of PERMIT_API_KEY, PERMIT_API_URL and PERMIT_PDP_URL, or none');
  const isAllowed = flags['allow-hosted'] || (isLocal(apiUrl) && isLocal(pdpUrl));
  assert.ok(isAllowed, 'Not a local Permit. The run changes its policy: pass --allow-hosted');
  return { apiKey, apiUrl, pdpUrl };
}

const real = realPermit();
const temporary = realpathSync(tmpdir());
const directory = mkdtempSync(join(temporary, 'permit-strapi-e2e-'));
const app = createApp(resolve(import.meta.dirname, '..'), directory);
const stopping = new AbortController();
/** What the environment had before the run. Null until the run may change it. */
let existing = null;

async function cleanUp() {
  await app.close();
  if (flags.keep) process.stdout.write(`Kept ${directory}\n`);
  else rmSync(directory, { recursive: true, force: true, maxRetries: 5 });
  try {
    if (existing) await clear(existing);
  } catch (error) {
    process.exitCode = 1;
    process.stdout.write(
      `The Permit environment still has data of this run: ${error.message}\n` +
        'Once Permit answers again, empty it with --reset\n',
    );
  }
  stopPermit();
}

let cleaning;
const cleanUpOnce = () => (cleaning ??= cleanUp());
for (const [signal, code] of Object.entries({ SIGHUP: 129, SIGINT: 130, SIGTERM: 143 })) {
  process.on(signal, async () => {
    process.stdout.write('Stopping\n');
    stopping.abort();
    try {
      await cleanUpOnce();
    } finally {
      process.exit(code);
    }
  });
}

/**
 * Empties the environment after a run that could not. It does not start a run, because the PDP can
 * miss changes when something is deleted and soon created again. A later restart corrects that.
 */
async function reset() {
  assert.ok(real, '--reset needs the connection to a real Permit');
  await clear();
  process.stdout.write(
    'The Permit environment is empty. Wait a minute and restart its PDP before the next run\n',
  );
}

async function run(connection) {
  if (real) {
    const found = await inventory();
    const isEmpty = !found.some((path) => /^\/(?:resources|users)\/(?!attributes\/)/u.test(path));
    const advice = 'Use an empty one, or delete everything in it with --reset';
    assert.ok(isEmpty, `The Permit environment has resources or users. ${advice}`);
    existing = found;
  }
  process.stdout.write(`Permit: ${real ? 'the one in PERMIT_API_URL' : 'fake'}. Installing\n`);
  await app.install(positionals[0] && resolve(positionals[0]));
  const failed = await runScenarios(app, connection, stopping.signal);
  process.stdout.write(failed > 0 ? `${failed} failed\n` : 'All passed\n');
  if (failed > 0) process.exitCode = 1;
}

try {
  const connection = await startPermit(real);
  const start = flags.reset ? reset : run;
  await start(connection);
} catch (error) {
  // Stopping the application makes the current step fail. That is not an error of its own.
  if (!stopping.signal.aborted) {
    process.exitCode = 1;
    process.stdout.write(`The run stopped: ${error.stack}\n`);
  }
} finally {
  await cleanUpOnce();
}
