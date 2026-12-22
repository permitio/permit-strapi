import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ARTICLE, CONNECTION, contentType, createHost, type HostOptions } from '#server/test/host';

const KEY_COUNT = 6;

function setup(options: HostOptions = {}) {
  const host = createHost(options);
  return { ...host, settings: host.service('config') };
}

/** A store read that answers "nothing stored" once it is released. */
function blockedRead() {
  const signal = new EventTarget();
  const promise = new Promise<null>((resolve) => {
    signal.addEventListener('release', () => resolve(null));
  });
  return { promise, release: () => signal.dispatchEvent(new Event('release')) };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('getSettings', () => {
  it('starts empty and not connected', async () => {
    const { settings } = setup();
    await expect(settings.getSettings()).resolves.toEqual({
      connection: null,
      excluded: [],
      userFields: [],
      resourceFields: {},
      rebac: {},
      instanceRoles: {},
    });
  });

  it('reads the settings that 1.0.1 stored', async () => {
    const rebac = { [ARTICLE]: { enabled: true, creatorRole: 'owner' } };
    const instanceRoles = { [ARTICLE]: [{ key: 'owner', name: 'Owner' }] };
    const { settings } = setup({
      stored: {
        config: CONNECTION,
        excludedResources: [ARTICLE],
        userAttributeMappings: ['region', 'password'],
        resourceAttributeMappings: { [ARTICLE]: ['title', 'secret', 'gone'], 'api::x.x': ['y'] },
        rebacConfig: rebac,
        rebacInstanceRoles: instanceRoles,
      },
    });
    await expect(settings.getSettings()).resolves.toEqual({
      connection: { ...CONNECTION, source: 'store' },
      excluded: [ARTICLE],
      userFields: ['region'],
      resourceFields: { [ARTICLE]: ['title'], 'api::x.x': [] },
      rebac,
      instanceRoles,
    });
  });

  it('leaves out mapped fields that have become private or unsupported', async () => {
    const page = contentType('api::page.page', {
      title: { type: 'string' },
      region: { type: 'string', private: true },
      seo: { type: 'component' },
    });
    const { settings } = setup({
      contentTypes: [page],
      stored: { resourceAttributeMappings: { [page.uid]: ['region', 'seo', 'title'] } },
    });
    expect((await settings.getSettings()).resourceFields).toEqual({ [page.uid]: ['title'] });
  });

  it('serves a snapshot for five seconds, then reads the store again', async () => {
    const { settings, stored, store } = setup();
    await settings.getSettings();
    stored.set('excludedResources', [ARTICLE]);
    vi.advanceTimersByTime(4999);
    expect((await settings.getSettings()).excluded).toEqual([]);
    expect(store.get).toHaveBeenCalledTimes(KEY_COUNT);
    vi.advanceTimersByTime(1);
    expect((await settings.getSettings()).excluded).toEqual([ARTICLE]);
  });

  it('shares one load between concurrent callers, however long it takes', async () => {
    const { settings, store } = setup();
    const blocked = blockedRead();
    store.get.mockReturnValue(blocked.promise);
    const first = settings.getSettings();
    vi.advanceTimersByTime(60_000);
    const second = settings.getSettings();
    blocked.release();
    expect(await second).toBe(await first);
    expect(store.get).toHaveBeenCalledTimes(KEY_COUNT);
  });

  it('counts the age of a snapshot from the start of its load', async () => {
    const { settings, store } = setup();
    const blocked = blockedRead();
    store.get.mockReturnValue(blocked.promise);
    const slow = settings.getSettings();
    vi.advanceTimersByTime(5000);
    blocked.release();
    await slow;
    await settings.getSettings();
    expect(store.get).toHaveBeenCalledTimes(2 * KEY_COUNT);
  });

  it('rejects every waiting caller when a read fails, and tries again on the next call', async () => {
    const { settings, store } = setup();
    store.get.mockRejectedValueOnce(new Error('database is down'));
    const results = await Promise.allSettled([settings.getSettings(), settings.getSettings()]);
    expect(results.map(({ status }) => status)).toEqual(['rejected', 'rejected']);
    await expect(settings.getSettings()).resolves.toMatchObject({ connection: null });
  });

  it('does not fall back to an expired snapshot when a read fails', async () => {
    const { settings, store } = setup({ stored: { config: CONNECTION } });
    await settings.getSettings();
    vi.advanceTimersByTime(5000);
    store.get.mockRejectedValue(new Error('database is down'));
    await expect(settings.getSettings()).rejects.toThrow('database is down');
  });

  it.each([
    ['config', {}],
    ['config', 'text'],
    ['config', { apiKey: 'local' }],
    ['excludedResources', 'api::article.article'],
    ['userAttributeMappings', {}],
    ['resourceAttributeMappings', []],
    ['resourceAttributeMappings', { [ARTICLE]: 'title' }],
    ['rebacConfig', []],
    ['rebacInstanceRoles', 'text'],
  ])('rejects an unusable stored %s instead of ignoring it', async (key, value) => {
    const { settings } = setup({ stored: { [key]: value } });
    await expect(settings.getSettings()).rejects.toThrow(Error);
  });
});

describe('connection', () => {
  it('prefers the plugin configuration, also over an unusable stored connection', async () => {
    const config = { apiKey: ' env-key ', pdpUrl: 'https://pdp.example.test' };
    for (const connection of [CONNECTION, { apiKey: 'half' }]) {
      const { settings } = setup({ config, stored: { config: connection } });
      expect((await settings.getSettings()).connection).toEqual({
        apiKey: 'env-key',
        pdpUrl: 'https://pdp.example.test',
        source: 'config',
      });
    }
  });

  it('rejects a half-configured plugin instead of using the store', async () => {
    const { settings } = setup({ config: { apiKey: 'key' }, stored: { config: CONNECTION } });
    await expect(settings.getSettings()).rejects.toThrow('pdpUrl must be');
  });
});

describe('saving', () => {
  it('shows every saved setting at once', async () => {
    const { settings, stored } = setup();
    await settings.getSettings();
    const rebac = { [ARTICLE]: { enabled: true, creatorRole: 'owner', assignCreatorRole: true } };
    await settings.saveConnection(CONNECTION);
    await settings.saveExcluded([ARTICLE]);
    await settings.saveUserFields(['region']);
    await settings.saveResourceFields({ [ARTICLE]: ['title'] });
    await settings.saveRebac(rebac);
    await settings.saveInstanceRoles(ARTICLE, [{ key: 'owner', name: 'Owner' }]);
    await expect(settings.getSettings()).resolves.toEqual({
      connection: { ...CONNECTION, source: 'store' },
      excluded: [ARTICLE],
      userFields: ['region'],
      resourceFields: { [ARTICLE]: ['title'] },
      rebac,
      instanceRoles: { [ARTICLE]: [{ key: 'owner', name: 'Owner' }] },
    });
    expect([...stored.keys()].toSorted()).toEqual([
      'config',
      'excludedResources',
      'rebacConfig',
      'rebacInstanceRoles',
      'resourceAttributeMappings',
      'userAttributeMappings',
    ]);
    await settings.deleteConnection();
    expect((await settings.getSettings()).connection).toBeNull();
  });

  it('does not keep a load that a save has overtaken', async () => {
    const { settings, store } = setup();
    const blocked = blockedRead();
    store.get.mockReturnValueOnce(blocked.promise);
    const overtaken = settings.getSettings();
    await settings.saveExcluded([ARTICLE]);
    blocked.release();
    await overtaken;
    expect((await settings.getSettings()).excluded).toEqual([ARTICLE]);
  });

  it('reads the store again after a failed save', async () => {
    const { settings, stored, store } = setup();
    await settings.getSettings();
    store.set.mockImplementationOnce(async ({ key, value }) => {
      stored.set(key, value);
      throw new Error('connection lost after commit');
    });
    await expect(settings.saveExcluded([ARTICLE])).rejects.toThrow('connection lost');
    expect((await settings.getSettings()).excluded).toEqual([ARTICLE]);
  });

  it('keeps instance roles that another Strapi instance has just saved', async () => {
    const { settings, stored } = setup();
    await settings.getSettings();
    stored.set('rebacInstanceRoles', { 'api::page.page': [{ key: 'editor', name: 'Editor' }] });
    await settings.saveInstanceRoles(ARTICLE, [{ key: 'owner', name: 'Owner' }]);
    expect(Object.keys((await settings.getSettings()).instanceRoles)).toEqual([
      'api::page.page',
      ARTICLE,
    ]);
  });
});
