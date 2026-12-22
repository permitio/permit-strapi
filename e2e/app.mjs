/** Packs the plugin, installs it in a new Strapi application, and starts and stops that application. */
import assert from 'node:assert/strict';
import { createServer } from 'node:net';
import { openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { once } from 'node:events';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { writeApp } from './app-files.mjs';

const START_MS = 120_000;
const STOP_MS = 10_000;

async function freePort() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address();
  server.close();
  await once(server, 'close');
  return port;
}

/** Exact versions: the lowest Strapi the plugin accepts, and what the plugin is built with. */
function dependencies({ peerDependencies: peers, devDependencies: dev }, archive) {
  const strapi = process.env.STRAPI_VERSION ?? peers['@strapi/strapi'].slice(1);
  assert.match(strapi, /^\d+\.\d+\.\d+$/u, 'Expected one exact Strapi version');
  return {
    '@permitio/permit-strapi': `file:${archive}`,
    '@strapi/plugin-graphql': strapi,
    '@strapi/plugin-users-permissions': strapi,
    '@strapi/strapi': strapi,
    'better-sqlite3': '12.11.1',
    react: dev.react,
    'react-dom': dev['react-dom'],
    'react-router-dom': '6.30.3',
    'styled-components': dev['styled-components'],
  };
}

/** Runs commands and the application, all with one log. */
export function createApp(root, directory) {
  const app = join(directory, 'app');
  const logFile = join(directory, 'e2e.log');
  const logFd = openSync(logFile, 'a');
  let child;
  let isClosed = false;

  const log = () => readFileSync(logFile, 'utf8');
  const tail = () => log().split('\n').slice(-40).join('\n');

  function start(command, args, cwd, env) {
    assert.ok(!isClosed, 'The run was stopped');
    child = spawn(command, args, {
      cwd,
      env: { ...process.env, STRAPI_TELEMETRY_DISABLED: 'true', CI: 'true', ...env },
      stdio: ['ignore', logFd, logFd],
    });
  }

  async function run(cwd, ...args) {
    start('pnpm', args, cwd);
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, `pnpm ${args[0]} failed:\n${tail()}`);
  }

  async function stop() {
    if (!child || child.exitCode !== null || child.signalCode !== null) return;
    const exit = once(child, 'exit');
    child.kill('SIGTERM');
    const timer = setTimeout(() => child.kill('SIGKILL'), STOP_MS);
    await exit;
    clearTimeout(timer);
  }

  return {
    log,
    /** Stops everything for good. */
    async close() {
      isClosed = true;
      await stop();
    },
    async install(givenArchive) {
      const archive = givenArchive ?? join(directory, 'plugin.tgz');
      if (!givenArchive) {
        await run(root, 'build');
        await run(root, 'pack', '--ignore-scripts', '--out', archive);
      }
      const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
      writeApp(app, dependencies(manifest, archive));
      await run(app, 'install');
    },
    /** Starts Strapi, or restarts it with other settings, and returns its URL. */
    async start(env) {
      await stop();
      const url = `http://127.0.0.1:${await freePort()}`;
      const bin = join(app, 'node_modules/@strapi/strapi/bin/strapi.js');
      start(process.execPath, [bin, 'start'], app, {
        NODE_ENV: 'production',
        PORT: new URL(url).port,
        ...env,
      });
      const end = Date.now() + START_MS;
      for (;;) {
        assert.equal(child.exitCode, null, `Strapi stopped:\n${tail()}`);
        assert.ok(Date.now() < end, `Strapi did not start:\n${tail()}`);
        const health = await fetch(`${url}/_health`).catch(() => null);
        if (health?.status === 204) return url;
        await sleep(250);
      }
    },
  };
}
