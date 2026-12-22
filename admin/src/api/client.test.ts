import { expect, it, vi } from 'vitest';
import { createPermitApi, type PermitApi } from '#admin/api/client';

const uid = 'api::article.article';
const encoded = 'api%3A%3Aarticle.article';

function setup(data: unknown = {}) {
  const client = {
    get: vi.fn().mockResolvedValue({ data }),
    post: vi.fn().mockResolvedValue({ data }),
    del: vi.fn().mockResolvedValue({}),
  };
  return { client, api: createPermitApi(client) };
}

it.each<[string, unknown, (api: PermitApi) => Promise<unknown>, unknown]>([
  ['config', { configured: false }, (api) => api.getConnection(), { configured: false }],
  ['content-types', { contentTypes: [1] }, (api) => api.getContentTypes(), [1]],
  ['excluded-resources', { excludedResources: [uid] }, (api) => api.getExcludedTypes(), [uid]],
  ['user-fields', { fields: [1] }, (api) => api.getUserFields(), [1]],
  ['user-attribute-mappings', { mappings: ['a'] }, (api) => api.getUserMappings(), ['a']],
  [`content-type-fields/${encoded}`, { fields: [1] }, (api) => api.getContentTypeFields(uid), [1]],
  ['resource-attribute-mappings', { mappings: {} }, (api) => api.getResourceMappings(), {}],
  ['rebac-config', { config: {} }, (api) => api.getRebacConfig(), {}],
  [`instance-roles/${encoded}`, { roles: [1] }, (api) => api.getInstanceRoles(uid), [1]],
])('reads %s', async (route, data, read, expected) => {
  const { client, api } = setup(data);
  await expect(read(api)).resolves.toEqual(expected);
  expect(client.get).toHaveBeenCalledExactlyOnceWith(`/permit-strapi/${route}`);
});

const input = { apiKey: 'key', pdpUrl: 'http://localhost:7766' };
const roles = [{ key: 'owner', name: 'Owner' }];

it.each<[string, (api: PermitApi) => Promise<unknown>, unknown]>([
  ['config', (api) => api.connect(input), input],
  ['excluded-resources', (api) => api.saveExcludedTypes([uid]), { excludedResources: [uid] }],
  ['user-attribute-mappings', (api) => api.saveUserMappings(['a']), { mappings: ['a'] }],
  ['resource-attribute-mappings', (api) => api.saveResourceMappings({}), { mappings: {} }],
  ['rebac-config', (api) => api.saveRebacConfig({}), { config: {} }],
  [`instance-roles/${encoded}`, (api) => api.saveInstanceRoles(uid, roles), { roles }],
  ['sync-users', (api) => api.syncUsers(), {}],
  [`sync-instances/${encoded}`, (api) => api.syncInstances(uid), {}],
])('writes %s', async (route, write, body) => {
  const { client, api } = setup();
  await write(api);
  expect(client.post).toHaveBeenCalledExactlyOnceWith(`/permit-strapi/${route}`, body);
});

it('disconnects with DELETE', async () => {
  const { client, api } = setup();
  await api.disconnect();
  expect(client.del).toHaveBeenCalledExactlyOnceWith('/permit-strapi/config');
});
