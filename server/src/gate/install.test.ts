import { describe, expect, it } from 'vitest';
import type { RequestContext } from '#server/strapi';
import { article, COMMENT, setupGate, upUser } from '#server/test/gate';
import { ARTICLE, createContext, createHost, USER } from '#server/test/host';
import { installGate } from '#server/gate/install';

/** Strapi verifies relations with a new object, during the controller. */
const verifyIn = (gate: ReturnType<typeof setupGate>, ...scopes: string[]) =>
  async function controller(ctx: RequestContext) {
    for (const scope of scopes) await gate.auth.verify(ctx.state.auth, { scope: [scope] });
  };

describe('who and what Permit decides on', () => {
  it('denies a signed-in user with a 403 before the controller runs', async () => {
    const gate = setupGate();
    const ctx = await gate.request({ action: 'create', method: 'POST' });
    expect(ctx.status).toBe(403);
    expect(gate.controller).not.toHaveBeenCalled();
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'create', type: 'article' }]);
    expect(gate.log.error).not.toHaveBeenCalled();
  });

  it('lets an allowed request through', async () => {
    const gate = setupGate({ allow: () => true });
    const ctx = await gate.request({ uid: COMMENT });
    expect(ctx.status).toBe(200);
    expect(gate.controller).toHaveBeenCalledOnce();
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'find', type: 'blog_comment' }]);
  });

  it('asks Strapi first, and keeps its refusal', async () => {
    const gate = setupGate({ allow: () => true });
    gate.verify.mockRejectedValue(new Error('Strapi says no'));
    await expect(gate.request()).rejects.toThrow('Strapi says no');
    expect(gate.checks).toEqual([]);
  });

  it('returns what Strapi returns', async () => {
    const gate = setupGate({ allow: () => true });
    gate.verify.mockResolvedValue('result');
    const config = { scope: [`${ARTICLE}.find`] };
    await expect(gate.auth.verify(upUser(), config)).resolves.toBe('result');
    await expect(gate.auth.verify(undefined, false)).resolves.toBe('result');
  });

  it.each([
    ['an anonymous visitor', { ...upUser(), credentials: null }],
    ['an API token', { strategy: { name: 'api-token' }, credentials: { id: 1 } }],
    ['an administrator', { strategy: { name: 'admin' }, credentials: { id: 1 } }],
    ['nobody', undefined],
  ])('leaves %s to Strapi', async (_name, auth) => {
    const gate = setupGate();
    await gate.auth.verify(auth, { scope: [`${ARTICLE}.find`] });
    expect(gate.verify).toHaveBeenCalledOnce();
    expect(gate.checks).toEqual([]);
  });

  it.each([
    ['a plugin', 'plugin::users-permissions.user.find'],
    ['a controller without a content type', 'api::health.health.find'],
    ['an inherited property', 'constructor.find'],
    ['an empty list of scopes', undefined],
  ])('leaves %s to Strapi', async (_name, scope) => {
    const gate = setupGate();
    const ctx = await gate.request({ scope: scope ? [scope] : [] });
    expect(ctx.status).toBe(200);
    expect(gate.checks).toEqual([]);
  });

  it('leaves a route without scopes to Strapi', async () => {
    const gate = setupGate();
    await gate.auth.verify(upUser(), {});
    expect(gate.checks).toEqual([]);
  });

  it('leaves an excluded type to Strapi', async () => {
    const gate = setupGate({ stored: { excludedResources: [ARTICLE] } });
    expect((await gate.request()).status).toBe(200);
    expect((await gate.request({ uid: COMMENT })).status).toBe(403);
  });

  it('leaves everything to Strapi while the plugin is not connected', async () => {
    const host = createHost({ permit: null });
    installGate(host.strapi);
    await host.auth.verify(upUser(), { scope: [`${ARTICLE}.find`] });
    expect(host.verify).toHaveBeenCalledOnce();
  });
});

describe('the user', () => {
  it('sends the mapped fields as they are in the database', async () => {
    const gate = setupGate({
      stored: { userAttributeMappings: ['region'] },
      rows: { [USER]: [{ id: 1, region: 'eu', email: 'private@example.test' }] },
    });
    await gate.request({ uid: COMMENT });
    expect(gate.checks[0]).toMatchObject({
      user: 'strapi-1',
      userAttributes: { region: 'eu', strapiId: 1 },
    });
    expect(gate.checks[0]?.userAttributes).not.toHaveProperty('email');
  });

  it('refuses a user that no longer exists', async () => {
    const gate = setupGate({
      allow: () => true,
      stored: { userAttributeMappings: ['region'] },
    });
    expect((await gate.request({ uid: COMMENT })).status).toBe(503);
    expect(gate.checks).toEqual([]);
  });

  it('does not carry a decision over to another user or request', async () => {
    const gate = setupGate({ allow: ({ user }) => user === 'strapi-1' });
    const statuses = await Promise.all(
      [1, 2, 1].map(async (user) => (await gate.request({ uid: COMMENT, user })).status),
    );
    expect(statuses).toEqual([200, 403, 200]);
    expect(gate.checks).toHaveLength(3);
  });
});

describe('relations, GraphQL fields and routes with several scopes', () => {
  it('checks the type, without a key or attributes, once per request', async () => {
    const gate = setupGate({ allow: () => true, mapped: { [ARTICLE]: ['region'] } });
    const controller = verifyIn(gate, `${ARTICLE}.find`, `${ARTICLE}.find`, `${ARTICLE}.update`);
    await gate.request({ uid: COMMENT, controller });
    expect(gate.checks.slice(1)).toEqual([
      { user: 'strapi-1', action: 'find', type: 'article' },
      { user: 'strapi-1', action: 'update', type: 'article' },
    ]);
  });

  it('rejects a denied relation with an error that Strapi knows', async () => {
    const gate = setupGate({ allow: ({ type }) => type === 'blog_comment' });
    let caught: unknown;
    await gate.request({
      uid: COMMENT,
      controller: async (ctx) => {
        caught = await gate.auth
          .verify(ctx.state.auth, { scope: [`${ARTICLE}.find`] })
          .catch((error: unknown) => error);
      },
    });
    expect(caught).toMatchObject({
      name: 'ForbiddenError',
      message: 'Forbidden',
      details: {},
      [Symbol.for('strapi.errors.class:ForbiddenError')]: true,
      [Symbol.for('strapi.errors.class:ApplicationError')]: true,
    });
  });

  it.each([
    ['both', () => true, 200],
    ['the first', ({ type }: { type: string }) => type === 'article', 403],
    ['the second', ({ type }: { type: string }) => type === 'blog_comment', 403],
  ])('checks every scope of a route when %s is allowed', async (_name, allow, status) => {
    const gate = setupGate({ allow, mapped: { [ARTICLE]: ['region'] } });
    const ctx = await gate.request({ scope: [`${ARTICLE}.find`, `${COMMENT}.find`] });
    expect(ctx.status).toBe(status);
    expect(gate.checks[0]).toEqual({ user: 'strapi-1', action: 'find', type: 'article' });
  });

  it('skips an excluded type but checks the other scopes', async () => {
    const gate = setupGate({ stored: { excludedResources: [ARTICLE] } });
    const ctx = await gate.request({ scope: [`${ARTICLE}.find`, `${COMMENT}.find`] });
    expect(ctx.status).toBe(403);
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'find', type: 'blog_comment' }]);
  });

  it('also checks outside a request', async () => {
    const gate = setupGate();
    const check = gate.auth.verify(upUser(), { scope: [`${ARTICLE}.find`] });
    await expect(check).rejects.toThrow('Forbidden');
  });
});

it('remembers a failed check of a route that runs another one', async () => {
  const gate = setupGate({
    allow: () => {
      throw new Error('down');
    },
  });
  const auth = { scope: [`${ARTICLE}.find`] };
  const route = { method: 'GET', path: '/', handler: '', config: {} };
  const ctx = createContext({ state: { route, auth: upUser() } });
  const outer = async () => {
    await gate.auth.authenticate(ctx, async () => {});
    await expect(gate.auth.verify(ctx.state.auth, auth)).rejects.toThrow('unavailable');
    ctx.body = { data: null };
  };
  await gate.runRequest(ctx, () => gate.auth.authenticate(ctx, outer));
  expect(ctx.status).toBe(503);
});

it('finishes a route once when Strapi nests it in another one', async () => {
  const rows = { [ARTICLE]: [article(1, { region: 'eu' }), article(2, { region: 'us' })] };
  const gate = setupGate({
    rows,
    allow: ({ attributes }) => attributes?.['region'] === 'eu',
    mapped: { [ARTICLE]: ['region'] },
  });
  const config = { scope: [`${ARTICLE}.find`] };
  const ctx = createContext({ state: { auth: upUser() } });
  // The route of the static files calls the router again, inside its own authentication.
  const api = () =>
    gate.auth.authenticate(ctx, async () => {
      ctx.state.route = { method: 'GET', path: '/', handler: '', config: { auth: config } };
      await gate.auth.verify(ctx.state.auth, config);
      ctx.body = { data: [article(1), article(2)], meta: {} };
    });
  await gate.runRequest(ctx, () => gate.auth.authenticate(ctx, api));
  expect(ctx.body).toEqual({ data: [article(1)], meta: {} });
  expect(gate.checks).toHaveLength(2);
});

describe('a request that a middleware continues in a callback', () => {
  const rows = { [ARTICLE]: [article(1, { region: 'us' }), article(2, { region: 'eu' })] };
  const setup = () =>
    setupGate({
      rows,
      allow: ({ attributes }) => attributes?.['region'] !== 'us',
      mapped: { [ARTICLE]: ['region'] },
    });
  const config = { scope: [`${ARTICLE}.delete`] };
  const deletion = (id: string) =>
    createContext({
      method: 'DELETE',
      params: { id },
      state: {
        auth: upUser(),
        route: { method: 'DELETE', path: '/', handler: '', config: { auth: config } },
      },
    });
  const run = (gate: ReturnType<typeof setup>, ctx: RequestContext) =>
    gate.auth.authenticate(ctx, () => gate.auth.verify(ctx.state.auth, config));

  it('is decided by its own document when the callback belongs to no request', async () => {
    const gate = setup();
    await expect(run(gate, deletion('doc1'))).rejects.toThrow('Forbidden');
    expect(gate.checks).toMatchObject([{ key: 'doc1', attributes: { region: 'us' } }]);
  });

  it('is decided by its own document when the callback belongs to another request', async () => {
    const gate = setup();
    const other = gate.runRequest(deletion('doc2'), () => run(gate, deletion('doc1')));
    await expect(other).rejects.toThrow('Forbidden');
    expect(gate.checks).toMatchObject([{ key: 'doc1', attributes: { region: 'us' } }]);
  });
});
