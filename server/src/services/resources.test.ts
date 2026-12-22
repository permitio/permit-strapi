import { describe, expect, it } from 'vitest';
import type { Strapi } from '#server/strapi';
import { createEnvironment } from '#server/test/environment';
import { ARTICLE, contentType, createHost, type HostOptions } from '#server/test/host';
import { permitApiError } from '#server/test/permit';

const HOMEPAGE = 'api::homepage.homepage';
const POST = 'api::blog.post';
const CORE = ['create', 'delete', 'find', 'findOne', 'update'];

function setup(options: HostOptions = {}) {
  const permit = createEnvironment();
  const host = createHost({ permit, ...options });
  const actions = (key: string) =>
    Object.keys(permit.state.resources.get(key)?.actions ?? {}).toSorted();
  return { permit, host, actions, resources: host.service('resources') };
}

/** Routes with the scopes that Strapi fills in for string handlers. */
function routes(...scopes: string[]): Strapi['apis'] {
  const list = scopes.map((scope) => ({
    method: 'GET',
    path: '/',
    handler: '',
    config: { auth: { scope: [scope] } },
  }));
  const open = { method: 'GET', path: '/', handler: '', config: { auth: false as const } };
  return { any: { routes: { custom: { routes: [...list, open, { ...open, config: {} }] } } } };
}

describe('syncAll', () => {
  it('creates a resource for collection types and single types of the application', async () => {
    const { permit, resources, actions } = setup({
      contentTypes: [
        contentType(HOMEPAGE, {}, { kind: 'singleType' }),
        contentType(POST),
        contentType('plugin::other.thing'),
      ],
    });
    await resources.syncAll();
    expect([...permit.state.resources.keys()].toSorted()).toEqual([
      'article',
      'blog_post',
      'homepage',
    ]);
    expect(actions('article')).toEqual(CORE);
    expect(actions('homepage')).toEqual(['delete', 'find', 'update']);
  });

  it('leaves out excluded types', async () => {
    const { permit, resources } = setup({ stored: { excludedResources: [ARTICLE] } });
    await resources.syncAll();
    await resources.sync(ARTICLE);
    expect(permit.countWrites()).toBe(0);
  });

  it('adds the actions of custom routes', async () => {
    const scopes = [`${ARTICLE}.featured`, `${ARTICLE}.find`, 'api::other.other.secret'];
    const { resources, actions } = setup({ apis: routes(...scopes) });
    await resources.syncAll();
    expect(actions('article')).toEqual([...CORE, 'featured'].toSorted());
  });

  it('logs a custom action that Permit refuses and goes on', async () => {
    const scopes = [`${ARTICLE}.$odd`, `${ARTICLE}.featured`];
    const { host, resources, actions } = setup({ apis: routes(...scopes) });
    await resources.syncAll();
    expect(actions('article')).toContain('featured');
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('article:$odd'));
  });

  it('only adds what is missing and keeps what was added in Permit', async () => {
    const { permit, resources, actions } = setup({
      stored: {
        resourceAttributeMappings: { [ARTICLE]: ['title', 'owner'] },
        rebacInstanceRoles: { [ARTICLE]: [{ key: 'owner', name: 'Owner' }] },
      },
    });
    permit.state.resources.set('article', {
      key: 'article',
      name: 'Old name',
      actions: { approve: { name: 'Approve' }, find: { name: 'Read' } },
      attributes: { title: { type: 'string' }, budget: { type: 'number' } },
      roles: { owner: { name: 'Old owner' }, reviewer: { name: 'Reviewer' } },
    });
    await resources.syncAll();
    expect(actions('article')).toEqual(['approve', ...CORE]);
    expect(permit.state.resources.get('article')).toMatchObject({
      name: 'article',
      actions: { approve: { name: 'Approve' }, find: { name: 'Read' } },
      attributes: {
        title: { type: 'string' },
        budget: { type: 'number' },
        ownerId: { type: 'number' },
      },
      roles: { owner: { name: 'Owner' }, reviewer: { name: 'Reviewer' } },
    });
    const writes = permit.countWrites();
    await resources.syncAll();
    expect(permit.countWrites()).toBe(writes);
  });

  it('warns about an attribute that has another type in Permit and does not change it', async () => {
    const { permit, host, resources } = setup({
      stored: { resourceAttributeMappings: { [ARTICLE]: ['title'] } },
    });
    await resources.syncAll();
    permit.state.resources.set('article', {
      key: 'article',
      name: 'article',
      actions: {},
      attributes: { title: { type: 'number' } },
      roles: {},
    });
    await resources.syncAll();
    expect(host.log.warn).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('article.title'));
    expect(permit.state.resources.get('article')?.attributes).toEqual({
      title: { type: 'number' },
    });
  });

  it('completes a resource that another instance creates at the same time', async () => {
    const { permit, host, resources } = setup({
      stored: { resourceAttributeMappings: { [ARTICLE]: ['title'] } },
    });
    const { create } = permit.api.resources;
    create.mockImplementationOnce(async (resource) => {
      await create(resource);
      throw permitApiError(409, 'DUPLICATE_ENTITY');
    });
    await resources.syncAll();
    expect(permit.state.resources.get('article')?.attributes).toEqual({
      title: { type: 'string' },
    });
    expect(host.log.error).not.toHaveBeenCalled();
  });

  it('logs a type that Permit refuses and syncs the others', async () => {
    const { permit, host, resources } = setup({ contentTypes: [contentType(POST)] });
    permit.api.resources.create.mockRejectedValueOnce(permitApiError(422, 'VALIDATION_ERROR'));
    await resources.syncAll();
    expect([...permit.state.resources.keys()]).toEqual(['blog_post']);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('article'));
  });

  it('logs a type whose key Permit uses for a role, and syncs the others', async () => {
    const { permit, host, resources } = setup({ contentTypes: [contentType(POST)] });
    permit.api.resources.create.mockRejectedValueOnce(permitApiError(409, 'DUPLICATE_ENTITY'));
    await resources.syncAll();
    expect([...permit.state.resources.keys()]).toEqual(['blog_post']);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/Resource article .* for a role/u),
    );
  });

  it.each([401, 500])('stops at a %i, and creates nothing', async (status) => {
    const { permit, resources } = setup();
    permit.api.resources.get.mockRejectedValue(permitApiError(status, 'FAILED'));
    await expect(resources.syncAll()).rejects.toMatchObject({ status });
    expect(permit.api.resources.create).not.toHaveBeenCalled();
  });

  it('does nothing without a connection', async () => {
    const resources = createHost({ permit: null }).service('resources');
    await expect(resources.syncAll()).resolves.toBeUndefined();
    await expect(resources.syncUserAttributes()).resolves.toBeUndefined();
    await expect(resources.reportRenamedKeys()).resolves.toBeUndefined();
  });
});

it('adds the mapped user fields to the user attributes, whether they exist or not', async () => {
  const { permit, host, resources } = setup({
    stored: { userAttributeMappings: ['region', 'role', 'password'] },
  });
  permit.state.userAttributes.set('region', { key: 'region', type: 'string' });
  await resources.syncUserAttributes();
  expect([...permit.state.userAttributes.values()]).toEqual([
    { key: 'region', type: 'string' },
    { key: 'roleId', type: 'number' },
  ]);
  expect(permit.api.userAttributes.create).toHaveBeenCalledOnce();
  expect(host.log.error).not.toHaveBeenCalled();
});

describe('reportRenamedKeys', () => {
  it('warns when Permit still has the resource of the API folder', async () => {
    const { permit, host, resources } = setup({ contentTypes: [contentType(POST)] });
    await permit.api.resources.create({ key: 'blog', name: 'Blog', actions: {} });
    await resources.reportRenamedKeys();
    const [[message] = []] = host.log.warn.mock.calls;
    expect(message).toContain('api::blog.post is "blog_post"');
    expect(message).toContain('old resource blog ');
    expect(message).not.toContain(ARTICLE);
  });

  it('only informs when there is no old resource', async () => {
    const { host, resources } = setup({ contentTypes: [contentType(POST)] });
    await resources.reportRenamedKeys();
    expect(host.log.warn).not.toHaveBeenCalled();
    expect(host.log.info).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('blog_post'));
  });

  it('says nothing when all types are named like their folder', async () => {
    const { permit, host, resources } = setup();
    await resources.reportRenamedKeys();
    expect(host.log.info).not.toHaveBeenCalled();
    expect(permit.api.resources.get).not.toHaveBeenCalled();
  });
});
