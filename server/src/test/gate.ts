import { vi } from 'vitest';
import { installGate } from '#server/gate/install';
import type { AuthConfig, AuthInfo, ContentType, Entity, RequestContext } from '#server/strapi';
import { createEnvironment } from '#server/test/environment';
import {
  ARTICLE,
  contentType,
  createContext,
  createHost,
  type HostOptions,
} from '#server/test/host';

export const GUIDE = 'api::guide.guide';
export const HOMEPAGE = 'api::homepage.homepage';
export const COMMENT = 'api::blog.comment';

const localized = { pluginOptions: { i18n: { localized: true } } };

/** A localized type with drafts. `tier` has one value for all locales. */
const guideType = contentType(
  GUIDE,
  {
    title: { type: 'string', ...localized },
    region: { type: 'string', ...localized },
    tier: { type: 'string' },
    badge: { type: 'string' },
    hidden: { type: 'string', visible: false },
    updatedAt: { type: 'datetime' },
    publishedAt: { type: 'datetime' },
    slug: { type: 'uid' },
    locale: { type: 'string', visible: false },
    parent: { type: 'relation', relation: 'manyToOne', target: GUIDE },
  },
  { options: { draftAndPublish: true } },
);

/** One check, as Permit receives it. */
export interface Check {
  user: string;
  userAttributes?: Record<string, unknown>;
  action: string;
  type: string;
  key?: string;
  attributes?: Record<string, unknown>;
}

interface Resource {
  type: string;
  key?: string;
  attributes?: Record<string, unknown>;
}

interface User {
  key: string;
  attributes?: Record<string, unknown>;
}

export interface GateOptions extends HostOptions {
  /** The policy. Everything is denied by default. */
  allow?: (check: Check) => boolean;
  /** Mapped fields by content type UID. */
  mapped?: Record<string, string[]>;
  types?: ContentType[];
}

export interface RequestOptions extends Partial<RequestContext> {
  uid?: string;
  action?: string;
  user?: number | null;
  data?: unknown;
  scope?: string[];
  /** What Strapi runs after it has authorized the request. */
  controller?: (ctx: RequestContext) => unknown;
}

const hasBrand = (error: unknown, name: string) =>
  error instanceof Error && Symbol.for(`strapi.errors.class:${name}`) in error;

export const upUser = (id: number | string = 1): AuthInfo => ({
  strategy: { name: 'users-permissions' },
  credentials: { id },
});

/** Installs the gate on a fake host with a fake Permit, and runs requests as Strapi does. */
export function setupGate(options: GateOptions = {}) {
  const { allow = () => false, mapped = {}, stored = {}, types = [] } = options;
  const permit = createEnvironment();
  const checks: Check[] = [];
  function decide(user: User, action: string, resource: Resource) {
    const attributes = user.attributes && { userAttributes: user.attributes };
    const check = { user: user.key, ...attributes, action, ...resource };
    checks.push(check);
    return allow(check);
  }
  permit.check.mockImplementation(async (...args) =>
    decide(args[0] as User, args[1] as string, args[2] as Resource),
  );
  permit.bulkCheck.mockImplementation(async (requested) =>
    (requested as { user: User; action: string; resource: Resource }[]).map((check) =>
      decide(check.user, check.action, check.resource),
    ),
  );

  const host = createHost({
    permit,
    localized: [GUIDE],
    ...options,
    stored: { resourceAttributeMappings: mapped, ...stored },
    contentTypes: [
      guideType,
      contentType(HOMEPAGE, { region: { type: 'string' } }, { kind: 'singleType' }),
      contentType(COMMENT, { text: { type: 'string' } }),
      ...types,
    ],
  });
  installGate(host.strapi);
  const controller = vi.fn((ctx: RequestContext) => {
    ctx.body = { data: null, meta: {} };
  });

  /** Follows `compose-endpoint.js` and the error middleware of Strapi. */
  async function endpoint(ctx: RequestContext, config: AuthConfig, run: RequestOptions) {
    try {
      await host.auth.authenticate(ctx, async () => {
        try {
          await host.auth.verify(ctx.state.auth, config);
          await (run.controller ?? controller)(ctx);
        } catch (error) {
          if (!hasBrand(error, 'ForbiddenError')) throw error;
          ctx.forbidden();
        }
      });
    } catch (error) {
      if (!hasBrand(error, 'ApplicationError')) throw error;
      ctx.status = hasBrand(error, 'NotFoundError') ? 404 : 400;
    }
  }

  async function request(run: RequestOptions = {}): Promise<RequestContext> {
    const { uid = ARTICLE, action = 'find', user = 1, data, scope, controller: _, ...rest } = run;
    const config = { scope: scope ?? [`${uid}.${action}`] };
    const { path = '/' } = rest;
    const auth = user === null ? { ...upUser(), credentials: null } : upUser(user);
    const ctx = createContext({
      state: { route: { method: 'GET', path, handler: '', config: { auth: config } }, auth },
      ...rest,
    });
    if (data !== undefined) ctx.request.body = { data };
    await host.runRequest(ctx, () => endpoint(ctx, config, run));
    return ctx;
  }

  /** Runs a `find` or `findOne` that returns the given rows. */
  const read = (data: unknown, run: RequestOptions = {}) =>
    request({
      controller: (ctx) => {
        ctx.body = { data, meta: {} };
      },
      ...run,
    });

  const attributesOf = (action: string) =>
    checks.filter((check) => check.action === action).map(({ attributes }) => attributes);

  return { ...host, permit, checks, controller, request, read, attributesOf };
}

/** A stored article. */
export const article = (id: number, fields: Record<string, unknown> = {}): Entity => ({
  id,
  documentId: `doc${id}`,
  ...fields,
});

/** Requests as Strapi's own routes receive them. */
export const create = (data: unknown, run: RequestOptions = {}): RequestOptions => ({
  action: 'create',
  method: 'POST',
  data,
  ...run,
});
export const update = (data: unknown, run: RequestOptions = {}): RequestOptions => ({
  action: 'update',
  method: 'PUT',
  params: { id: 'doc1' },
  data,
  ...run,
});
export const remove = (run: RequestOptions = {}): RequestOptions => ({
  action: 'delete',
  method: 'DELETE',
  params: { id: 'doc1' },
  ...run,
});
