import { describe, expect, it, vi } from 'vitest';
import { callRoute } from '#server/test/controller';
import { createEnvironment } from '#server/test/environment';
import { CONNECTION, createHost, type HostOptions } from '#server/test/host';
import { permitApiError } from '#server/test/permit';

const { apiKey, pdpUrl } = CONNECTION;

function setup(options: HostOptions = {}) {
  const permit = createEnvironment();
  return { permit, host: createHost({ permit, ...options }) };
}

describe('GET /config', () => {
  it('says that the plugin is not connected', async () => {
    const { host } = setup();
    await expect(callRoute(host, 'GET /config')).resolves.toEqual({
      status: 200,
      body: { configured: false },
    });
  });

  it.each([
    ['store', { stored: { config: CONNECTION } }],
    ['config', { config: CONNECTION, stored: { config: { apiKey: 'other', pdpUrl } } }],
  ])('shows the end of the key and the source %s', async (source, options) => {
    const { host } = setup(options);
    const { body } = await callRoute(host, 'GET /config');
    expect(body).toEqual({ configured: true, source, pdpUrl, apiKey: '********-key' });
  });

  it('offers to connect when the stored connection cannot be used', async () => {
    const stored = { config: { apiKey, pdpUrl: 'localhost:7766' } };
    const { host } = setup({ stored });
    await expect(callRoute(host, 'GET /config')).resolves.toEqual({
      status: 200,
      body: { configured: false },
    });
    expect(host.log.error).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/stored connection.*pdpUrl must be/u),
    );
  });

  it('fails when the settings cannot be read', async () => {
    const { host } = setup({ stored: { config: CONNECTION } });
    host.store.get.mockRejectedValue(new Error('database is down'));
    await expect(callRoute(host, 'GET /config')).rejects.toThrow('database is down');
  });
});

describe('POST /config', () => {
  it('saves a connection that works and syncs what Strapi has', async () => {
    const { permit, host } = setup();
    const body = { apiKey: ` ${apiKey} `, pdpUrl: `${pdpUrl} ` };
    await expect(callRoute(host, 'POST /config', body)).resolves.toEqual({
      status: 200,
      body: { success: true },
    });
    expect(host.stored.get('config')).toEqual(CONNECTION);
    expect(permit.state.resources.has('article')).toBe(true);
  });

  it.each([
    ['no body', undefined],
    ['no key', { pdpUrl }],
    ['an empty key', { apiKey: ' ', pdpUrl }],
    ['a key that is not text', { apiKey: 7, pdpUrl }],
    ['a key with a space', { apiKey: 'two words', pdpUrl }],
    ['a key with a line break', { apiKey: 'two\nlines', pdpUrl }],
    ['a key with other letters', { apiKey: 'ключ', pdpUrl }],
    ['no URL', { apiKey }],
    ['a relative URL', { apiKey, pdpUrl: 'localhost' }],
    ['another protocol', { apiKey, pdpUrl: 'file:///etc/passwd' }],
    ['a user name', { apiKey, pdpUrl: 'http://user@localhost:7766' }],
    ['a password', { apiKey, pdpUrl: 'http://:secret@localhost:7766' }],
    ['a query', { apiKey, pdpUrl: 'http://localhost:7766/?a=b' }],
    ['a fragment', { apiKey, pdpUrl: 'http://localhost:7766/#a' }],
    ['an empty query', { apiKey, pdpUrl: 'http://localhost:7766/?' }],
    ['a URL without slashes', { apiKey, pdpUrl: 'http:localhost:7766' }],
    ['a URL with a space', { apiKey, pdpUrl: 'http://localhost:7766/a b' }],
    ['a URL that cannot be parsed', { apiKey, pdpUrl: 'http://[' }],
  ])('refuses %s without a request', async (_name, body) => {
    const { permit, host } = setup();
    await expect(callRoute(host, 'POST /config', body)).resolves.toMatchObject({ status: 400 });
    expect(permit.api.apiKeys.getScope).not.toHaveBeenCalled();
    expect(permit.check).not.toHaveBeenCalled();
    expect(host.stored.size).toBe(0);
  });

  it.each([
    ['a refused key', permitApiError(401, 'UNAUTHORIZED'), 'does not accept'],
    ['no answer from Permit', new Error('offline'), 'Permit did not answer'],
    ['an error in Permit', permitApiError(500, 'FAILED'), 'Permit did not answer'],
  ])('explains %s', async (_name, error, message) => {
    const { permit, host } = setup();
    permit.api.apiKeys.getScope.mockRejectedValue(error);
    await expect(callRoute(host, 'POST /config', CONNECTION)).resolves.toEqual({
      status: 400,
      body: expect.stringContaining(message),
    });
    expect(permit.check).not.toHaveBeenCalled();
    expect(host.stored.size).toBe(0);
  });

  it('refuses the key of a project', async () => {
    const { permit, host } = setup();
    permit.api.apiKeys.getScope.mockResolvedValue({ project_id: 'project', environment_id: null });
    await expect(callRoute(host, 'POST /config', CONNECTION)).resolves.toEqual({
      status: 400,
      body: expect.stringContaining('key of an environment'),
    });
    expect(host.stored.size).toBe(0);
  });

  it('explains a PDP that gives no decision, without repeating its answer', async () => {
    const { permit, host } = setup();
    permit.check.mockRejectedValue(new Error('internal page'));
    const { status, body } = await callRoute(host, 'POST /config', CONNECTION);
    expect(status).toBe(400);
    expect(body).toContain('PDP did not give a decision');
    expect(JSON.stringify([body, host.log.warn.mock.calls])).not.toContain('internal page');
    expect(host.stored.size).toBe(0);
  });

  it('keeps the connection when the sync after it fails', async () => {
    const { permit, host } = setup();
    permit.api.resources.get.mockRejectedValue(new Error('offline'));
    await expect(callRoute(host, 'POST /config', CONNECTION)).resolves.toMatchObject({
      status: 200,
    });
    expect(host.stored.has('config')).toBe(true);
    expect(host.log.error).toHaveBeenCalledOnce();
  });

  it('never uses the stored key for a new PDP URL', async () => {
    const { permit, host } = setup({ stored: { config: CONNECTION } });
    const createClient = vi.spyOn(host.service('client'), 'createClient');
    const body = { pdpUrl: 'http://elsewhere:7766' };
    await expect(callRoute(host, 'POST /config', body)).resolves.toEqual({
      status: 400,
      body: 'Enter the API key exactly as Permit shows it.',
    });
    expect(createClient).not.toHaveBeenCalled();
    expect(permit.check).not.toHaveBeenCalled();
    expect(host.stored.get('config')).toEqual(CONNECTION);
  });

  it('replaces a stored connection that cannot be used', async () => {
    const { host } = setup({ stored: { config: { apiKey: 7 } } });
    await expect(callRoute(host, 'POST /config', CONNECTION)).resolves.toMatchObject({
      status: 200,
    });
    expect(host.stored.get('config')).toEqual(CONNECTION);
  });
});

it('disconnects', async () => {
  const { host } = setup({ stored: { config: CONNECTION, excludedResources: [] } });
  await expect(callRoute(host, 'DELETE /config')).resolves.toMatchObject({ status: 200 });
  expect([...host.stored.keys()]).toEqual(['excludedResources']);
});

it.each(['POST /config', 'DELETE /config'] as const)(
  '%s is refused when the connection is set in config/plugins',
  async (request) => {
    const { permit, host } = setup({ config: CONNECTION, stored: { config: CONNECTION } });
    await expect(callRoute(host, request, CONNECTION)).resolves.toEqual({
      status: 400,
      body: expect.stringContaining('config/plugins'),
    });
    expect(permit.api.apiKeys.getScope).not.toHaveBeenCalled();
    expect(host.stored.get('config')).toEqual(CONNECTION);
  },
);

it('tests the submitted connection and not the current one', async () => {
  const { host } = setup({ stored: { config: { apiKey: 'current', pdpUrl } } });
  const createClient = vi.spyOn(host.service('client'), 'createClient');
  await callRoute(host, 'POST /config', CONNECTION);
  expect(createClient).toHaveBeenCalledExactlyOnceWith(CONNECTION);
});
