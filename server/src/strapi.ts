import type services from '#server/services';

type Services = typeof services;

type RelationKind =
  | 'oneToOne'
  | 'oneToMany'
  | 'manyToOne'
  | 'manyToMany'
  | 'morphOne'
  | 'morphMany'
  | 'morphToOne'
  | 'morphToMany';

export interface Attribute {
  type: string;
  private?: boolean;
  /** Only on `relation` attributes. */
  relation?: RelationKind;
  /** UID of the related type. Absent on `morphToOne` and `morphToMany`. */
  target?: string;
  /** The field of the related type that holds the other side of the relation. */
  inversedBy?: string;
  mappedBy?: string;
  morphBy?: string;
  /** False on relations that Strapi stores in a column, such as `createdBy`. */
  useJoinTable?: boolean;
  /** A value, or a function that returns one. */
  default?: unknown;
  /** False when the content API ignores submitted values. */
  writable?: boolean;
  visible?: boolean;
  pluginOptions?: { i18n?: { localized?: boolean } };
}

export interface ContentType {
  uid: string;
  kind: 'collectionType' | 'singleType';
  info: { pluralName: string; singularName: string; displayName: string };
  options?: {
    draftAndPublish?: boolean;
    /** Fields that are private without `private` on the field itself. */
    privateAttributes?: string[];
  };
  attributes: Record<string, Attribute>;
}

export interface Component {
  /** Also the name of its GraphQL type. */
  globalId: string;
  attributes: Record<string, Attribute>;
}

export interface Role {
  type: string;
  name: string;
}

export interface Entity extends Record<string, unknown> {
  id: number | string;
  documentId?: string;
}

export interface User extends Entity {
  email: string;
  username: string;
  role?: Role | null;
}

interface LifecycleEvent<Result> {
  model: { uid: string };
  result: Result;
}

export interface BeforeWriteEvent {
  /** The arguments of the write. Strapi uses them after the hook, so a hook can change them. */
  params: { select?: string | string[] };
}

export interface Lifecycle<Result> {
  models?: string[];
  beforeCreate?(event: BeforeWriteEvent): void;
  beforeUpdate?(event: BeforeWriteEvent): void;
  afterCreate?(event: LifecycleEvent<Result>): Promise<void>;
  afterUpdate?(event: LifecycleEvent<Result>): Promise<void>;
  afterDelete?(event: LifecycleEvent<Result>): Promise<void>;
}

export interface Transaction {
  /** Runs the callback after the commit of the outermost transaction, and never after a rollback. */
  onCommit(callback: () => Promise<void>): void;
}

export interface Store {
  /** Resolves to null when nothing is stored under the key. */
  get(options: { key: string }): Promise<unknown>;
  set(options: { key: string; value: unknown }): Promise<unknown>;
  delete(options: { key: string }): Promise<unknown>;
}

type Where = Record<string, unknown>;

/** Relations to load by name, whole or with some of the fields of the related rows. */
export type PopulateMap = Record<string, true | { select: readonly string[] }>;

export interface FindOneParams {
  where?: Where;
  select?: readonly string[];
  /** Relations are left out of the rows unless they are named here. */
  populate?: readonly string[] | PopulateMap;
  orderBy?: Record<string, 'asc' | 'desc'>;
}

export interface FindManyParams extends FindOneParams {
  limit?: number;
  offset?: number;
}

export interface Query<Result> {
  findOne(params: FindOneParams): Promise<Result | null>;
  findMany(params: FindManyParams): Promise<Result[]>;
  count(params: { where?: Where }): Promise<number>;
}

/** A row of the store that `strapi.store()` reads and writes. */
export interface StoreRow {
  id: number;
  key: string;
  value: string;
}

export interface StoreQuery extends Query<StoreRow> {
  /** Resolves to null when another Strapi instance has deleted the row already. */
  create(params: { data: Omit<StoreRow, 'id'> & { type: string } }): Promise<StoreRow | null>;
  deleteMany(params: { where: Where }): Promise<unknown>;
}

export interface ControllerContext {
  params: { uid: string };
  request: {
    body: {
      apiKey?: unknown;
      pdpUrl?: unknown;
      mappings?: unknown;
      excludedResources?: unknown;
      config?: unknown;
      roles?: unknown;
    };
  };
  body: unknown;
  badRequest(message: string): void;
  notFound(message: string): void;
}

export interface AuthConfig {
  scope?: string | string[];
  strategies?: string[];
}

/** What the auth service keeps in `ctx.state.auth` for an authenticated request. */
export interface AuthInfo {
  strategy: { name: string };
  /** The Users & Permissions user or the API token. Null for an anonymous request. */
  credentials?: { id: number | string } | null;
  ability?: unknown;
}

export interface AuthService {
  /**
   * Finds out who sends the request, sets `ctx.state.auth` and calls `next`, which runs `verify`,
   * the policies and the controller. Strapi calls it for every REST route and for GraphQL.
   */
  authenticate(ctx: RequestContext, next: () => Promise<unknown>): Promise<unknown>;
  /**
   * Rejects a request that Strapi does not allow. Strapi calls it with the `config.auth` object
   * of the route, then with new `{ scope }` objects for relations and GraphQL fields.
   */
  verify(auth: AuthInfo | undefined, config?: AuthConfig | false): Promise<unknown>;
}

export interface Route {
  method: string;
  path: string;
  /** `<controller>.<action>`, with or without the `api::<folder>.` prefix, or functions. */
  handler: unknown;
  /** Strapi adds `auth.scope` to every route with a string handler that does not set it. */
  config?: { auth?: AuthConfig | false };
}

/** The Koa context of a request. The router and the body parser add the optional members. */
export interface RequestContext {
  method: string;
  path: string;
  query: Record<string, unknown>;
  params?: Record<string, string | undefined>;
  request: {
    url: string;
    method: string;
    headers: { authorization?: string };
    body?: unknown;
  };
  state: { route?: Route; auth?: AuthInfo } & Record<string, unknown>;
  status: number;
  body: unknown;
  /** Strapi's own error responses. They set the status and a JSON body. */
  forbidden(): void;
  serviceUnavailable(message: string): void;
}

type FieldResolver = (
  parent: unknown,
  args: Record<string, unknown>,
  context: { state: RequestContext['state'] },
  info: unknown,
) => unknown;

/** Runs before the resolver of a GraphQL field, which it calls as `next`. */
export type FieldMiddleware = (
  ...args: [...Parameters<FieldResolver>, next: FieldResolver]
) => unknown;

/** The options of a Nexus plugin. */
export interface NexusPluginConfig {
  name: string;
  /** Called for every field of the GraphQL schema. */
  onCreateFieldResolver(field: {
    parentTypeConfig: { name: string };
    fieldConfig: {
      name: string;
      /** Strapi adds the content type to the mutations that it generates. */
      extensions?: { strapi?: { contentType?: { uid: string } } };
    };
  }): FieldMiddleware | undefined;
}

export interface GraphqlExtension {
  /** The callback runs when the schema is built, after every `register()`. */
  use(
    configure: (tools: { nexus: { plugin(config: NexusPluginConfig): unknown } }) => {
      plugins: unknown[];
    },
  ): void;
}

export interface DocumentContext {
  uid: string;
  contentType: ContentType;
  /** The Document Service method, such as `create`, `clone`, `delete` or `publish`. */
  action: string;
  params: Record<string, unknown>;
}

export type DocumentMiddleware = (
  ctx: DocumentContext,
  next: () => Promise<unknown>,
) => Promise<unknown>;

/** An admin permission of the `plugins` section. Its ID is `plugin::<pluginName>.<uid>`. */
export interface PermissionAction {
  section: 'plugins';
  pluginName: string;
  displayName: string;
  uid: string;
  subCategory?: string;
}

// Only the host APIs the plugin uses, so developing it does not install an entire CMS.
export interface Strapi {
  contentTypes: Record<string, ContentType>;
  contentType(uid: string): ContentType | undefined;
  components: Record<string, Component>;
  /** Keyed by API folder. Routers are plain objects from bootstrap on, not in `register()`. */
  apis: Record<string, { routes: Record<string, { routes?: Route[] }> }>;
  /** Names of fields that are private in every type, from `config/api`. */
  config: { get(path: 'api.responses.privateAttributes'): string[] | undefined };
  log: { info(message: string): void; warn(message: string): void; error(message: string): void };
  get(name: 'auth'): AuthService;
  requestContext: {
    get(): RequestContext | undefined;
    /** Makes `get()` return the context in everything that the callback starts. */
    run<Result>(ctx: RequestContext, callback: () => Promise<Result>): Promise<Result>;
  };
  /** Returns a function that removes the middleware. */
  documents: { use(middleware: DocumentMiddleware): () => void };
  /** Without the i18n plugin no type is localized and the default locale is null. */
  localization: {
    isLocalizedContentType(contentType: ContentType): boolean;
    getDefaultLocale(): Promise<string | null>;
  };
  store(options: { type: string; name: string }): Store;
  service(uid: 'admin::permission'): {
    actionProvider: { registerMany(actions: PermissionAction[]): Promise<unknown> };
  };
  plugin(name: 'permit-strapi'): {
    config(key: string): unknown;
    service<Name extends keyof Services>(name: Name): ReturnType<Services[Name]>;
  };
  /** Undefined when the GraphQL plugin is not installed. */
  plugin(name: 'graphql'): { service(name: 'extension'): GraphqlExtension } | undefined;
  db: {
    query(uid: 'strapi::core-store'): StoreQuery;
    query(uid: 'plugin::users-permissions.user'): Query<User>;
    query(uid: 'plugin::users-permissions.role'): Query<Role>;
    query(uid: string): Query<Entity>;
    lifecycles: { subscribe<Result>(lifecycle: Lifecycle<Result>): void };
    /** Joins the current transaction when there is one. */
    transaction<Result>(callback: (transaction: Transaction) => Promise<Result>): Promise<Result>;
  };
}
