import { AsyncLocalStorage } from 'node:async_hooks';
import { vi } from 'vitest';
import services from '#server/services';
import type {
  Attribute,
  AuthService,
  ContentType,
  DocumentContext,
  DocumentMiddleware,
  Entity,
  GraphqlExtension,
  Lifecycle,
  PermissionAction,
  RequestContext,
  Store,
  Strapi,
} from '#server/strapi';
import { createEnvironment, type FakeEnvironment } from '#server/test/environment';
import { createQuery } from '#server/test/query';

export const ARTICLE = 'api::article.article';
export const USER = 'plugin::users-permissions.user';
export const ROLE = 'plugin::users-permissions.role';
export const CONNECTION = { apiKey: 'local-example-key', pdpUrl: 'http://localhost:7766' };

/** Builds a content type named after its UID, such as `api::blog.post`. */
export function contentType(
  uid: string,
  attributes: Record<string, Attribute> = {},
  overrides: Partial<ContentType> = {},
): ContentType {
  const name = uid.split('.').at(-1) ?? uid;
  return {
    uid,
    kind: 'collectionType',
    info: { singularName: name, pluralName: `${name}s`, displayName: name },
    options: { draftAndPublish: false },
    attributes,
    ...overrides,
  };
}

/** The types of every host: articles, and the Users & Permissions user and role. */
const defaultContentTypes = () => [
  contentType(ARTICLE, {
    title: { type: 'string' },
    region: { type: 'string' },
    owner: { type: 'relation', relation: 'manyToOne', target: USER },
    editors: { type: 'relation', relation: 'manyToMany', target: USER },
    secret: { type: 'string', private: true },
  }),
  contentType(USER, {
    username: { type: 'string' },
    email: { type: 'email' },
    region: { type: 'string' },
    password: { type: 'password', private: true },
    resetPasswordToken: { type: 'string', private: true },
    confirmationToken: { type: 'string', private: true },
    provider: { type: 'string' },
    confirmed: { type: 'boolean' },
    blocked: { type: 'boolean' },
    role: { type: 'relation', relation: 'manyToOne', target: ROLE },
  }),
  contentType(ROLE, { name: { type: 'string' }, type: { type: 'string' } }),
];

export interface HostOptions {
  /** Added to the default types. A type with the UID of a default type replaces it. */
  contentTypes?: ContentType[];
  /** Database rows by UID, with their relations populated. */
  rows?: Record<string, Entity[]>;
  /** Stored plugin settings by store key. */
  stored?: Record<string, unknown>;
  /** The plugin options of `config/plugins`. */
  config?: Record<string, unknown>;
  /** The `responses.privateAttributes` of `config/api`: names that are private in every type. */
  privateAttributes?: string[];
  /** Routes by API folder and router name. */
  apis?: Strapi['apis'];
  components?: Strapi['components'];
  /** The extension service of the GraphQL plugin, which is not installed by default. */
  graphql?: GraphqlExtension;
  /** UIDs of the localized types. The default locale is `en`. */
  localized?: string[];
  /**
   * What `getClient()` and `createClient()` return. By default an empty environment that denies.
   * Null is a plugin that is not connected. `real` uses the client service with the Permit SDK.
   */
  permit?: FakeEnvironment | null | 'real';
}

/** A fake Strapi with the real plugin services, and handles on everything it recorded. */
export function createHost(options: HostOptions = {}) {
  const { rows = {}, config = {}, apis = {}, components = {}, localized = [] } = options;
  const { graphql, privateAttributes } = options;
  const contentTypes = Object.fromEntries(
    [...defaultContentTypes(), ...(options.contentTypes ?? [])].map((type) => [type.uid, type]),
  );

  const stored = new Map(Object.entries(options.stored ?? {}));
  const store = {
    // Like the core store, returns a new copy of the JSON that was saved.
    get: vi.fn<Store['get']>(async ({ key }) => structuredClone(stored.get(key)) ?? null),
    set: vi.fn<Store['set']>(async ({ key, value }) => {
      const json = JSON.stringify(value);
      stored.set(key, JSON.parse(json));
    }),
    delete: vi.fn<Store['delete']>(async ({ key }) => {
      stored.delete(key);
    }),
  };

  const permit = options.permit === undefined ? createEnvironment() : options.permit;
  const verify = vi.fn<AuthService['verify']>(async () => {});
  const authenticate = vi.fn<AuthService['authenticate']>(async (_ctx, next) => next());
  const auth: AuthService = { authenticate, verify };
  const requests = new AsyncLocalStorage<RequestContext>();
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const registered = {
    documents: [] as DocumentMiddleware[],
    lifecycles: [] as Lifecycle<unknown>[],
    permissions: [] as PermissionAction[],
  };

  const queries = new Map<string, ReturnType<typeof createQuery>>();
  function query(uid: string) {
    const existing = queries.get(uid);
    if (existing) return existing;
    const created = createQuery(rows[uid] ?? [], contentTypes[uid]);
    queries.set(uid, created);
    return created;
  }

  const instances = new Map<string, unknown>();
  function service<Name extends keyof typeof services>(name: Name) {
    if (!instances.has(name)) {
      const fakeClient = { createClient: () => permit, getClient: async () => permit };
      const isFake = name === 'client' && permit !== 'real';
      instances.set(name, isFake ? fakeClient : services[name]({ strapi }));
    }
    return instances.get(name) as ReturnType<(typeof services)[Name]>;
  }

  const transactions = new AsyncLocalStorage<(() => Promise<void>)[]>();
  const background = new Set<Promise<void>>();

  /** Like the real one: runs the callbacks after the outermost commit and does not wait for them. */
  const transaction: Strapi['db']['transaction'] = async (callback) => {
    const outer = transactions.getStore();
    if (outer) return callback({ onCommit: (hook) => outer.push(hook) });
    const hooks: (() => Promise<void>)[] = [];
    const result = await transactions.run(hooks, () =>
      callback({ onCommit: (hook) => hooks.push(hook) }),
    );
    for (const hook of hooks) {
      const running = hook().finally(() => background.delete(running));
      background.add(running);
    }
    return result;
  };

  const plugins: Record<string, unknown> = {
    'permit-strapi': { config: (key: string) => config[key], service },
    graphql: graphql && { service: () => graphql },
  };

  const strapi: Strapi = {
    contentTypes,
    contentType: (uid) => contentTypes[uid],
    components,
    apis,
    log,
    get: () => auth,
    requestContext: {
      get: () => requests.getStore(),
      run: async (ctx, callback) => requests.run(ctx, callback),
    },
    documents: {
      use(middleware) {
        registered.documents.push(middleware);
        return () => {};
      },
    },
    localization: {
      isLocalizedContentType: ({ uid }) => localized.includes(uid),
      getDefaultLocale: async () => (localized.length > 0 ? 'en' : null),
    },
    store({ type, name }) {
      // Settings under any other name would not be found after an upgrade.
      if (type !== 'plugin' || name !== 'permit-strapi') throw new Error('Unknown store');
      return store;
    },
    config: { get: () => privateAttributes },
    service: () => ({
      actionProvider: {
        registerMany: async (actions) => registered.permissions.push(...actions),
      },
    }),
    plugin: ((name: string) => plugins[name]) as Strapi['plugin'],
    db: {
      query: query as unknown as Strapi['db']['query'],
      lifecycles: {
        subscribe: (lifecycle) => registered.lifecycles.push(lifecycle as Lifecycle<unknown>),
      },
      transaction,
    },
  };

  /** Calls the registered database lifecycle hooks, as Strapi does after it has written a row. */
  async function emit(
    hook: Extract<keyof Lifecycle<unknown>, `after${string}`>,
    uid: string,
    row: object,
  ) {
    for (const lifecycle of registered.lifecycles) {
      if (lifecycle.models && !lifecycle.models.includes(uid)) continue;
      await lifecycle[hook]?.({ model: { uid }, result: row });
    }
  }

  /** Runs a Document Service call through the registered middlewares. */
  async function runDocument(
    uid: string,
    action: string,
    write: () => Promise<unknown> = async () => null,
  ) {
    const type = contentTypes[uid];
    if (!type) throw new Error(`The fake Strapi has no type ${uid}`);
    const ctx: DocumentContext = { uid, contentType: type, action, params: {} };
    let next = write;
    for (const middleware of registered.documents.toReversed()) {
      const inner = next;
      next = () => middleware(ctx, inner);
    }
    return next();
  }

  return {
    strapi,
    service,
    emit,
    runDocument,
    transaction,
    /** Waits for everything that runs after a commit. */
    async settle() {
      while (background.size > 0) await Promise.all(background);
    },
    /** The raw stored settings, by store key. */
    stored,
    store,
    /** The mocks behind `strapi.db.query(uid)`. */
    query,
    /** The object that `strapi.get('auth')` returns, and its original mocks. */
    auth,
    authenticate,
    verify,
    log,
    registered,
    /** Runs a callback as Strapi does during a request, so `requestContext.get()` returns `ctx`. */
    runRequest: <Result>(ctx: RequestContext, callback: () => Result) =>
      requests.run(ctx, callback),
  };
}

export type Host = ReturnType<typeof createHost>;

function respondError(ctx: RequestContext, status: number, name: string, message: string) {
  ctx.status = status;
  ctx.body = { data: null, error: { status, name, message, details: {} } };
}

/** Builds a GET request context for the content API. Pass what the test depends on. */
export function createContext(overrides: Partial<RequestContext> = {}): RequestContext {
  const { method = 'GET', path = '/api/articles' } = overrides;
  return {
    method,
    path,
    query: {},
    params: {},
    request: { url: path, method, headers: {} },
    state: {},
    status: 200,
    body: undefined,
    forbidden() {
      respondError(this, 403, 'ForbiddenError', 'Forbidden');
    },
    serviceUnavailable(message) {
      respondError(this, 503, 'ServiceUnavailableError', message);
    },
    ...overrides,
  };
}
