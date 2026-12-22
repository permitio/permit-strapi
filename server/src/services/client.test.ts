import { once } from 'node:events';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CONNECTION, createHost } from '#server/test/host';
import type { Connection } from '#server/utils/connection';

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

function setup(connection: Connection | null = CONNECTION) {
  const stored = connection ? { config: connection } : {};
  const host = createHost({ permit: 'real', stored });
  return { ...host, client: host.service('client'), settings: host.service('config') };
}

describe('getClient', () => {
  it('returns null only when nothing is configured', async () => {
    const { client, store } = setup(null);
    await expect(client.getClient()).resolves.toBeNull();
    vi.advanceTimersByTime(5000);
    store.get.mockRejectedValue(new Error('database is down'));
    await expect(client.getClient()).rejects.toThrow('database is down');
  });

  it('builds a client that throws on errors and does not wait forever', async () => {
    const { client } = setup();
    const permit = await client.getClient();
    expect(permit?.config).toMatchObject({
      token: CONNECTION.apiKey,
      pdp: CONNECTION.pdpUrl,
      throwOnError: true,
      timeout: 5000,
      apiTimeout: 10_000,
      log: { level: 'silent' },
    });
  });

  it('keeps the client while the connection stays the same', async () => {
    const { client, settings } = setup();
    const first = await client.getClient();
    await settings.saveExcluded([]);
    await expect(client.getClient()).resolves.toBe(first);
  });

  it.each([{ apiKey: 'another-key' }, { pdpUrl: 'http://localhost:7000' }])(
    'builds a new client when the connection changes to %j',
    async (change) => {
      const { client, settings } = setup();
      const first = await client.getClient();
      const connection = { ...CONNECTION, ...change };
      await settings.saveConnection(connection);
      const second = await client.getClient();
      expect(second).not.toBe(first);
      expect(second?.config).toMatchObject({ token: connection.apiKey, pdp: connection.pdpUrl });
    },
  );

  it('follows a connect and a disconnect on another Strapi instance within five seconds', async () => {
    const { client, stored } = setup(null);
    await expect(client.getClient()).resolves.toBeNull();
    stored.set('config', CONNECTION);
    vi.advanceTimersByTime(5000);
    await expect(client.getClient()).resolves.not.toBeNull();
    stored.delete('config');
    vi.advanceTimersByTime(5000);
    await expect(client.getClient()).resolves.toBeNull();
  });
});

const endless: RequestListener = (request, response) => {
  if (response.destroyed) return;
  // Without the pause, the failing writes after a hang-up would keep Node from noticing it.
  response.write(' '.repeat(1_000_000), () => setImmediate(endless, request, response));
};

describe('the answer of the PDP', () => {
  const stops: (() => unknown)[] = [];

  beforeEach(() => {
    vi.useRealTimers();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    for (const stop of stops.splice(0)) stop();
  });

  async function listen(answer: RequestListener) {
    const server = createServer(answer).listen(0, '127.0.0.1');
    stops.unshift(() => {
      server.closeAllConnections();
      server.close();
    });
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async function ask(answer: RequestListener) {
    const pdpUrl = await listen(answer);
    const permit = setup().client.createClient({ apiKey: 'local-example-key', pdpUrl });
    return permit.check('user', 'find', 'article');
  }

  const allow = JSON.stringify({ allow: true });

  it('is a decision', async () => {
    await expect(ask((_request, response) => response.end(allow))).resolves.toBe(true);
  });

  it.each([302, 307])('is never taken from another address after a %i', async (status) => {
    const other = vi.fn<RequestListener>((_request, response) => response.end(allow));
    const location = `${await listen(other)}/internal`;
    const redirect: RequestListener = (_request, response) =>
      response.writeHead(status, { location }).end();
    await expect(ask(redirect)).rejects.toMatchObject({ statusCode: status });
    expect(other).not.toHaveBeenCalled();
  });

  it('has to be complete in six seconds', async () => {
    const limit = new AbortController();
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(limit.signal);
    const neverComplete: RequestListener = (_request, response) => {
      response.write(allow, () => limit.abort());
    };
    await expect(ask(neverComplete)).rejects.toThrow('cannot connect to the PDP');
    expect(timeout).toHaveBeenCalledExactlyOnceWith(6000);
  });

  it('is refused when it is far too large', async () => {
    await expect(ask(endless)).rejects.toThrow('maxContentLength');
  });
});
