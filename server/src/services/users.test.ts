import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Attribute, Entity, Role } from '#server/strapi';
import { createEnvironment } from '#server/test/environment';
import { createHost, type HostOptions, ROLE, USER } from '#server/test/host';
import { connectionError, permitApiError } from '#server/test/permit';

const EDITOR = { id: 1, name: 'Editor', type: 'editor' };
const WRITER = { id: 2, name: 'Writer', type: 'writer' };
const PUBLIC = { id: 3, name: 'Public', type: 'public' };

interface UserRow extends Entity {
  id: number;
  role: (Role & { id: number }) | null;
}

const createUser = (id: number, changes: Record<string, unknown> = {}): UserRow => ({
  id,
  username: `user${id}`,
  email: `user${id}@example.com`,
  password: 'hash',
  role: EDITOR,
  ...changes,
});

function setup(rows: UserRow[], stored: HostOptions['stored'] = {}) {
  const permit = createEnvironment();
  const roles = [EDITOR, WRITER, PUBLIC];
  const host = createHost({ permit, rows: { [USER]: rows, [ROLE]: roles }, stored });
  const inPermit = (id: number) => permit.state.users.get(`strapi-${id}`);
  const change = (id: number, changes: Record<string, unknown>) =>
    Object.assign(rows.find((row) => row.id === id) ?? {}, changes);
  return { permit, host, roles, inPermit, change, users: host.service('users') };
}

type Users = ReturnType<typeof setup>['users'];

describe('syncUser', () => {
  it('creates the user with the mapped attributes and the role', async () => {
    const { permit, users, inPermit } = setup([createUser(1, { region: 'eu' })], {
      userAttributeMappings: ['region'],
    });
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(inPermit(1)).toEqual({
      key: 'strapi-1',
      email: 'user1@example.com',
      first_name: 'user1',
      attributes: { region: 'eu', strapiId: 1 },
    });
    expect(permit.rolesOf('strapi-1')).toEqual(['editor']);
  });

  it('writes nothing when Permit has it all', async () => {
    const { permit, users } = setup([createUser(1)]);
    await users.syncUser(1);
    const writes = permit.countWrites();
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(permit.countWrites()).toBe(writes);
  });

  it('keeps what was added in Permit and takes back what Strapi owns', async () => {
    const { permit, users, inPermit, change } = setup([createUser(1, { region: 'eu' })], {
      userAttributeMappings: ['region'],
    });
    await users.syncUser(1);
    const attributes = {
      region: 'eu',
      strapiId: 1,
      clearance: 'high',
      // What 1.0.1 could send.
      password: 'hash',
      resetPasswordToken: 'token',
      role: { id: 1, name: 'Editor' },
      roleId: 1,
    };
    Object.assign(inPermit(1) ?? {}, { attributes });
    permit.state.roles.set('auditor', { key: 'auditor', name: 'Auditor' });
    await permit.api.roleAssignments.assign({
      user: 'strapi-1',
      role: 'auditor',
      tenant: 'default',
    });
    change(1, { region: null });
    await users.syncUser(1);
    expect(inPermit(1)?.attributes).toEqual({ clearance: 'high', strapiId: 1 });
    expect(permit.rolesOf('strapi-1')).toEqual(['auditor', 'editor']);
  });

  it.each([
    ['one user', (users: Users) => users.syncUser(1)],
    ['all users', (users: Users) => users.syncAllUsers()],
  ])('clears what is named like any user field, mapped or not, for %s', async (_name, sync) => {
    const { host, users, inPermit } = setup([createUser(1)]);
    const editors: Attribute = { type: 'relation', relation: 'manyToMany', target: USER };
    Object.assign(host.strapi.contentTypes[USER]?.attributes ?? {}, { editors });
    await users.syncUser(1);
    const attributes = {
      clearance: 'high',
      password: 'hash',
      resetPasswordToken: 'token',
      editors: [{ id: 2, username: 'other', password: 'hash' }],
      editorsIds: [2],
      strapiId: 1,
    };
    Object.assign(inPermit(1) ?? {}, { attributes });
    await sync(users);
    expect(inPermit(1)?.attributes).toEqual({ clearance: 'high', strapiId: 1 });
  });

  it('sends a mapped relation as the ID of the related entry', async () => {
    const { users, inPermit } = setup([createUser(1, { region: 'eu' })], {
      userAttributeMappings: ['region', 'role'],
    });
    await users.syncUser(1);
    expect(inPermit(1)?.attributes).toEqual({ region: 'eu', roleId: 1, strapiId: 1 });
  });

  it('gives the new role before it takes the old one', async () => {
    const { permit, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    change(1, { role: WRITER });
    await users.syncUser(1);
    expect(permit.rolesOf('strapi-1')).toEqual(['writer']);
    const { assign, unassign } = permit.api.roleAssignments;
    expect(assign.mock.invocationCallOrder.at(-1)).toBeLessThan(
      unassign.mock.invocationCallOrder[0] ?? 0,
    );
  });

  it.each([
    ['Public', PUBLIC],
    ['no role', null],
  ])('takes the Strapi role away for %s', async (_name, role) => {
    const { permit, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    change(1, { role });
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(permit.rolesOf('strapi-1')).toEqual([]);
  });

  it('leaves roles in other tenants alone', async () => {
    const { permit, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    permit.state.assignments.push({ user: 'strapi-1', role: 'editor', tenant: 'other' });
    change(1, { role: null });
    await users.syncUser(1);
    expect(permit.state.assignments).toEqual([
      { user: 'strapi-1', role: 'editor', tenant: 'other' },
    ]);
  });

  it('gives the role in the default tenant to a user who only has it in another one', async () => {
    const { permit, users } = setup([createUser(1)]);
    await users.syncUser(1);
    permit.state.assignments = [{ user: 'strapi-1', role: 'editor', tenant: 'other' }];
    await users.syncUser(1);
    expect(permit.rolesOf('strapi-1')).toEqual(['editor']);
  });

  it('syncs a user without the email address that Permit refuses', async () => {
    const { permit, host, users, inPermit, change } = setup([createUser(1)]);
    await users.syncUser(1);
    change(1, { email: 'user@localhost', role: WRITER });
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(inPermit(1)?.email).toBeNull();
    expect(permit.rolesOf('strapi-1')).toEqual(['writer']);
    expect(host.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('strapi-1'));
    expect(host.log.warn).not.toHaveBeenCalledWith(expect.stringContaining('localhost'));
  });

  it('syncs a role that is not in Permit yet', async () => {
    const { permit, users } = setup([createUser(1)]);
    await users.syncUser(1);
    expect(permit.state.roles.has('editor')).toBe(true);
  });

  it('does not send a refused user without an email address again', async () => {
    const { permit, users } = setup([createUser(1, { email: null })]);
    permit.api.users.sync.mockRejectedValue(permitApiError(422, 'VALIDATION_ERROR'));
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(permit.api.users.sync).toHaveBeenCalledOnce();
  });

  it('takes the old role away even when Permit refuses the rest', async () => {
    const { permit, host, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    change(1, { username: 'new', role: WRITER });
    permit.api.users.sync.mockRejectedValue(permitApiError(422, 'VALIDATION_ERROR'));
    permit.api.roleAssignments.assign.mockRejectedValue(permitApiError(422, 'VALIDATION_ERROR'));
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(permit.rolesOf('strapi-1')).toEqual([]);
    expect(host.log.error).toHaveBeenCalledWith(expect.stringMatching(/user .*role writer/u));
  });

  it('takes the old role away even when Permit fails on the user itself', async () => {
    const { permit, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    // The answer to a name that Permit cannot store, such as one with a NUL character.
    permit.api.users.sync.mockRejectedValue(permitApiError(500, 'UNEXPECTED_ERROR'));
    change(1, { username: 'a\u0000b', role: PUBLIC });
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(permit.rolesOf('strapi-1')).toEqual([]);
  });

  it('syncs the role when a mapped field cannot be used', async () => {
    const { permit, host, users } = setup([createUser(1, { region: 7 })], {
      userAttributeMappings: ['region'],
    });
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(permit.rolesOf('strapi-1')).toEqual(['editor']);
    expect(host.log.error).toHaveBeenCalledWith(expect.stringContaining('attributes (TypeError)'));
  });

  it('reports a role whose type cannot be a key and takes the old one away', async () => {
    const { permit, host, users, change } = setup([createUser(1)]);
    await users.syncUser(1);
    change(1, { role: { id: 9, name: 'Redaktör', type: 'redaktör' } });
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(permit.rolesOf('strapi-1')).toEqual([]);
    expect(host.log.error).toHaveBeenCalledWith(expect.stringContaining('role'));
  });

  it('removes a user that Strapi has deleted, and accepts that it is gone', async () => {
    const rows = [createUser(1)];
    const { permit, users, inPermit } = setup(rows);
    await users.syncUser(1);
    rows.pop();
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(inPermit(1)).toBeUndefined();
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(permit.api.users.delete).toHaveBeenCalledTimes(2);
  });

  it('ends with the last saved state when a user is saved many times at once', async () => {
    const { permit, users, inPermit, change } = setup([createUser(1)]);
    const runs = [];
    for (const [index, role] of [WRITER, EDITOR, PUBLIC, WRITER].entries()) {
      change(1, { username: `name${index}`, role });
      runs.push(users.syncUser(1));
      await Promise.resolve();
    }
    await Promise.all(runs);
    expect(inPermit(1)?.first_name).toBe('name3');
    expect(permit.rolesOf('strapi-1')).toEqual(['writer']);
  });

  it('syncs again when the user changes meanwhile on another instance', async () => {
    const { permit, users, inPermit, change } = setup([createUser(1)]);
    const { sync } = permit.api.users;
    sync.mockImplementationOnce(async (user) => {
      change(1, { username: 'newer', role: WRITER });
      return sync(user);
    });
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(inPermit(1)?.first_name).toBe('newer');
    expect(permit.rolesOf('strapi-1')).toEqual(['writer']);
  });

  it('takes back a role that Strapi deletes while the user gets it', async () => {
    const { permit, host, roles, users, change } = setup([createUser(1, { role: WRITER })]);
    const { assign } = permit.api.roleAssignments;
    const accept = assign.getMockImplementation();
    assign.mockImplementationOnce(async (row) => {
      // Nobody has the role in Permit yet, so the role sync forgets it.
      change(1, { role: PUBLIC });
      roles.splice(roles.indexOf(WRITER), 1);
      await host.service('roles').syncAll();
      return accept?.(row) ?? {};
    });
    await host.service('roles').syncAll();
    await expect(users.syncUser(1)).resolves.toBe(true);
    expect(host.stored.get('syncedRoles')).toEqual(['editor']);
    expect(permit.rolesOf('strapi-1')).toEqual([]);
  });

  it('gives up on a user that never stops changing', async () => {
    const { permit, host, users, change } = setup([createUser(1)]);
    let count = 0;
    permit.api.users.get.mockImplementation(async () => {
      count += 1;
      change(1, { username: `name${count}` });
      throw permitApiError(404, 'NOT_FOUND');
    });
    await expect(users.syncUser(1)).resolves.toBe(false);
    expect(host.log.error).toHaveBeenCalledWith(expect.stringContaining('kept changing'));
  });

  it('rejects when Permit fails, and does not take that for a missing user', async () => {
    const { permit, users } = setup([createUser(1)]);
    permit.api.users.get.mockRejectedValue(permitApiError(500, 'FAILED'));
    await expect(users.syncUser(1)).rejects.toMatchObject({ status: 500 });
    expect(permit.countWrites()).toBe(0);
  });

  it('does nothing without a connection', async () => {
    const host = createHost({ permit: null, rows: { [USER]: [createUser(1)] } });
    await expect(host.service('users').syncUser(1)).resolves.toBe(false);
  });
});

const many = (count: number, changes = {}) =>
  Array.from({ length: count }, (_, index) => createUser(index + 1, changes));

describe('syncAllUsers', () => {
  it('syncs every user in bulk, and has nothing to write the second time', async () => {
    const { permit, users } = setup(many(1200));
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 1200, failed: 0, total: 1200 });
    expect(permit.state.users.size).toBe(1200);
    expect(permit.rolesOf('strapi-1200')).toEqual(['editor']);
    expect(permit.api.users.bulkUserCreate).toHaveBeenCalledTimes(3);
    expect(permit.api.users.sync).not.toHaveBeenCalled();
    const writes = permit.countWrites();
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 1200, failed: 0, total: 1200 });
    expect(permit.countWrites()).toBe(writes);
  });

  it('syncs no users without an empty bulk call', async () => {
    const { permit, users } = setup([]);
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 0, failed: 0, total: 0 });
    expect(permit.api.users.bulkUserCreate).not.toHaveBeenCalled();
    expect(permit.api.roleAssignments.bulkAssign).not.toHaveBeenCalled();
  });

  it('updates changed users in bulk and keeps what was added in Permit', async () => {
    const { permit, users, inPermit, change } = setup(many(3));
    await users.syncAllUsers();
    Object.assign(inPermit(2)?.attributes ?? {}, { clearance: 'high', password: 'hash' });
    permit.state.roles.set('auditor', { key: 'auditor', name: 'Auditor' });
    permit.state.assignments.push({ user: 'strapi-2', role: 'auditor', tenant: 'default' });
    change(2, { username: 'renamed', role: WRITER });
    change(3, { role: PUBLIC });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 3, failed: 0, total: 3 });
    expect(inPermit(2)).toMatchObject({
      first_name: 'renamed',
      attributes: { clearance: 'high', strapiId: 2 },
    });
    expect(inPermit(2)?.attributes).not.toHaveProperty('password');
    expect(permit.rolesOf('strapi-2')).toEqual(['auditor', 'writer']);
    expect(permit.rolesOf('strapi-3')).toEqual([]);
  });

  it('leaves out the email addresses that Permit refuses, still in bulk', async () => {
    const { permit, users, inPermit, change } = setup(many(4));
    change(2, { email: 'user@localhost' });
    change(4, { email: 'user@localhost' });
    const result = { synced: 4, failed: 0, total: 4 };
    await expect(users.syncAllUsers()).resolves.toEqual(result);
    expect([inPermit(1)?.email, inPermit(2)?.email]).toEqual(['user1@example.com', null]);
    change(1, { email: 'other@localhost' });
    await expect(users.syncAllUsers()).resolves.toEqual(result);
    expect(inPermit(1)?.email).toBeNull();
    expect(permit.rolesOf('strapi-4')).toEqual(['editor']);
    expect(permit.api.users.sync).not.toHaveBeenCalled();
  });

  it('syncs a page one by one when Permit refuses one of its users', async () => {
    const { permit, host, users, inPermit } = setup(many(5));
    const { sync } = permit.api.users;
    permit.api.users.bulkUserCreate.mockRejectedValue(permitApiError(422, 'VALIDATION_ERROR'));
    const accept = sync.getMockImplementation();
    sync.mockImplementation(async (user) => {
      if (user.key === 'strapi-3') throw permitApiError(422, 'VALIDATION_ERROR');
      return accept?.(user) ?? {};
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 4, failed: 1, total: 5 });
    expect(inPermit(5)).toBeDefined();
    expect(host.log.error).toHaveBeenCalledWith(expect.stringContaining('strapi-3'));
  });

  it('counts a user with an unusable field as failed and syncs their role', async () => {
    const { permit, users } = setup([...many(2), createUser(3, { region: 7 })], {
      userAttributeMappings: ['region'],
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 2, failed: 1, total: 3 });
    expect(permit.rolesOf('strapi-3')).toEqual(['editor']);
  });

  it('counts the rest as failed when Permit stops answering', async () => {
    const { permit, host, users } = setup(many(1200));
    const create = permit.api.users.bulkUserCreate;
    const accept = create.getMockImplementation();
    create
      .mockImplementationOnce(async (batch) => accept?.(batch) ?? {})
      .mockRejectedValue(new Error('offline'));
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 500, failed: 700, total: 1200 });
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('stopped'));
  });

  describe('when Permit does not answer in time', () => {
    const timeout = connectionError('ECONNABORTED');
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('tries each step again and counts every user once', async () => {
      const { permit, host, users } = setup(many(1200));
      const { bulkUserCreate, list, get } = permit.api.users;
      permit.api.roles.get.mockRejectedValueOnce(timeout);
      list.mockRejectedValueOnce(timeout);
      permit.api.roleAssignments.bulkAssign.mockRejectedValueOnce(timeout);
      get.mockRejectedValueOnce(timeout);
      const accept = bulkUserCreate.getMockImplementation();
      // The second page is there when its call times out, so sending it again gives a 409.
      bulkUserCreate
        .mockImplementationOnce(async (batch) => accept?.(batch) ?? {})
        .mockImplementationOnce(async (batch) => {
          await accept?.(batch);
          throw timeout;
        });
      const result = users.syncAllUsers();
      await vi.runAllTimersAsync();
      await expect(result).resolves.toEqual({ synced: 1200, failed: 0, total: 1200 });
      expect(host.log.error).not.toHaveBeenCalled();
      expect(permit.state.assignments).toHaveLength(1200);
    });

    it('stops with the right counts when it stays that way', async () => {
      const { permit, host, users } = setup(many(1200));
      const { bulkUserCreate } = permit.api.users;
      const accept = bulkUserCreate.getMockImplementation();
      bulkUserCreate
        .mockImplementationOnce(async (batch) => accept?.(batch) ?? {})
        .mockRejectedValue(timeout);
      const result = users.syncAllUsers();
      await vi.runAllTimersAsync();
      await expect(result).resolves.toEqual({ synced: 500, failed: 700, total: 1200 });
      expect(bulkUserCreate).toHaveBeenCalledTimes(5);
      expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('stopped'));
    });
  });

  it('corrects users that are saved or deleted during the sync', async () => {
    const rows = many(3);
    const { permit, users, inPermit, change } = setup(rows);
    const { bulkUserCreate } = permit.api.users;
    const accept = bulkUserCreate.getMockImplementation();
    bulkUserCreate.mockImplementationOnce(async (batch) => {
      change(1, { role: PUBLIC, username: 'newer' });
      rows.pop();
      return accept?.(batch) ?? {};
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 3, failed: 0, total: 3 });
    expect(inPermit(1)?.first_name).toBe('newer');
    expect(permit.rolesOf('strapi-1')).toEqual([]);
    expect(inPermit(3)).toBeUndefined();
  });

  it('takes back a role that Strapi deletes during the sync', async () => {
    const { permit, host, roles, users, change } = setup([createUser(1, { role: WRITER })]);
    const { bulkAssign } = permit.api.roleAssignments;
    const accept = bulkAssign.getMockImplementation();
    bulkAssign.mockImplementationOnce(async (rows) => {
      change(1, { role: PUBLIC });
      roles.splice(roles.indexOf(WRITER), 1);
      await host.service('roles').syncAll();
      await users.syncUser(1);
      return accept?.(rows) ?? {};
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 1, failed: 0, total: 1 });
    expect(permit.rolesOf('strapi-1')).toEqual([]);
  });

  it('syncs the others when Permit fails on one user', async () => {
    const { permit, users } = setup([...many(2), createUser(3, { username: 'a\u0000b' })]);
    const { sync, bulkUserCreate } = permit.api.users;
    const accept = sync.getMockImplementation();
    bulkUserCreate.mockRejectedValue(permitApiError(500, 'UNEXPECTED_ERROR'));
    sync.mockImplementation(async (user) => {
      if (user.key === 'strapi-3') throw permitApiError(500, 'UNEXPECTED_ERROR');
      return accept?.(user) ?? {};
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 2, failed: 1, total: 3 });
    expect(permit.rolesOf('strapi-2')).toEqual(['editor']);
  });

  it('sends nothing more once the connection has changed', async () => {
    const { permit, host, users } = setup(many(1200));
    const { bulkUserCreate } = permit.api.users;
    const accept = bulkUserCreate.getMockImplementation();
    bulkUserCreate.mockImplementationOnce(async (batch) => {
      host.service('client').getClient = async () => null;
      return accept?.(batch) ?? {};
    });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 500, failed: 700, total: 1200 });
    expect(bulkUserCreate).toHaveBeenCalledOnce();
  });

  it('never wipes a user that the list of Permit users has missed', async () => {
    const { permit, users, inPermit } = setup(many(2));
    await users.syncAllUsers();
    Object.assign(inPermit(1)?.attributes ?? {}, { clearance: 'high' });
    permit.api.users.list.mockResolvedValueOnce({ data: [], total_count: 0 });
    await expect(users.syncAllUsers()).resolves.toEqual({ synced: 2, failed: 0, total: 2 });
    expect(inPermit(1)?.attributes).toEqual({ clearance: 'high', strapiId: 1 });
  });

  it('joins a sync that is already running', async () => {
    const { permit, users } = setup(many(2));
    const results = await Promise.all([users.syncAllUsers(), users.syncAllUsers()]);
    expect(results[0]).toBe(results[1]);
    expect(permit.api.users.bulkUserCreate).toHaveBeenCalledOnce();
  });

  it('rejects without a connection', async () => {
    const host = createHost({ permit: null });
    await expect(host.service('users').syncAllUsers()).rejects.toThrow('not connected');
  });
});
