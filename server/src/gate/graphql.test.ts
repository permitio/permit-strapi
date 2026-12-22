import { describe, expect, it, vi } from 'vitest';
import type {
  AuthInfo,
  FieldMiddleware,
  GraphqlExtension,
  NexusPluginConfig,
} from '#server/strapi';
import { COMMENT, type GateOptions, setupGate, upUser } from '#server/test/gate';
import { ARTICLE, contentType, createContext, USER } from '#server/test/host';

const LINK = 'ComponentSharedLink';
const components = {
  'shared.link': {
    globalId: LINK,
    attributes: {
      label: { type: 'string' },
      article: { type: 'relation', relation: 'oneToOne', target: ARTICLE },
      articles: { type: 'relation', relation: 'oneToMany', target: ARTICLE },
      own_connection: { type: 'relation', relation: 'oneToOne', target: ARTICLE },
      owner: { type: 'relation', relation: 'oneToOne', target: USER },
      any: { type: 'relation', relation: 'morphToOne' },
    },
  },
} satisfies GateOptions['components'];

/** Builds the schema as the GraphQL plugin does, and resolves one of its fields in a request. */
function setup(options: GateOptions = {}) {
  let plugins: NexusPluginConfig[] = [];
  const graphql: GraphqlExtension = {
    use(configure) {
      plugins = configure({ nexus: { plugin: (config) => config } }).plugins as NexusPluginConfig[];
    },
  };
  const gate = setupGate({ components, graphql, ...options });
  const guardOf = (type: string, field: string, uid?: string): FieldMiddleware | undefined =>
    plugins[0]?.onCreateFieldResolver({
      parentTypeConfig: { name: type },
      fieldConfig: {
        name: field,
        ...(uid && { extensions: { strapi: { contentType: { uid } } } }),
      },
    });

  async function run(
    guard: FieldMiddleware | undefined,
    args: Record<string, unknown>,
    auth: AuthInfo,
  ) {
    const ctx = createContext({ method: 'POST', path: '/graphql', state: { auth } });
    const resolver = vi.fn(() => 'related');
    const answer: { value?: unknown; error?: unknown } = {};
    await gate.auth.authenticate(ctx, async () => {
      try {
        const context = { state: ctx.state };
        answer.value = await guard?.('parent', args, context, 'info', resolver);
      } catch (error) {
        answer.error = error;
      }
    });
    return { ctx, resolver, answer };
  }
  return {
    ...gate,
    guardOf,
    resolve: (field: string, auth = upUser()) => run(guardOf(LINK, field), { limit: 1 }, auth),
    mutate: (uid: string, args: Record<string, unknown>, auth = upUser()) =>
      run(guardOf('Mutation', 'anyName', uid), args, auth),
  };
}

it.each(['article', 'articles', 'articles_connection', 'own_connection'])(
  'refuses the relation %s of a component when its type is denied',
  async (field) => {
    const gate = setup();
    const { answer, resolver } = await gate.resolve(field);
    expect(answer.error).toMatchObject({ name: 'ForbiddenError' });
    expect(resolver).not.toHaveBeenCalled();
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'find', type: 'article' }]);
  },
);

it('resolves an allowed relation with the arguments of the field', async () => {
  const { answer, resolver } = await setup({ allow: () => true }).resolve('article');
  expect(answer).toEqual({ value: 'related' });
  expect(resolver).toHaveBeenCalledWith('parent', { limit: 1 }, expect.anything(), 'info');
});

it('answers with a 503 when there is no decision', async () => {
  const gate = setup({
    allow: () => {
      throw new Error('down');
    },
  });
  const { answer, ctx, resolver } = await gate.resolve('article');
  expect(answer.error).toMatchObject({ name: 'ForbiddenError' });
  expect(resolver).not.toHaveBeenCalled();
  expect(ctx.status).toBe(503);
});

it.each([
  ['an anonymous visitor', 'article', { ...upUser(), credentials: null }, []],
  ['a relation to a plugin', 'owner', upUser(), []],
  ['a relation to an excluded type', 'article', upUser(), [ARTICLE]],
])('leaves %s to Strapi', async (_name, field, auth, excludedResources) => {
  const gate = setup({ stored: { excludedResources } });
  expect((await gate.resolve(field, auth)).answer).toEqual({ value: 'related' });
  expect(gate.checks).toEqual([]);
});

it.each([
  ['another field of a component', LINK, 'label'],
  ['a relation that Strapi filters by the type of each row', LINK, 'any'],
  ['an unknown field', LINK, 'constructor'],
  ['a content type, whose relations have a scope', 'Article', 'owner'],
])('does not touch %s', (_name, type, field) => {
  expect(setup().guardOf(type, field)).toBeUndefined();
});

describe('the data of a mutation', () => {
  const AUTHOR = 'api::author.author';
  const types = [
    contentType(AUTHOR, {
      name: { type: 'string' },
      articles: { type: 'relation', relation: 'oneToMany', target: ARTICLE, mappedBy: 'author' },
    }),
    contentType(ARTICLE, {
      author: { type: 'relation', relation: 'manyToOne', target: AUTHOR, inversedBy: 'articles' },
    }),
  ];
  const mapped = { [ARTICLE]: ['author'] };
  const denied = { name: 'ForbiddenError' };

  it('needs update on a type whose selected relation changes', async () => {
    const gate = setup({ types, mapped });
    const { answer, resolver } = await gate.mutate(AUTHOR, { data: { articles: ['1'] } });
    expect(answer.error).toMatchObject(denied);
    expect(resolver).not.toHaveBeenCalled();
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'update', type: 'article' }]);
  });

  it('passes on what the user may change', async () => {
    const gate = setup({ types, mapped, allow: ({ action }) => action === 'update' });
    const args = { documentId: 'doc1', data: { articles: ['1'] } };
    const { answer, resolver } = await gate.mutate(AUTHOR, args);
    expect(answer).toEqual({ value: 'related' });
    expect(resolver).toHaveBeenCalledWith('parent', args, expect.anything(), 'info');
  });

  it.each([
    ['another field', { data: { name: 'x' } }],
    ['no data', { documentId: 'doc1' }],
  ])('asks nothing more for %s', async (_name, args) => {
    const gate = setup({ types, mapped });
    expect((await gate.mutate(AUTHOR, args)).answer).toEqual({ value: 'related' });
    expect(gate.checks).toEqual([]);
  });

  it.each([[], [ARTICLE]])(
    'refuses columns of a join table, excluded types: %s',
    async (...uids) => {
      const gate = setup({ allow: () => true, stored: { excludedResources: uids } });
      const zone = [{ __component: 'shared.link', articles: [{ id: 1, __pivot: { link_id: 2 } }] }];
      const { answer, resolver } = await gate.mutate(ARTICLE, { data: { zone } });
      expect(answer.error).toMatchObject(denied);
      expect(resolver).not.toHaveBeenCalled();
    },
  );

  it('is left to Strapi for an anonymous visitor and while there is no connection', async () => {
    const args = { data: { articles: ['1'] } };
    const visitor = { ...upUser(), credentials: null };
    const gate = setup({ types, mapped });
    expect((await gate.mutate(AUTHOR, args, visitor)).answer).toEqual({ value: 'related' });
    const unconnected = setup({ types, mapped, permit: null });
    expect((await unconnected.mutate(AUTHOR, args)).answer).toEqual({ value: 'related' });
  });

  it.each([
    ['of a plugin', USER],
    ['without a content type', undefined],
  ])('does not touch a mutation %s', (_name, uid) => {
    expect(setup().guardOf('Mutation', 'any', uid)).toBeUndefined();
  });
});

it('works without the GraphQL plugin', async () => {
  const gate = setupGate({ components, allow: () => true });
  expect((await gate.request({ uid: COMMENT })).status).toBe(200);
});
