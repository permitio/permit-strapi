import { describe, expect, it } from 'vitest';
import { createEnvironment } from '#server/test/environment';
import { createHost, ROLE } from '#server/test/host';
import { permitApiError } from '#server/test/permit';

const EDITOR = { id: 1, name: 'Editor', type: 'editor' };
const PUBLIC = { id: 2, name: 'Public', type: 'public' };

function setup(rows: { id: number; name: string; type: string }[], stored = {}) {
  const permit = createEnvironment();
  const host = createHost({ permit, rows: { [ROLE]: rows }, stored });
  return { permit, host, roles: host.service('roles') };
}

describe('syncAll', () => {
  it('creates missing roles, except Public', async () => {
    const { permit, roles } = setup([EDITOR, PUBLIC, { id: 3, name: 'Guest Writer!', type: '' }]);
    await roles.syncAll();
    expect([...permit.state.roles.values()]).toEqual([
      { key: 'editor', name: 'Editor' },
      { key: 'guest-writer-', name: 'Guest Writer!' },
    ]);
  });

  it('updates a changed name and writes nothing when all is the same', async () => {
    const { permit, roles } = setup([EDITOR]);
    permit.state.roles.set('editor', { key: 'editor', name: 'Old name' });
    await roles.syncAll();
    expect(permit.state.roles.get('editor')?.name).toBe('Editor');
    expect(permit.api.roles.update).toHaveBeenCalledExactlyOnceWith('editor', { name: 'Editor' });
    const writes = permit.countWrites();
    await roles.syncAll();
    expect(permit.countWrites()).toBe(writes);
  });

  it('accepts that another instance creates the role first', async () => {
    const { permit, host, roles } = setup([EDITOR]);
    permit.api.roles.create.mockImplementationOnce(async (role) => {
      permit.state.roles.set(role.key, role);
      throw permitApiError(409, 'DUPLICATE_ENTITY');
    });
    await roles.syncAll();
    expect(host.log.error).not.toHaveBeenCalled();
  });

  it('logs a role whose key is a resource in Permit and syncs the others', async () => {
    const { permit, host, roles } = setup([{ id: 3, name: 'Author', type: 'author' }, EDITOR]);
    permit.api.roles.create.mockRejectedValueOnce(permitApiError(409, 'DUPLICATE_ENTITY'));
    await roles.syncAll();
    expect([...permit.state.roles.keys()]).toEqual(['editor']);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/Role author .* resource/u),
    );
  });

  it('logs a role type that cannot be a key and syncs the others', async () => {
    const { permit, host, roles } = setup([{ id: 3, name: 'Redaktör', type: 'redaktör' }, EDITOR]);
    await roles.syncAll();
    expect([...permit.state.roles.keys()]).toEqual(['editor']);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('Redaktör'));
    expect(host.stored.get('syncedRoles')).toEqual(['editor']);
  });

  it('logs a role that Permit refuses and syncs the others', async () => {
    const { permit, host, roles } = setup([EDITOR, { id: 3, name: 'Writer', type: 'writer' }]);
    permit.api.roles.create.mockRejectedValueOnce(permitApiError(422, 'VALIDATION_ERROR'));
    await roles.syncAll();
    expect([...permit.state.roles.keys()]).toEqual(['writer']);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('editor'));
  });

  it('stops when the API key is refused', async () => {
    const { permit, roles } = setup([EDITOR, { id: 3, name: 'Writer', type: 'writer' }]);
    permit.api.roles.get.mockRejectedValue(permitApiError(401, 'UNAUTHORIZED'));
    await expect(roles.syncAll()).rejects.toMatchObject({ status: 401 });
    expect(permit.api.roles.get).toHaveBeenCalledOnce();
  });

  it('does nothing without a connection', async () => {
    const host = createHost({ permit: null, rows: { [ROLE]: [EDITOR] } });
    await host.service('roles').syncAll();
    expect(host.query(ROLE).findMany).not.toHaveBeenCalled();
  });
});

function setupDeleted() {
  const rows = [EDITOR, { id: 3, name: 'Writer', type: 'writer' }];
  const context = setup(rows);
  const { state } = context.permit;
  for (const key of ['strapi-1', 'strapi-2', 'made-by-hand']) {
    state.users.set(key, { key, email: null, first_name: null, attributes: {} });
  }
  return { ...context, rows, state };
}

describe('a role that Strapi has deleted', () => {
  it('is taken away from synced users, and stays in Permit with its other assignments', async () => {
    const { host, roles, rows, state } = setupDeleted();
    await roles.syncAll();
    const kept = [
      { user: 'made-by-hand', role: 'writer', tenant: 'default' },
      { user: 'strapi-1', role: 'writer', tenant: 'other' },
      { user: 'strapi-1', role: 'writer', tenant: 'default', resource_instance: 'article:a' },
      { user: 'strapi-1', role: 'editor', tenant: 'default' },
    ];
    state.assignments = [
      ...kept,
      { user: 'strapi-1', role: 'writer', tenant: 'default' },
      { user: 'strapi-2', role: 'writer', tenant: 'default' },
    ];
    rows.pop();
    await roles.syncAll();
    expect(state.assignments).toEqual(kept);
    expect(state.roles.has('writer')).toBe(true);
    expect(host.stored.get('syncedRoles')).toEqual(['editor']);
  });

  it('is remembered until it could be taken away', async () => {
    const { host, permit, roles, rows, state } = setupDeleted();
    await roles.syncAll();
    state.assignments = [{ user: 'strapi-1', role: 'writer', tenant: 'default' }];
    rows.pop();
    permit.api.roleAssignments.bulkUnassign.mockRejectedValueOnce(permitApiError(401, 'NO'));
    await expect(roles.syncAll()).rejects.toMatchObject({ status: 401 });
    expect(host.stored.get('syncedRoles')).toEqual(['editor', 'writer']);
    await roles.syncAll();
    expect(state.assignments).toEqual([]);
  });

  it('does not make the plugin forget a role that another instance adds meanwhile', async () => {
    const { host, permit, roles, rows, state } = setupDeleted();
    await roles.syncAll();
    state.assignments = [{ user: 'strapi-1', role: 'writer', tenant: 'default' }];
    rows.pop();
    const { bulkUnassign } = permit.api.roleAssignments;
    const accept = bulkUnassign.getMockImplementation();
    bulkUnassign.mockImplementationOnce(async (batch) => {
      host.stored.set('syncedRoles', ['editor', 'writer', 'helper']);
      return accept?.(batch) ?? {};
    });
    await roles.syncAll();
    expect(host.stored.get('syncedRoles')).toEqual(['editor', 'helper']);
  });

  it('is found on more than one page of assignments', async () => {
    const { roles, rows, state } = setupDeleted();
    await roles.syncAll();
    state.assignments = Array.from({ length: 230 }, (_, index) => ({
      user: `strapi-${index}`,
      role: 'writer',
      tenant: 'default',
    }));
    rows.pop();
    await roles.syncAll();
    expect(state.assignments).toEqual([]);
  });

  it('stays remembered when users keep getting it', async () => {
    const { host, permit, roles, rows, state } = setupDeleted();
    await roles.syncAll();
    state.assignments = [{ user: 'strapi-1', role: 'writer', tenant: 'default' }];
    permit.api.roleAssignments.bulkUnassign.mockResolvedValue({});
    rows.pop();
    await roles.syncAll();
    expect(host.stored.get('syncedRoles')).toEqual(['editor', 'writer']);
  });
});

it('knows the roles that Strapi has or had, and ignores an unusable record', async () => {
  const { roles } = setup([EDITOR, PUBLIC], { syncedRoles: ['old', 7, 'not a key'] });
  await expect(roles.getStrapiKeys()).resolves.toEqual(new Set(['editor', 'old']));
  const broken = setup([EDITOR], { syncedRoles: 'old' });
  await expect(broken.roles.getStrapiKeys()).resolves.toEqual(new Set(['editor']));
});

it('gives users no role for Public or without a role', () => {
  const { roles } = setup([]);
  expect(roles.assignableKey(EDITOR)).toBe('editor');
  expect(roles.assignableKey(PUBLIC)).toBeNull();
  expect(roles.assignableKey(null)).toBeNull();
  expect(roles.assignableKey(undefined)).toBeNull();
});
