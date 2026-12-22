import { describe, expect, it } from 'vitest';
import type { Entity } from '#server/strapi';
import { createEnvironment } from '#server/test/environment';
import { ARTICLE, createHost } from '#server/test/host';
import { permitApiError } from '#server/test/permit';

const REBAC = { [ARTICLE]: { enabled: true, creatorRole: 'owner' } };

function setup(rows: Entity[] = [], stored?: Record<string, unknown>) {
  const permit = createEnvironment();
  permit.state.resources.set('article', {
    key: 'article',
    name: 'article',
    actions: {},
    attributes: {},
    roles: { owner: { name: 'Owner' } },
  });
  const host = createHost({
    permit,
    rows: { [ARTICLE]: rows },
    stored: stored ?? { rebacConfig: REBAC },
  });
  const keys = () => [...permit.state.instances.keys()].toSorted();
  return { permit, host, keys, instances: host.service('instances') };
}

describe('syncInstance', () => {
  it('creates the instance of a document, and accepts that it exists', async () => {
    const { permit, keys, instances } = setup([{ id: 1, documentId: 'a' }]);
    await instances.syncInstance(ARTICLE, 'a');
    await instances.syncInstance(ARTICLE, 'a');
    expect(permit.state.instances.get('article:a')).toEqual({
      resource: 'article',
      key: 'a',
      tenant: 'default',
    });
    expect(keys()).toEqual(['article:a']);
  });

  it('deletes the instance only when no row of the document is left', async () => {
    const rows = [
      { id: 1, documentId: 'a', locale: 'en' },
      { id: 2, documentId: 'a', locale: 'fr' },
    ];
    const { keys, instances } = setup(rows);
    await instances.syncInstance(ARTICLE, 'a');
    rows.pop();
    await instances.syncInstance(ARTICLE, 'a');
    expect(keys()).toEqual(['article:a']);
    rows.pop();
    await instances.syncInstance(ARTICLE, 'a');
    await expect(instances.syncInstance(ARTICLE, 'a')).resolves.toBeUndefined();
    expect(keys()).toEqual([]);
  });

  it.each([
    ['without ReBAC', {}],
    ['with ReBAC off', { rebacConfig: { [ARTICLE]: { enabled: false, creatorRole: '' } } }],
    ['for an excluded type', { rebacConfig: REBAC, excludedResources: [ARTICLE] }],
  ])('does nothing %s', async (_name, stored) => {
    const { permit, instances } = setup([{ id: 1, documentId: 'a' }], stored);
    await instances.syncInstance(ARTICLE, 'a');
    await instances.syncInstance(ARTICLE, 'gone');
    expect(permit.countWrites()).toBe(0);
  });
});

describe('assignInstanceRole', () => {
  const user = { key: 'strapi-1', email: null, first_name: null, attributes: {} };
  const assignment = {
    user: 'strapi-1',
    role: 'owner',
    resource_instance: 'article:a',
    tenant: 'default',
  };

  it('gives the role on the document', async () => {
    const { permit, instances } = setup();
    permit.state.users.set('strapi-1', user);
    await instances.assignInstanceRole('strapi-1', 'owner', ARTICLE, 'a');
    expect(permit.state.assignments).toEqual([assignment]);
  });

  it('tries again when the instance is created at the same moment', async () => {
    const { permit, host, instances } = setup();
    permit.state.users.set('strapi-1', user);
    const { assign } = permit.api.roleAssignments;
    assign.mockRejectedValueOnce(permitApiError(409, 'DUPLICATE_ENTITY'));
    await instances.assignInstanceRole('strapi-1', 'owner', ARTICLE, 'a');
    expect(permit.state.assignments).toEqual([assignment]);
    expect(host.log.error).not.toHaveBeenCalled();
  });

  it('logs a failure and does not throw', async () => {
    const { host, instances } = setup();
    await instances.assignInstanceRole('strapi-1', 'owner', ARTICLE, 'a');
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/owner.*document a.*strapi-1.*404/u),
    );
  });

  it('logs unreadable settings and does not throw', async () => {
    const host = createHost({ permit: 'real', stored: { excludedResources: 'broken' } });
    await host.service('instances').assignInstanceRole('strapi-1', 'owner', ARTICLE, 'a');
    expect(host.log.error).toHaveBeenCalledOnce();
  });

  it('does nothing without a connection', async () => {
    const host = createHost({ permit: null });
    await host.service('instances').assignInstanceRole('strapi-1', 'owner', ARTICLE, 'a');
    expect(host.log.error).not.toHaveBeenCalled();
  });
});

/** Two rows per document: a draft and a published version. */
const documents = (count: number) =>
  Array.from({ length: count * 2 }, (_, index) => ({
    id: index + 1,
    documentId: `doc${Math.floor(index / 2)}`,
  }));

describe('syncAllInstances', () => {
  it('counts documents and writes nothing the second time', async () => {
    const { permit, instances } = setup(documents(1200));
    const result = { synced: 1200, failed: 0, total: 1200 };
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toEqual(result);
    expect(permit.state.instances.size).toBe(1200);
    const writes = permit.countWrites();
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toEqual(result);
    expect(permit.countWrites()).toBe(writes);
  });

  it('never replaces an existing instance, also when a list misses it once', async () => {
    const { permit, instances } = setup(documents(3));
    const existing = { resource: 'article', key: 'doc1', tenant: 'default' };
    permit.state.instances.set('article:doc1', { ...existing, attributes: { budget: 7 } });
    permit.api.resourceInstances.list.mockResolvedValueOnce([]);
    await instances.syncAllInstances(ARTICLE);
    expect(permit.state.instances.get('article:doc1')?.attributes).toEqual({ budget: 7 });
    expect(permit.state.instances.size).toBe(3);
  });

  it('creates the resource first', async () => {
    const { permit, instances } = setup(documents(1));
    permit.state.resources.clear();
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toMatchObject({ synced: 1 });
  });

  it('makes no bulk call without documents', async () => {
    const { permit, instances } = setup([]);
    const result = { synced: 0, failed: 0, total: 0 };
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toEqual(result);
    expect(permit.api.resourceInstances.bulkReplace).not.toHaveBeenCalled();
  });

  it('leaves out the document IDs that Permit does not accept, in one log line', async () => {
    const own = ['v1.2', 'about us'].map((documentId, index) => ({ id: 100 + index, documentId }));
    const { permit, host, keys, instances } = setup([...documents(2), ...own]);
    const result = { synced: 2, failed: 2, total: 4 };
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toEqual(result);
    expect(keys()).toEqual(['article:doc0', 'article:doc1']);
    expect(permit.api.resourceInstances.bulkReplace).toHaveBeenCalledOnce();
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('"v1.2"'));
  });

  it('counts the rest as failed when Permit stops', async () => {
    const { permit, host, instances } = setup(documents(700));
    const { bulkReplace } = permit.api.resourceInstances;
    const accept = bulkReplace.getMockImplementation();
    bulkReplace
      .mockImplementationOnce(async (batch) => accept?.(batch) ?? {})
      .mockRejectedValue(new Error('offline'));
    const result = { synced: 500, failed: 200, total: 700 };
    await expect(instances.syncAllInstances(ARTICLE)).resolves.toEqual(result);
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('stopped'));
  });

  it('removes the instance of a document that is deleted meanwhile', async () => {
    const rows = documents(2);
    const { permit, keys, instances } = setup(rows);
    const { bulkReplace } = permit.api.resourceInstances;
    const accept = bulkReplace.getMockImplementation();
    bulkReplace.mockImplementationOnce(async (batch) => {
      rows.splice(0, 2);
      return accept?.(batch) ?? {};
    });
    await instances.syncAllInstances(ARTICLE);
    expect(keys()).toEqual(['article:doc1']);
  });

  it('joins a running sync of the same type', async () => {
    const { permit, instances } = setup(documents(2));
    const runs = [instances.syncAllInstances(ARTICLE), instances.syncAllInstances(ARTICLE)];
    const [first, second] = await Promise.all(runs);
    expect(first).toBe(second);
    expect(permit.api.resourceInstances.bulkReplace).toHaveBeenCalledOnce();
  });

  it('rejects without a connection', async () => {
    const host = createHost({ permit: null });
    await expect(host.service('instances').syncAllInstances(ARTICLE)).rejects.toThrow(
      'not connected',
    );
  });
});
