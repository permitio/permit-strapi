import { describe, expect, it } from 'vitest';
import register from '#server/register';
import type { Entity } from '#server/strapi';
import { createDeferred } from '#server/test/deferred';
import { createEnvironment } from '#server/test/environment';
import { ARTICLE, contentType, createHost, ROLE, USER } from '#server/test/host';

const HOMEPAGE = 'api::homepage.homepage';
const EDITOR = { id: 1, name: 'Editor', type: 'editor' };
const JANE = { id: 1, username: 'jane', email: 'jane@example.com', role: EDITOR };

function setup(rows: Record<string, Entity[]> = {}) {
  const permit = createEnvironment();
  const host = createHost({
    permit,
    rows,
    contentTypes: [contentType(HOMEPAGE, {}, { kind: 'singleType' })],
    stored: {
      rebacConfig: {
        [ARTICLE]: { enabled: true, creatorRole: 'owner' },
        [HOMEPAGE]: { enabled: true, creatorRole: 'owner' },
        [USER]: { enabled: true, creatorRole: 'owner' },
      },
    },
  });
  for (const key of ['article', 'homepage']) {
    const empty = { actions: {}, attributes: {}, roles: {} };
    permit.state.resources.set(key, { key, name: key, ...empty });
  }
  register({ strapi: host.strapi });
  return { permit, host };
}

describe('user and role hooks', () => {
  it('syncs a user and a role after each change', async () => {
    const rows: Record<string, Entity[]> = { [USER]: [JANE], [ROLE]: [EDITOR] };
    const { permit, host } = setup(rows);
    await host.emit('afterCreate', ROLE, { id: 1 });
    await host.emit('afterCreate', USER, { id: 1 });
    await host.settle();
    expect(permit.rolesOf('strapi-1')).toEqual(['editor']);
    rows[USER] = [];
    host.query(USER).findOne.mockResolvedValue(null);
    await host.emit('afterDelete', USER, { id: 1 });
    await host.settle();
    expect(permit.state.users.size).toBe(0);
  });

  it.each([
    [['username'], ['id', 'username']],
    ['username', ['id', 'username']],
    [['id'], ['id']],
    [undefined, undefined],
  ])('gets the ID of a user from a write that selects %j', async (select, expected) => {
    const { host } = setup();
    const params = { where: { username: 'jane' }, ...(select && { select }) };
    const hooks = host.registered.lifecycles.find(({ models }) => models?.includes(USER));
    for (const hook of [hooks?.beforeCreate, hooks?.beforeUpdate]) {
      const event = { params: { ...params } };
      hook?.(event);
      expect(event.params).toEqual({ ...params, ...(expected && { select: expected }) });
    }
  });

  it('sends nothing for a write that is rolled back', async () => {
    const { permit, host } = setup({ [USER]: [JANE], [ROLE]: [EDITOR] });
    const write = host.transaction(async () => {
      await host.emit('afterUpdate', USER, { id: 1 });
      await host.emit('afterUpdate', ROLE, { id: 1 });
      throw new Error('rolled back');
    });
    await expect(write).rejects.toThrow('rolled back');
    await host.settle();
    expect(permit.countWrites()).toBe(0);
  });

  it('waits for the commit, and the write does not wait for Permit', async () => {
    const { permit, host } = setup({ [USER]: [JANE], [ROLE]: [EDITOR] });
    const { promise, settle } = createDeferred<null>();
    const { get } = permit.api.users;
    const answer = get.getMockImplementation();
    get.mockImplementation(async (key) => {
      await promise;
      if (!answer) throw new Error('The fake has no answer');
      return answer(key);
    });
    await host.transaction(async () => {
      await host.emit('afterUpdate', USER, { id: 1 });
      expect(get).not.toHaveBeenCalled();
    });
    settle(null);
    await host.settle();
    expect(permit.state.users.has('strapi-1')).toBe(true);
  });

  it('logs a failure of Permit, of the settings and of the database, and never throws', async () => {
    const { permit, host } = setup({ [USER]: [JANE] });
    permit.api.users.get.mockRejectedValue(new Error('offline'));
    await host.emit('afterUpdate', USER, { id: 1 });
    await host.settle();
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('User 1 not'));
    host.store.get.mockRejectedValue(new Error('no database'));
    await host.emit('afterUpdate', ROLE, { id: 1 });
    await host.settle();
    expect(host.log.error).toHaveBeenCalledTimes(2);
    host.strapi.db.transaction = async () => {
      throw new Error('no connection');
    };
    await host.emit('afterUpdate', USER, { id: 1 });
    expect(host.log.error).toHaveBeenCalledTimes(3);
  });
});

describe('document hooks', () => {
  it.each([
    ['create', { documentId: 'a' }],
    ['clone', { documentId: 'a', entries: [{ id: 1 }] }],
  ])('creates the instance after %s and returns the result', async (action, result) => {
    const { permit, host } = setup({ [ARTICLE]: [{ id: 1, documentId: 'a' }] });
    await expect(host.runDocument(ARTICLE, action, async () => result)).resolves.toBe(result);
    await host.settle();
    expect([...permit.state.instances.keys()]).toEqual(['article:a']);
  });

  it('deletes the instance with the last row, and keeps it while a locale is left', async () => {
    const rows = [{ id: 1, documentId: 'a' }];
    const { permit, host } = setup({ [ARTICLE]: rows });
    const instance = { resource: 'article', key: 'a', tenant: 'default' };
    permit.state.instances.set('article:a', instance);
    const result = { documentId: 'a', entries: [{ id: 2 }] };
    await host.runDocument(ARTICLE, 'delete', async () => result);
    await host.settle();
    expect(permit.state.instances.size).toBe(1);
    rows.pop();
    await host.runDocument(ARTICLE, 'delete', async () => result);
    await host.settle();
    expect(permit.state.instances.size).toBe(0);
  });

  it.each([
    [ARTICLE, 'publish', { documentId: 'a', entries: [{ id: 1 }] }],
    [ARTICLE, 'unpublish', { documentId: 'a', entries: [{ id: 1 }] }],
    [ARTICLE, 'update', { documentId: 'a' }],
    [ARTICLE, 'findMany', [{ documentId: 'a' }]],
    [ARTICLE, 'delete', { documentId: 'a', entries: [] }],
    [ARTICLE, 'create', null],
    [HOMEPAGE, 'create', { documentId: 'a' }],
    [USER, 'create', { documentId: 'a' }],
  ])('sends nothing for %s %s', async (uid, action, result) => {
    const { permit, host } = setup({ [uid]: [{ id: 1, documentId: 'a' }] });
    await expect(host.runDocument(uid, action, async () => result)).resolves.toBe(result);
    await host.settle();
    expect(permit.countWrites()).toBe(0);
  });

  it('sends nothing for a failed or rolled back write', async () => {
    const { permit, host } = setup({ [ARTICLE]: [{ id: 1, documentId: 'a' }] });
    const failed = host.runDocument(ARTICLE, 'create', async () => {
      throw new Error('invalid');
    });
    await expect(failed).rejects.toThrow('invalid');
    const rolledBack = host.transaction(async () => {
      await host.runDocument(ARTICLE, 'create', async () => ({ documentId: 'a' }));
      throw new Error('rolled back');
    });
    await expect(rolledBack).rejects.toThrow('rolled back');
    await host.settle();
    expect(permit.countWrites()).toBe(0);
  });
});
