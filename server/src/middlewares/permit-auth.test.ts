import { createServer } from 'node:http';
import { once } from 'node:events';
import { Permit } from 'permitio';
import { describe, expect, it, vi } from 'vitest';
import permitAuth from '#server/middlewares/permit-auth';
import type { RequestContext, Strapi } from '#server/strapi';
import configService from '#server/services/config';

const uid = 'api::article.article';
const records = [
  { id: 1, documentId: 'alpha', owner: { id: 7 }, region: 'eu' },
  { id: 2, documentId: 'beta', owner: { id: 8 }, region: 'us' },
];

function setup(url = '/api/articles', method = 'GET') {
  const check = vi.fn().mockResolvedValue(true);
  const bulkCheck = vi.fn().mockResolvedValue([true, false]);
  const verify = vi.fn().mockResolvedValue({ id: 7 });
  const findMany = vi.fn().mockResolvedValue(records);
  const findOne = vi.fn().mockResolvedValue(records[0]);
  const stored = new Map<string, unknown>();
  const strapi = {
    permit: { check, bulkCheck },
    log: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
    db: { query: () => ({ findMany, findOne }) },
    plugin: () => ({
      service: (name: string) => (name === 'jwt' ? { verify } : configService({ strapi })),
    }),
    store: () => ({ get: async ({ key }: { key: string }) => stored.get(key) }),
    contentTypes: {
      'plugin::users-permissions.user': {
        uid: 'plugin::users-permissions.user',
        attributes: { region: { type: 'string' } },
      },
      [uid]: {
        uid,
        attributes: { owner: { type: 'relation' }, region: { type: 'string' } },
        info: { pluralName: 'articles', singularName: 'article' },
      },
    },
  } as unknown as Strapi;
  const ctx: RequestContext = {
    request: { url, method, headers: { authorization: 'Bearer local-test' } },
    status: 200,
    body: { data: records, meta: { pagination: { total: 2, page: 1 } } },
  };
  const next = vi.fn(async () => {});
  const run = () => permitAuth({ strapi })(ctx, next);
  return { strapi, ctx, next, check, bulkCheck, verify, stored, findOne, findMany, run };
}

describe('authorization middleware', () => {
  it.each([
    ['GET', '/api/articles?page=2', 'find'],
    ['GET', '/api/article/alpha', 'findOne'],
    ['HEAD', '/api/articles/alpha', 'findOne'],
    ['POST', '/api/articles', 'create'],
    ['PATCH', '/api/articles/alpha', 'update'],
    ['PUT', '/api/articles/alpha', 'update'],
    ['DELETE', '/api/articles/alpha', 'delete'],
  ])('checks %s %s as %s', async (method, url, action) => {
    const { run, check, next } = setup(url, method);
    await run();
    const resource = url.endsWith('/alpha') ? { type: 'article', key: 'alpha' } : 'article';
    expect(check).toHaveBeenCalledExactlyOnceWith('strapi-7', action, resource);
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(['/admin/articles', '/api/unknown', '/api/'])('delegates %s to Strapi', async (url) => {
    const { run, check, next } = setup(url);
    await run();
    expect(next).toHaveBeenCalledOnce();
    expect(check).not.toHaveBeenCalled();
  });

  it('leaves unconfigured and non-user requests to Strapi', async () => {
    const disabled = setup();
    disabled.strapi.permit = null;
    const noToken = setup();
    noToken.ctx.request.headers = {};
    const apiToken = setup();
    apiToken.verify.mockRejectedValue(new Error('not a user JWT'));
    const excluded = setup();
    excluded.stored.set('excludedResources', [uid]);
    for (const scenario of [
      disabled,
      noToken,
      apiToken,
      excluded,
      setup('/api/articles', 'OPTIONS'),
    ]) {
      await scenario.run();
      expect(scenario.next).toHaveBeenCalledOnce();
      expect(scenario.check).not.toHaveBeenCalled();
    }
  });

  it('only forwards an affirmative decision', async () => {
    const { check, ctx, run, next } = setup('/api/articles/alpha');
    check.mockResolvedValue(false);
    await run();
    expect(ctx.status).toBe(403);
    expect(ctx.body).toMatchObject({ data: null, error: { status: 403 } });
    expect(next).not.toHaveBeenCalled();
  });

  it('sends only mapped attributes to Permit and flattens relations', async () => {
    const { stored, check, run, findOne } = setup('/api/articles/alpha');
    stored.set('userAttributeMappings', ['region']);
    stored.set('resourceAttributeMappings', { [uid]: ['owner', 'missing'] });
    findOne.mockResolvedValueOnce({ id: 7, region: 'eu', unmapped: 'ignored' });
    await run();
    expect(check).toHaveBeenCalledExactlyOnceWith(
      { key: 'strapi-7', attributes: { region: 'eu', strapiId: 7 } },
      'findOne',
      { type: 'article', key: 'alpha', attributes: { ownerId: 7 } },
    );
  });

  it('denies on PDP errors and keeps error details out of responses and logs', async () => {
    const { check, ctx, run, next, strapi } = setup();
    check.mockRejectedValue(new Error('private request details'));
    await run();
    expect(ctx.status).toBe(503);
    expect(ctx.body).toMatchObject({ data: null });
    expect(next).not.toHaveBeenCalled();
    expect(JSON.stringify([ctx.body, vi.mocked(strapi.log.error).mock.calls])).not.toContain(
      'private request details',
    );
  });

  it('does not retry a failed controller or turn it into a Permit error', async () => {
    const { run, next } = setup();
    next.mockRejectedValue(new Error('controller error'));
    await expect(run()).rejects.toThrow('controller error');
    expect(next).toHaveBeenCalledOnce();
  });

  it.each(['user', 'resource'])('rejects unknown %s attributes', async (subject) => {
    const { run, stored, findOne, next, ctx } = setup('/api/articles/alpha');
    if (subject === 'user') stored.set('userAttributeMappings', ['region']);
    else stored.set('resourceAttributeMappings', { [uid]: ['region'] });
    findOne.mockResolvedValue(null);
    await run();
    expect(ctx.status).toBe(503);
    expect(next).not.toHaveBeenCalled();
  });

  it('filters the list in controller order and corrects pagination', async () => {
    const { run, stored, ctx, findMany } = setup();
    stored.set('resourceAttributeMappings', { [uid]: ['owner'] });
    findMany.mockResolvedValue(records.toReversed());
    await run();
    expect(ctx.body).toEqual({ data: [records[0]], meta: { pagination: { total: 1, page: 1 } } });
  });

  it('does not bulk check an empty page or an error response', async () => {
    const { run, ctx, bulkCheck, stored } = setup();
    stored.set('resourceAttributeMappings', { [uid]: ['owner'] });
    ctx.body = { data: [] };
    await run();
    expect(ctx.body).toEqual({ data: [] });
    ctx.status = 400;
    ctx.body = { error: 'invalid query' };
    await run();
    expect(ctx.body).toEqual({ error: 'invalid query' });
    expect(bulkCheck).not.toHaveBeenCalled();
  });

  it('never returns an unfiltered list on incomplete data or a failed PDP', async () => {
    const outage = setup();
    outage.bulkCheck.mockRejectedValue(new Error('offline'));
    const missing = setup();
    missing.findMany.mockResolvedValue([]);
    const malformed = setup();
    malformed.ctx.body = { data: [{ id: 1 }] };
    const partial = setup();
    partial.bulkCheck.mockResolvedValue([true]);
    for (const scenario of [outage, missing, malformed, partial]) {
      scenario.stored.set('resourceAttributeMappings', { [uid]: ['owner'] });
      await scenario.run();
      expect(scenario.ctx.status).toBe(503);
      expect(scenario.ctx.body).toMatchObject({ data: null });
      expect(scenario.next).toHaveBeenCalledOnce();
    }
  });

  it('uses the installed Permit SDK to authorize against a local PDP', async () => {
    const requests: unknown[] = [];
    const server = createServer(async (request, response) => {
      let body = '';
      request.setEncoding('utf8');
      for await (const chunk of request) body += chunk;
      requests.push(JSON.parse(body));
      response.setHeader('Content-Type', 'application/json');
      const bulk = request.url?.endsWith('/allowed/bulk');
      response.end(JSON.stringify({ allow: bulk ? [{ allow: false }, { allow: true }] : false }));
    });
    server.listen(0, '127.0.0.1');
    try {
      await once(server, 'listening');
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing PDP test port');
      const client = new Permit({
        token: 'local-test',
        pdp: `http://127.0.0.1:${address.port}`,
        throwOnError: true,
      });
      const one = setup('/api/articles/alpha');
      one.strapi.permit = client;
      await one.run();
      expect(one.ctx.status).toBe(403);
      const list = setup();
      list.strapi.permit = client;
      list.stored.set('resourceAttributeMappings', { [uid]: ['owner'] });
      await list.run();
      expect(list.ctx.body).toMatchObject({ data: [records[1]] });
      expect(requests).toMatchObject([
        {
          user: { key: 'strapi-7' },
          action: 'findOne',
          resource: { type: 'article', key: 'alpha' },
        },
        [
          { resource: { attributes: { ownerId: 7 } } },
          { resource: { attributes: { ownerId: 8 } } },
        ],
      ]);
    } finally {
      server.close();
      server.closeAllConnections();
    }
  });
});
