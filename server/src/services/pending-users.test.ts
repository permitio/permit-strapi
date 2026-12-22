import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import plugin from '#server/index';
import type { Entity } from '#server/strapi';
import { createDeferred } from '#server/test/deferred';
import { createEnvironment, type FakeEnvironment } from '#server/test/environment';
import { createHost, ROLE, USER } from '#server/test/host';
import { connectionError, permitApiError } from '#server/test/permit';

const STORE = 'strapi::core-store';
const EDITOR = { id: 1, name: 'Editor', type: 'editor' };
const WRITER = { id: 2, name: 'Writer', type: 'writer' };
const MINUTE = 60_000;

const createUsers = (count: number): Entity[] =>
  Array.from({ length: count }, (_, index) => ({
    id: index + 1,
    username: `user${index + 1}`,
    email: `user${index + 1}@example.com`,
    role: EDITOR,
  }));

/** Makes every call to Permit fail, until the returned function is called. */
function startOutage(permit: FakeEnvironment, error: Error = connectionError('ECONNABORTED')) {
  const calls = Object.values(permit.api).flatMap((group) => Object.values(group)) as ReturnType<
    typeof vi.fn
  >[];
  const originals = calls.map((call) => ({ call, answer: call.getMockImplementation() }));
  for (const call of calls) call.mockRejectedValue(error);
  return function endOutage() {
    for (const { call, answer } of originals) if (answer) call.mockImplementation(answer);
  };
}

/** One database and one Permit environment. Every `start` is a new Strapi process on them. */
async function setup(count = 2) {
  const permit = createEnvironment();
  const users = createUsers(count);
  const entries: Entity[] = [{ id: 1, key: 'plugin_permit-strapi_config', value: '{}' }];
  const rows = { [USER]: users, [ROLE]: [EDITOR, WRITER], [STORE]: entries };
  let stored = {};

  async function start(connected: FakeEnvironment | null = permit) {
    const host = createHost({ permit: connected, rows, stored });
    plugin.register({ strapi: host.strapi });
    await plugin.bootstrap({ strapi: host.strapi });
    await vi.advanceTimersByTimeAsync(5000);
    return {
      ...host,
      stop() {
        plugin.destroy({ strapi: host.strapi });
        stored = Object.fromEntries(host.stored);
      },
    };
  }

  const strapi = await start();
  await strapi.service('users').syncAllUsers();
  return {
    permit,
    strapi,
    start,
    rolesOf: (id: number) => permit.rolesOf(`strapi-${id}`),
    demote: (id: number) =>
      Object.assign(users.find((user) => user.id === id) ?? {}, { role: null }),
    remove: (id: number) =>
      users.splice(
        users.findIndex((user) => user.id === id),
        1,
      ),
    /** The users that are remembered. The other row of the store has to stay. */
    pending: () => {
      expect(entries[0]).toMatchObject({ key: 'plugin_permit-strapi_config' });
      return entries.slice(1).map(({ value }) => JSON.parse(String(value)));
    },
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('after an outage of Permit', () => {
  it('takes a role and a user away that Strapi lost before it restarted', async () => {
    const { permit, strapi, start, rolesOf, demote, remove, pending } = await setup();
    expect(rolesOf(1)).toEqual(['editor']);
    const endOutage = startOutage(permit);
    demote(1);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    remove(2);
    await strapi.emit('afterDelete', USER, { id: 2 });
    await strapi.settle();
    expect(pending()).toEqual([1, 2]);
    strapi.stop();

    endOutage();
    await start();
    expect(rolesOf(1)).toEqual([]);
    expect([...permit.state.users.keys()]).toEqual(['strapi-1']);
    expect(pending()).toEqual([]);
  });

  it('does so when Strapi stopped before Permit answered at all', async () => {
    const { permit, strapi, start, rolesOf, demote } = await setup();
    permit.api.users.get.mockReturnValueOnce(createDeferred<never>().promise);
    demote(1);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    strapi.stop();
    await start();
    expect(rolesOf(1)).toEqual([]);
  });

  it('does so within a minute without a restart, also when it started in the outage', async () => {
    const { permit, strapi, start, rolesOf, demote, pending } = await setup();
    strapi.stop();
    const endOutage = startOutage(permit);
    const next = await start();
    demote(1);
    await next.emit('afterUpdate', USER, { id: 1 });
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(pending()).toEqual([1]);
    expect(rolesOf(1)).toEqual(['editor']);
    endOutage();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rolesOf(1)).toEqual([]);
    expect(pending()).toEqual([]);
  });

  it('syncs the user as they are then', async () => {
    const { permit, strapi, rolesOf, demote } = await setup();
    const endOutage = startOutage(permit);
    const user = demote(1);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await strapi.settle();
    Object.assign(user, { role: WRITER });
    endOutage();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rolesOf(1)).toEqual(['writer']);
  });

  it('keeps one entry for a user, and tries only a few users while Permit is down', async () => {
    const { permit, strapi, pending } = await setup(100);
    const endOutage = startOutage(permit);
    for (let round = 0; round < 3; round += 1) {
      for (let id = 1; id <= 100; id += 1) await strapi.emit('afterUpdate', USER, { id });
      await strapi.settle();
    }
    expect(pending()).toHaveLength(100);
    permit.api.users.get.mockClear();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(permit.api.users.get.mock.calls.length).toBeLessThanOrEqual(5);
    expect(pending()).toHaveLength(100);
    endOutage();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(pending()).toEqual([]);
  });

  it('gets to the others when one user keeps failing', async () => {
    const { permit, strapi, demote, rolesOf, pending } = await setup(20);
    const endOutage = startOutage(permit);
    for (let id = 1; id <= 20; id += 1) {
      demote(id);
      await strapi.emit('afterUpdate', USER, { id });
    }
    await strapi.settle();
    endOutage();
    const read = permit.api.users.get.getMockImplementation();
    permit.api.users.get.mockImplementation(async (key) => {
      if (key === 'strapi-1' || !read) throw permitApiError(500, 'FAILED');
      return read(key);
    });
    await vi.advanceTimersByTimeAsync(3 * MINUTE);
    expect(pending()).toEqual([1]);
    expect(rolesOf(20)).toEqual([]);
  });
});

describe('what is remembered', () => {
  it('forgets a user that Permit has or refuses', async () => {
    const { permit, strapi, pending } = await setup();
    await strapi.emit('afterUpdate', USER, { id: 1 });
    permit.state.users.delete('strapi-2');
    permit.api.users.sync.mockRejectedValue(permitApiError(400, 'BAD_REQUEST'));
    await strapi.emit('afterUpdate', USER, { id: 2 });
    await strapi.settle();
    expect(permit.api.users.sync).toHaveBeenCalled();
    expect(pending()).toEqual([]);
  });

  it('remembers a user whose old role Permit fails to take away', async () => {
    const { permit, strapi, rolesOf, demote, pending } = await setup();
    permit.api.roleAssignments.unassign.mockRejectedValueOnce(permitApiError(500, 'FAILED'));
    demote(1);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await strapi.settle();
    expect(pending()).toEqual([1]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rolesOf(1)).toEqual([]);
  });

  it('takes the old role away and tries again when Permit fails to give the new one', async () => {
    const { permit, strapi, rolesOf, demote, pending } = await setup();
    Object.assign(demote(1), { role: WRITER });
    permit.api.roleAssignments.assign.mockRejectedValueOnce(permitApiError(500, 'FAILED'));
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await strapi.settle();
    expect(rolesOf(1)).toEqual([]);
    expect(pending()).toEqual([1]);
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rolesOf(1)).toEqual(['writer']);
  });

  it('keeps the entries without a connection, and adds none', async () => {
    const { permit, strapi, start, pending } = await setup();
    startOutage(permit);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await strapi.settle();
    strapi.stop();
    const disconnected = await start(null);
    await disconnected.emit('afterUpdate', USER, { id: 2 });
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(pending()).toEqual([1]);
  });

  it('keeps a user whose turn comes when the plugin is not connected any more', async () => {
    const { permit, strapi, pending } = await setup();
    const { getClient } = strapi.service('client');
    let isConnected = true;
    vi.spyOn(strapi.service('client'), 'getClient').mockImplementation(async () =>
      isConnected ? getClient() : null,
    );
    const answer = createDeferred<never>();
    permit.api.users.get.mockReturnValueOnce(answer.promise);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    isConnected = false;
    answer.settle(connectionError('ECONNABORTED'));
    await strapi.settle();
    expect(pending()).toEqual([1]);
  });

  it('keeps what another instance adds while this one syncs the same user', async () => {
    const { permit, strapi, start, rolesOf, demote, pending } = await setup();
    const other = await start();
    // This instance has read the user with the role, and gets its answer after the other failed.
    const answer = createDeferred<Record<string, never>>();
    await permit.api.users.delete('strapi-1');
    permit.api.users.sync.mockReturnValueOnce(answer.promise);
    const { findOne } = strapi.query(USER);
    const old = await findOne({ where: { id: 1 }, populate: ['role'] });
    findOne.mockResolvedValue(old);
    await strapi.emit('afterUpdate', USER, { id: 1 });
    await vi.advanceTimersByTimeAsync(0);
    demote(1);
    permit.api.users.get.mockRejectedValueOnce(connectionError('ECONNABORTED'));
    await other.emit('afterUpdate', USER, { id: 1 });
    await other.settle();
    answer.settle({});
    await strapi.settle();
    expect(pending()).toEqual([1]);
    findOne.mockReset();
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(rolesOf(1)).toEqual([]);
    expect(pending()).toEqual([]);
  });

  it('is harmless when two instances retry the same users', async () => {
    const { permit, strapi, start, rolesOf, demote, remove, pending } = await setup(10);
    await start();
    const endOutage = startOutage(permit);
    for (let id = 1; id <= 10; id += 1) {
      demote(id);
      if (id > 5) remove(id);
      await strapi.emit(id > 5 ? 'afterDelete' : 'afterUpdate', USER, { id });
    }
    await strapi.settle();
    endOutage();
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(pending()).toEqual([]);
    expect(permit.state.users.size).toBe(5);
    expect(rolesOf(1)).toEqual([]);
  });
});

it('stops its timer with Strapi, and does not keep the process alive', async () => {
  const { strapi } = await setup();
  const { findMany } = strapi.query(STORE);
  findMany.mockClear();
  await vi.advanceTimersByTimeAsync(MINUTE);
  expect(findMany).toHaveBeenCalledOnce();
  strapi.stop();
  await vi.advanceTimersByTimeAsync(5 * MINUTE);
  expect(findMany).toHaveBeenCalledOnce();
  vi.useRealTimers();
  const interval = vi.spyOn(globalThis, 'setInterval');
  strapi.service('pendingUsers').startTimer();
  expect(interval.mock.results[0]?.value.hasRef()).toBe(false);
  strapi.stop();
  interval.mockRestore();
});
