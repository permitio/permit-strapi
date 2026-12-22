import { expect, it } from 'vitest';
import type { RequestContext } from '#server/strapi';
import { COMMENT, setupGate, upUser } from '#server/test/gate';
import { ARTICLE, createContext } from '#server/test/host';

const unavailable = {
  data: null,
  error: {
    status: 503,
    name: 'ServiceUnavailableError',
    message: 'Authorization unavailable',
    details: {},
  },
};
const graphqlUnavailable = {
  errors: [{ message: 'Authorization unavailable', extensions: { code: 'SERVICE_UNAVAILABLE' } }],
};
const down = () => {
  throw Object.assign(new Error('secret detail'), { status: 502 });
};

/** Strapi leaves out a relation when its check fails, and answers with the rest. */
const swallow = (gate: ReturnType<typeof setupGate>) => async (ctx: RequestContext) => {
  const relation = gate.auth.verify(ctx.state.auth, { scope: [`${ARTICLE}.find`] });
  await expect(relation).rejects.toThrow('Authorization unavailable');
  ctx.body = { data: { documentId: 'doc1' }, meta: {} };
};
const commentsOnly = ({ type }: { type: string }) => type === 'blog_comment' || down();

it.each([
  ['find', 'GET'],
  ['findOne', 'GET'],
  ['create', 'POST'],
  ['update', 'PUT'],
  ['delete', 'DELETE'],
])('answers %s with a 503 and logs one line without details', async (action, method) => {
  const gate = setupGate({ allow: down });
  const ctx = await gate.request({ action, method, params: { id: 'doc1' } });
  expect([ctx.status, ctx.body]).toEqual([503, unavailable]);
  expect(gate.controller).not.toHaveBeenCalled();
  expect(gate.log.error.mock.calls).toEqual([
    [
      '[permit-strapi] Authorization unavailable: Error 502. ' +
        'Check the PDP and the attribute mappings.',
    ],
  ]);
});

it('logs once for a request with several failed checks', async () => {
  const gate = setupGate({ allow: ({ type }) => type === 'blog_comment' || down() });
  const controller = async (ctx: RequestContext) => {
    for (const action of ['find', 'update']) {
      const check = gate.auth.verify(ctx.state.auth, { scope: [`${ARTICLE}.${action}`] });
      await expect(check).rejects.toThrow('Authorization unavailable');
    }
  };
  expect((await gate.request({ uid: COMMENT, controller })).status).toBe(503);
  expect(gate.log.error).toHaveBeenCalledOnce();
});

it('answers with a 503 when the settings cannot be read', async () => {
  const gate = setupGate({ allow: () => true });
  gate.store.get.mockRejectedValue(new Error('database down'));
  expect((await gate.request()).status).toBe(503);
});

it.each([1, 'true', undefined, null])('does not take %s for a permission', async (answer) => {
  const gate = setupGate();
  gate.permit.check.mockResolvedValue(answer as unknown as boolean);
  expect((await gate.request({ uid: COMMENT })).status).toBe(403);
  const byKey = { action: 'delete', params: { id: 'doc1' } };
  expect((await gate.request(byKey)).status).toBe(403);
});

it.each(['GET', 'HEAD'])('replaces a %s response that lacks a relation', async (method) => {
  const gate = setupGate({ allow: commentsOnly });
  const ctx = await gate.request({ uid: COMMENT, method, controller: swallow(gate) });
  expect([ctx.status, ctx.body]).toEqual([503, unavailable]);
});

it('keeps the response of a write that has completed', async () => {
  const gate = setupGate({ allow: commentsOnly });
  const run = { uid: COMMENT, action: 'create', method: 'POST' };
  const ctx = await gate.request({ ...run, controller: swallow(gate) });
  expect([ctx.status, ctx.body]).toEqual([200, { data: { documentId: 'doc1' }, meta: {} }]);
});

it('answers with a 503 when the controller fails because of it', async () => {
  const gate = setupGate({ allow: commentsOnly });
  const ctx = await gate.request({
    uid: COMMENT,
    action: 'update',
    method: 'PUT',
    controller: async (context) => {
      await swallow(gate)(context);
      throw new Error('Invalid key articles');
    },
  });
  expect(ctx.status).toBe(503);
});

it('does not hide other failures of the controller', async () => {
  const gate = setupGate({ allow: () => true });
  gate.controller.mockImplementation(() => {
    throw new Error('controller bug');
  });
  await expect(gate.request({ uid: COMMENT })).rejects.toThrow('controller bug');
});

it('answers GraphQL in its own format', async () => {
  const gate = setupGate({ allow: down });
  const ctx = createContext({
    method: 'POST',
    path: '/graphql',
    state: { route: { method: 'POST', path: '/graphql', handler: '' }, auth: upUser() },
  });
  await gate.runRequest(ctx, () => gate.auth.authenticate(ctx, () => swallow(gate)(ctx)));
  expect([ctx.status, ctx.body]).toEqual([503, graphqlUnavailable]);
});

it('refuses a route that was not authenticated through the gate', async () => {
  const gate = setupGate({ allow: () => true, mapped: { [ARTICLE]: ['region'] } });
  const config = { scope: [`${ARTICLE}.find`] };
  const route = { method: 'GET', path: '/', handler: '', config: { auth: config } };
  const ctx = createContext({ state: { route, auth: upUser() } });
  const check = gate.runRequest(ctx, () => gate.auth.verify(upUser(), config));
  await expect(check).rejects.toThrow('Authorization unavailable');
  expect(gate.log.error).toHaveBeenCalledOnce();
});
