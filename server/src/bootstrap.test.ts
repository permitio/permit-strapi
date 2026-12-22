import { expect, it, vi } from 'vitest';
import bootstrap from '#server/bootstrap';
import { createEnvironment } from '#server/test/environment';
import { contentType, createHost, ROLE } from '#server/test/host';

const rows = { [ROLE]: [{ id: 1, name: 'Editor', type: 'editor' }] };

it('registers the permission, and syncs resources, user attributes and roles', async () => {
  const permit = createEnvironment();
  const host = createHost({
    permit,
    rows,
    contentTypes: [contentType('api::blog.post')],
    stored: { userAttributeMappings: ['region'] },
  });
  await bootstrap({ strapi: host.strapi });
  expect(host.registered.permissions).toEqual([
    {
      section: 'plugins',
      pluginName: 'permit-strapi',
      uid: 'settings',
      displayName: 'Manage Permit settings',
    },
  ]);
  await vi.waitFor(() => {
    expect(host.log.info).toHaveBeenCalledWith(expect.stringContaining('blog_post'));
  });
  expect([...permit.state.resources.keys()].toSorted()).toEqual(['article', 'blog_post']);
  expect([...permit.state.userAttributes.keys()]).toEqual(['region']);
  expect([...permit.state.roles.keys()]).toEqual(['editor']);
});

it('does not wait for Permit', async () => {
  const permit = createEnvironment();
  permit.api.resources.get.mockReturnValue(new Promise(() => {}));
  const { strapi } = createHost({ permit, rows });
  await expect(bootstrap({ strapi })).resolves.toBeUndefined();
});

it('starts and logs one line when Permit is down', async () => {
  const permit = createEnvironment();
  permit.api.resources.get.mockRejectedValue(new Error('offline'));
  const host = createHost({ permit, rows, contentTypes: [contentType('api::blog.post')] });
  await bootstrap({ strapi: host.strapi });
  await vi.waitFor(() => {
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Could not'));
  });
});

it('remembers the roles of Strapi when Permit is down at the start', async () => {
  const permit = createEnvironment();
  for (const { get } of [permit.api.resources, permit.api.roles]) {
    get.mockRejectedValue(new Error('offline'));
  }
  const roles = [{ id: 1, name: 'Editor', type: 'editor' }];
  const host = createHost({ permit, rows: { [ROLE]: roles } });
  await bootstrap({ strapi: host.strapi });
  await vi.waitFor(() => {
    expect(host.log.error).toHaveBeenCalledOnce();
  });
  roles.pop();
  const keys = await host.service('roles').getStrapiKeys();
  expect([...keys]).toEqual(['editor']);
});

it('starts when only the check for old resources fails', async () => {
  const permit = createEnvironment();
  const get = permit.api.resources.get.getMockImplementation();
  permit.api.resources.get.mockImplementation(async (key) => {
    if (key === 'blog' || !get) throw new Error('offline');
    return get(key);
  });
  const host = createHost({ permit, rows, contentTypes: [contentType('api::blog.post')] });
  await bootstrap({ strapi: host.strapi });
  await vi.waitFor(() => {
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('keys'));
  });
});

it('starts with unreadable settings, and without a connection', async () => {
  const broken = createHost({ permit: 'real', stored: { excludedResources: 'broken' } });
  await bootstrap({ strapi: broken.strapi });
  await vi.waitFor(() => {
    expect(broken.log.error).toHaveBeenCalledOnce();
  });
  const disconnected = createHost({ permit: null, rows });
  await bootstrap({ strapi: disconnected.strapi });
  expect(disconnected.log.error).not.toHaveBeenCalled();
});
