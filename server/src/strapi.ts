import type { IPermitClient } from 'permitio';
import type services from '#server/services';

type Services = typeof services;

interface ContentType {
  uid: string;
  kind: string;
  info: { pluralName: string; singularName: string; displayName: string };
  attributes: Record<string, { type: string; private?: boolean }>;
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
  role?: Role;
}

interface LifecycleEvent<Result> {
  model: { uid: string };
  result: Result;
}

interface Lifecycle<Result> {
  models?: string[];
  afterCreate?(event: LifecycleEvent<Result>): Promise<void>;
  afterUpdate?(event: LifecycleEvent<Result>): Promise<void>;
  afterDelete?(event: LifecycleEvent<Result>): Promise<void>;
}

export interface Store {
  get(options: { key: string }): Promise<unknown>;
  set(options: { key: string; value: unknown }): Promise<void>;
  delete(options: { key: string }): Promise<void>;
}

interface Query<Result> {
  findOne(input: { where: Record<string, unknown>; populate: string[] }): Promise<Result | null>;
  findMany(input: { where?: Record<string, unknown>; populate?: string[] }): Promise<Result[]>;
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

export interface RequestContext {
  request: { url: string; method: string; headers: { authorization?: string } };
  status: number;
  body: unknown;
}

// Only the host APIs the plugin uses, so developing it does not install an entire CMS.
export interface Strapi {
  permit?: IPermitClient | null;
  contentTypes: Record<string, ContentType>;
  log: { info(message: string): void; warn(message: string): void; error(message: string): void };
  server: {
    use(middleware: (ctx: RequestContext, next: () => Promise<void>) => Promise<void>): void;
  };
  store(options: { type: string; name: string }): Store;
  plugin(name: 'permit-strapi'): {
    service<Name extends keyof Services>(name: Name): ReturnType<Services[Name]>;
  };
  plugin(name: 'users-permissions'): {
    service(name: 'jwt'): { verify(token: string): Promise<{ id: number | string }> };
  };
  db: {
    query(uid: 'plugin::users-permissions.user'): Query<User>;
    query(uid: 'plugin::users-permissions.role'): Query<Role>;
    query(uid: string): Query<Entity>;
    lifecycles: { subscribe<Result>(lifecycle: Lifecycle<Result>): void };
  };
}
