/**
 * Permit as the scenarios see it: a local server for both the API and the PDP. It records each
 * request, can refuse checks, and takes its answers from the fake or from a real Permit.
 */
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createFakePermit } from './fake-permit.mjs';

/** What a run creates in Permit. Conditions refer to resources, so they are deleted first. */
const LISTS = ['/condition_sets', '/users', '/resources', '/roles', '/users/attributes'];
const IN_SCHEMA = /^\/(?:condition_sets|resources|roles|users\/attributes)(?:[/?]|$)/u;
const PAGE_SIZE = 100;
const BUSY_RETRIES = 8;
const QUIET_MS = 700;
/** The changes of one run take a real PDP half a minute, and longer when others are waiting. */
const SETTLE_MS = { real: 180_000, fake: 1000 };

/** While the PDP is down, it closes the connection of each check. */
export const pdp = { isDown: false };
/** The requests of the plugin, in order. */
export const requests = [];
const pending = new Set();
let quietSince = 0;
let answer;
let settleMs;
let authorization;
let environment;

const isCheck = ({ url }) => url.startsWith('/allowed');

/** Forwards requests to a real Permit. A busy API answers 503, so those are repeated. */
function forwardTo({ apiUrl, pdpUrl }) {
  return async function forward(request, attempt = 0) {
    const { origin } = new URL(isCheck(request) ? pdpUrl : apiUrl);
    const response = await fetch(origin + request.url, {
      method: request.method,
      headers: { authorization: request.authorization, 'content-type': 'application/json' },
      body: JSON.stringify(request.body),
    }).catch((error) => {
      throw new Error(`${origin} does not answer`, { cause: error });
    });
    const text = await response.text();
    if (response.status === 503 && !isCheck(request) && attempt < BUSY_RETRIES) {
      await sleep(1000);
      return forward(request, attempt + 1);
    }
    return { status: response.status, body: text ? JSON.parse(text) : {} };
  };
}

const server = createServer(async (request, response) => {
  const { method, url, headers } = request;
  if (pdp.isDown && isCheck(request)) {
    request.socket.destroy();
    return;
  }
  pending.add(request);
  try {
    const text = Buffer.concat(await request.toArray()).toString();
    const body = text ? JSON.parse(text) : undefined;
    requests.push({ method, url, body });
    const result = await answer({ method, url, body, authorization: headers.authorization });
    response.writeHead(result.status, { 'content-type': 'application/json' });
    response.end(result.status === 204 ? undefined : JSON.stringify(result.body));
  } catch (error) {
    process.stdout.write(`${method} ${url} got no answer from Permit: ${error.message}\n`);
    request.socket.destroy();
  }
  pending.delete(request);
  quietSince = Date.now();
});

/** Sends a request of the scenarios, which is not recorded. */
export function ask(method, path, body) {
  const url = `/v2/${IN_SCHEMA.test(path) ? 'schema' : 'facts'}/${environment}${path}`;
  return answer({ method, url, body, authorization });
}

export async function must(method, path, body) {
  const { status, body: result } = await ask(method, path, body);
  assert.ok(status < 300, `Permit: ${method} ${path}: ${status} ${JSON.stringify(result)}`);
  return result;
}

/** Starts the server, for a real Permit or the fake. Returns the connection for the plugin. */
export async function startPermit(real) {
  const apiKey = real?.apiKey ?? `permit_key_${randomBytes(32).toString('hex')}`;
  answer = real ? forwardTo(real) : createFakePermit(apiKey);
  settleMs = real ? SETTLE_MS.real : SETTLE_MS.fake;
  authorization = `Bearer ${apiKey}`;
  const { body } = await answer({ method: 'GET', url: '/v2/api-key/scope', authorization });
  assert.ok(body.environment_id, 'PERMIT_API_KEY must be the key of one environment');
  environment = `${body.project_id}/${body.environment_id}`;
  await once(server.listen(0, '127.0.0.1'), 'listening');
  return { apiKey, pdpUrl: `http://127.0.0.1:${server.address().port}` };
}

export function stopPermit() {
  server.close();
  server.closeAllConnections();
}

/** The paths of everything in the environment that is not built in. */
export async function inventory() {
  const paths = [];
  for (const list of LISTS) {
    for (let count = PAGE_SIZE, page = 1; count === PAGE_SIZE; page += 1) {
      const body = await must('GET', `${list}?per_page=${PAGE_SIZE}&page=${page}`);
      const items = body.data ?? body;
      const own = items.filter((item) => !item.built_in);
      paths.push(...own.map(({ key }) => `${list}/${key}`));
      count = items.length;
    }
  }
  return paths.filter((path) => !path.includes('/__'));
}

/** Deletes everything but the given paths. Throws when Permit fails or something is left. */
export async function clear(kept = []) {
  for (const path of await inventory()) if (!kept.includes(path)) await ask('DELETE', path);
  const left = (await inventory()).filter((path) => !kept.includes(path));
  assert.deepEqual(left, [], 'Permit did not delete everything');
}

/** The checks among the requests from an index on. */
export const checksSince = (from) =>
  requests.slice(from).flatMap((request) => (isCheck(request) ? request.body : []));

/** Waits until the plugin is quiet. It starts a sync shortly after it answered a write. */
async function idle() {
  quietSince = Date.now();
  while (pending.size > 0 || Date.now() - quietSince < QUIET_MS) await sleep(50);
}

/** The roles of a user, or on a resource instance, when the plugin is quiet. */
export async function rolesOf(query) {
  await idle();
  const assignments = await must('GET', `/role_assignments?${new URLSearchParams(query)}`);
  return assignments.map(({ role }) => role).toSorted();
}

/** Whether something exists when the plugin is quiet. */
export async function has(path) {
  await idle();
  const { status } = await ask('GET', path);
  assert.ok([200, 404].includes(status), `${path}: ${status}`);
  return status === 200;
}

/** Waits until the PDP allows these. A real PDP gets changes a moment after the API. */
export async function settle(checks) {
  const end = Date.now() + settleMs;
  for (const [key, action, resource] of checks) {
    const body = { user: { key }, action, resource: { tenant: 'default', ...resource } };
    const request = { method: 'POST', url: '/allowed', body, authorization };
    while (!(await answer(request)).body.allow) {
      assert.ok(
        Date.now() < end,
        `The PDP never allowed this. It may have missed changes, see CONTRIBUTING.md: ${JSON.stringify(body)}`,
      );
      await sleep(300);
    }
  }
}
