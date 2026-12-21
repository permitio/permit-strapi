import { describe, expect, it, vi } from 'vitest';
import plugin from '#server/index';
import type { ControllerContext, Store, Strapi } from '#server/strapi';

const uid = 'api::article.article';
const userUid = 'plugin::users-permissions.user';
const role = { name: 'Editor', type: 'editor' };
const user = { id: 42, username: 'test', email: 'test@example.test', role, region: 'eu' };

function setup(body: ControllerContext['request']['body'] = {}) {
  const data = new Map<string, unknown>();
  const store: Store = {
    get: async ({ key }) => data.get(key),
    set: async ({ key, value }) => {
      data.set(key, value);
    },
    delete: async ({ key }) => {
      data.delete(key);
    },
  };
  const resources = { get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() };
  const resourceInstances = { create: vi.fn(), delete: vi.fn() };
  const resourceRoles = { create: vi.fn(), update: vi.fn() };
  const roles = { get: vi.fn(), create: vi.fn(), update: vi.fn(), delete: vi.fn() };
  const users = {
    sync: vi.fn(),
    delete: vi.fn(),
    getAssignedRoles: vi.fn().mockResolvedValue([{ role: 'old' }]),
    assignRole: vi.fn(),
    unassignRole: vi.fn(),
  };
  const api = { resources, resourceInstances, resourceRoles, roles, users };
  const findMany = vi.fn();
  const findOne = vi.fn();
  const ctx: ControllerContext = {
    request: { body },
    params: { uid },
    badRequest: vi.fn(),
    notFound: vi.fn(),
    body: undefined,
  };
  const strapi = {
    log: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
    store: () => store,
    permit: { api },
    server: { use: vi.fn() },
    db: { query: () => ({ findMany, findOne }), lifecycles: { subscribe: vi.fn() } },
    plugin: () => ({
      service: (key: keyof typeof plugin.services) => plugin.services[key]({ strapi }),
    }),
    contentTypes: {
      [uid]: {
        kind: 'collectionType',
        uid,
        info: { displayName: 'Article', singularName: 'article', pluralName: 'articles' },
        attributes: {
          title: { type: 'string' },
          owner: { type: 'relation' },
          privateValue: { type: 'string', private: true },
        },
      },
      [userUid]: {
        uid: userUid,
        kind: 'collectionType',
        attributes: {
          region: { type: 'string' },
          password: { type: 'password' },
          resetPasswordToken: { type: 'string' },
          internal: { type: 'string', private: true },
        },
      },
    },
  } as unknown as Strapi;
  const config = plugin.controllers.config({ strapi });
  const rebac = plugin.controllers.rebac({ strapi });
  return { strapi, config, rebac, ctx, data, api, findMany, findOne };
}

describe('Strapi registration and configuration', () => {
  it('registers a middleware and leaves an unconfigured host disconnected', async () => {
    const { strapi } = setup();
    strapi.permit = null;
    plugin.register({ strapi });
    await plugin.bootstrap({ strapi });
    expect(strapi.server.use).toHaveBeenCalledWith(expect.any(Function));
    expect(strapi.permit).toBeNull();
  });

  it('maps every declared route to a callable controller action', () => {
    const { strapi } = setup();
    for (const routeGroup of Object.values(plugin.routes)) {
      const { routes } = routeGroup();
      expect(routes.length).toBeGreaterThan(0);
      for (const { handler } of routes) {
        const [controllerName, action] = handler.split('.');
        const controller = plugin.controllers[controllerName as keyof typeof plugin.controllers]({
          strapi,
        });
        expect(controller).toHaveProperty(action ?? '', expect.any(Function));
      }
    }
  });

  it('masks the stored key and clears both storage and client on disconnect', async () => {
    const { config, ctx, data, strapi } = setup();
    await config.getConfig(ctx);
    expect(ctx.body).toEqual({ configured: false });
    data.set('config', { apiKey: 'local-example-key', pdpUrl: 'http://localhost:7766' });
    await config.getConfig(ctx);
    expect(ctx.body).toEqual({
      configured: true,
      apiKey: '********-key',
      pdpUrl: 'http://localhost:7766',
    });
    await config.deleteConfig(ctx);
    expect(data.has('config')).toBe(false);
    expect(strapi.permit).toBeNull();
  });

  it.each([
    { apiKey: '', pdpUrl: 'http://localhost:7766' },
    { apiKey: 'local', pdpUrl: '' },
    { apiKey: 'local', pdpUrl: 'invalid' },
  ])('rejects invalid configuration', async (body) => {
    const { config, ctx, data } = setup(body);
    await config.saveConfig(ctx);
    expect(ctx.badRequest).toHaveBeenCalledOnce();
    expect(data.has('config')).toBe(false);
  });

  it('only advertises public fields for users and content types', async () => {
    const { config, ctx } = setup();
    await config.getUserFields(ctx);
    expect(ctx.body).toEqual({ fields: [{ name: 'region', type: 'string' }] });
    await config.getContentTypeFields(ctx);
    expect(ctx.body).toEqual({
      fields: [
        { name: 'title', type: 'string' },
        { name: 'owner', type: 'relation' },
      ],
    });
    await config.getContentTypes(ctx);
    expect(ctx.body).toEqual({ contentTypes: [{ uid, displayName: 'Article', apiID: 'article' }] });
  });

  it('rejects submitted credential fields and filters old mappings', async () => {
    const { config, ctx, data } = setup({ mappings: ['resetPasswordToken'] });
    await config.saveUserAttributeMappings(ctx);
    expect(ctx.badRequest).toHaveBeenCalledOnce();
    expect(data.size).toBe(0);
    data.set('userAttributeMappings', ['password', 'region', 'internal', 'resetPasswordToken']);
    await config.getUserAttributeMappings(ctx);
    expect(ctx.body).toEqual({ mappings: ['region'] });
    data.set('resourceAttributeMappings', { [uid]: ['title', 'privateValue'] });
    await config.getResourceAttributeMappings(ctx);
    expect(ctx.body).toEqual({ mappings: { [uid]: ['title'] } });
  });

  it.each([null, [], { [uid]: ['privateValue'] }, { [uid]: [false] }, { unknown: ['title'] }])(
    'rejects invalid resource mappings',
    async (mappings) => {
      const { config, ctx, data } = setup({ mappings });
      await config.saveResourceAttributeMappings(ctx);
      expect(ctx.badRequest).toHaveBeenCalledOnce();
      expect(data.size).toBe(0);
    },
  );

  it('syncs the resource schema and maps relations to numeric IDs', async () => {
    const { config, ctx, api } = setup({ mappings: { [uid]: ['title', 'owner'] } });
    await config.saveResourceAttributeMappings(ctx);
    expect(api.resources.update).toHaveBeenCalledWith(
      'article',
      expect.objectContaining({
        attributes: {
          title: { type: 'string', description: 'title (string)' },
          ownerId: { type: 'number', description: 'ownerId (relation)' },
        },
      }),
    );
    ctx.request.body = { mappings: ['region'] };
    await config.saveUserAttributeMappings(ctx);
    await config.getUserAttributeMappings(ctx);
    expect(ctx.body).toEqual({ mappings: ['region'] });
  });

  it('removes newly excluded resources and recreates them when re-enabled', async () => {
    const { config, ctx, api } = setup({ excludedResources: [uid] });
    await config.saveExcludedResources(ctx);
    expect(api.resources.delete).toHaveBeenCalledWith('article');
    await config.getExcludedResources(ctx);
    expect(ctx.body).toEqual({ excludedResources: [uid] });
    ctx.request.body = { excludedResources: [] };
    api.resources.get.mockRejectedValue(new Error('missing'));
    await config.saveExcludedResources(ctx);
    expect(api.resources.create).toHaveBeenCalledWith(expect.objectContaining({ key: 'article' }));
  });

  it('blocks unknown content types from changing the exclusion list', async () => {
    const { config, ctx, data } = setup({ excludedResources: ['api::unknown.unknown'] });
    await config.saveExcludedResources(ctx);
    expect(ctx.badRequest).toHaveBeenCalledOnce();
    expect(data.size).toBe(0);
  });
});

describe('Permit synchronization', () => {
  it('replaces user roles and reports sync errors accurately', async () => {
    const { config, ctx, api, findMany, findOne, data } = setup();
    findMany.mockResolvedValue([user, { ...user, id: 43 }]);
    findOne.mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, id: 43 });
    api.users.sync.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error('offline'));
    data.set('userAttributeMappings', ['region']);
    await config.syncAllUsers(ctx);
    expect(ctx.body).toEqual({ synced: 1, failed: 1, total: 2 });
    expect(api.users.sync).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'strapi-42', attributes: { region: 'eu', strapiId: 42 } }),
    );
    expect(api.users.unassignRole).toHaveBeenCalledWith({
      user: 'strapi-42',
      role: 'old',
      tenant: 'default',
    });
    expect(api.users.assignRole).toHaveBeenCalledExactlyOnceWith({
      user: 'strapi-42',
      role: 'editor',
      tenant: 'default',
    });
  });

  it('skips the public role and synchronizes custom roles', async () => {
    const { strapi, api, findMany } = setup();
    findMany.mockResolvedValue([role, { name: 'Public', type: 'public' }]);
    const service = plugin.services.roles({ strapi });
    await service.syncRolesToPermit();
    expect(api.roles.update).toHaveBeenCalledExactlyOnceWith('editor', { name: 'Editor' });
    api.roles.get.mockRejectedValue(new Error('missing'));
    await service.createOrUpdatePermitRole({ name: 'Guest Writer', type: '' });
    expect(api.roles.create).toHaveBeenCalledWith({ name: 'Guest Writer', key: 'guest-writer' });
    await service.deletePermitRole(role);
    expect(api.roles.delete).toHaveBeenCalledWith('editor');
  });

  it('persists instance configuration and synchronizes roles', async () => {
    const config = { [uid]: { enabled: true, creatorRole: 'owner' } };
    const { rebac, ctx, api } = setup({ config });
    await rebac.saveRebacConfig(ctx);
    await rebac.getRebacConfig(ctx);
    expect(ctx.body).toEqual({ config });
    const roles = [{ key: 'owner', name: 'Owner' }];
    ctx.request.body = { roles };
    await rebac.saveInstanceRoles(ctx);
    expect(api.resourceRoles.create).toHaveBeenCalledWith('article', roles[0]);
    await rebac.getInstanceRoles(ctx);
    expect(ctx.body).toEqual({ roles });
    api.resourceRoles.create.mockRejectedValue(new Error('exists'));
    await rebac.saveInstanceRoles(ctx);
    expect(api.resourceRoles.update).toHaveBeenCalledWith('article', 'owner', { name: 'Owner' });
  });

  it('rejects malformed roles and relationship settings', async () => {
    const { rebac, ctx, data } = setup({
      roles: [{ name: 'missing key' }],
      config: { [uid]: { enabled: 'false' } },
    });
    await rebac.saveInstanceRoles(ctx);
    await rebac.saveRebacConfig(ctx);
    expect(ctx.badRequest).toHaveBeenCalledTimes(2);
    expect(data.size).toBe(0);
  });

  it('counts failures when some resource instances cannot be created', async () => {
    const { rebac, ctx, api, findMany } = setup();
    findMany.mockResolvedValue([{ documentId: 'alpha' }, { documentId: 'beta' }]);
    api.resourceInstances.create
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('offline'));
    await rebac.syncInstances(ctx);
    expect(ctx.body).toEqual({ synced: 1, failed: 1, total: 2 });
    expect(api.resourceInstances.create).toHaveBeenCalledWith({
      key: 'alpha',
      resource: 'article',
      tenant: 'default',
    });
  });
});

it('syncs only protected ReBAC documents on creation and deletion', async () => {
  const { strapi, api, data } = setup();
  const event = { model: { uid }, result: { documentId: 'alpha', id: 7 } };
  interface Listener {
    models?: string[];
    afterCreate(context: typeof event): Promise<void>;
    afterDelete(context: typeof event): Promise<void>;
  }
  const listeners: Listener[] = [];
  strapi.db.lifecycles.subscribe = (listener) => {
    listeners.push(listener as Listener);
  };
  plugin.register({ strapi });
  const documents = listeners.find(({ models }) => !models);
  if (!documents) throw new Error('No document lifecycle hooks registered');
  await documents.afterCreate(event);
  expect(api.resourceInstances.create).not.toHaveBeenCalled();
  data.set('rebacConfig', { [uid]: { enabled: true, creatorRole: 'owner' } });
  await documents.afterCreate(event);
  expect(api.resourceInstances.create).toHaveBeenCalledExactlyOnceWith({
    resource: 'article',
    key: 'alpha',
    tenant: 'default',
  });
  data.set('excludedResources', [uid]);
  await documents.afterDelete(event);
  expect(api.resourceInstances.delete).not.toHaveBeenCalled();
  data.delete('excludedResources');
  await documents.afterDelete(event);
  expect(api.resourceInstances.delete).toHaveBeenCalledExactlyOnceWith('article:alpha');
});
