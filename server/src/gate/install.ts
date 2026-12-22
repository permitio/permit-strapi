import type { AuthConfig, AuthInfo, AuthService, RequestContext, Strapi } from '#server/strapi';
import { requireType } from '#server/gate/checks';
import { assignCreatorRole } from '#server/gate/creator-role';
import { isRefusal, UnavailableError } from '#server/gate/errors';
import { guardGraphql } from '#server/gate/graphql';
import { requireRelatedTypes } from '#server/gate/related-types';
import { filterResponse } from '#server/gate/response';
import { authorizeRoute } from '#server/gate/route';
import { contentScopes } from '#server/gate/scope';
import {
  type Deferred,
  findRequest,
  type GateRequest,
  getSession,
  newRequest,
  openRequest,
  toSubject,
} from '#server/gate/session';
import { refusePivot, submittedData } from '#server/gate/submission';
import { describeError } from '#server/utils/errors';

/** Records that there is no decision, and logs why, once per request. */
function markUnavailable(strapi: Strapi, request: GateRequest, cause: unknown) {
  if (request.isUnavailable) return;
  request.isUnavailable = true;
  strapi.log.error(
    `[permit-strapi] Authorization unavailable: ${describeError(cause)}. ` +
      'Check the PDP and the attribute mappings.',
  );
}

/** Strapi calls `verify` with the auth object of the route itself, and with new ones after that. */
function isRouteCheck(ctx: RequestContext | undefined, config: AuthConfig) {
  return ctx?.state.route?.config?.auth === config;
}

async function authorize(
  strapi: Strapi,
  request: GateRequest,
  { id }: { id: number | string },
  config: AuthConfig,
) {
  const ctx = strapi.requestContext.get();
  const isRoute = isRouteCheck(ctx, config);
  // Without an open request, nothing would filter the response.
  if (isRoute && !findRequest(ctx)) throw new Error('The request was not opened');

  const scopes = contentScopes(strapi, config);
  if (scopes.length === 0) return;
  const session = await getSession(request, strapi, id);
  if (!session) return;

  const isSingleScope = [config.scope].flat().length === 1;
  for (const scope of scopes) {
    const subject = toSubject(session, scope);
    if (subject) {
      await (ctx && isRoute && isSingleScope
        ? authorizeRoute(subject, ctx, request.deferred)
        : requireType(subject));
    }
    // Also for an excluded type, because the data can change documents of protected ones.
    if (ctx && isRoute && (scope.action === 'create' || scope.action === 'update')) {
      await requireRelatedTypes(session, scope.uid, submittedData(ctx));
    }
  }
}

/** Decides on what the data of a GraphQL mutation changes in other documents. */
async function authorizeData(
  strapi: Strapi,
  request: GateRequest,
  { id }: { id: number | string },
  { uid, data }: { uid: string; data: unknown },
) {
  const session = await getSession(request, strapi, id);
  if (!session) return;
  refusePivot(data);
  await requireRelatedTypes(session, uid, data);
}

/** Asks Permit about something that Strapi allows. Rejects unless Permit allows it too. */
async function requirePermit(
  strapi: Strapi,
  auth: AuthInfo | undefined,
  decide: (request: GateRequest, user: { id: number | string }) => Promise<void>,
) {
  if (auth?.strategy.name !== 'users-permissions' || !auth.credentials) return;

  const request = findRequest(strapi.requestContext.get()) ?? newRequest();
  try {
    await decide(request, auth.credentials);
  } catch (error) {
    if (isRefusal(error)) throw error;
    markUnavailable(strapi, request, error);
    throw new UnavailableError();
  }
}

const requireScopes = (strapi: Strapi, auth: AuthInfo | undefined, config: AuthConfig) =>
  requirePermit(strapi, auth, (request, user) => authorize(strapi, request, user, config));

/** Adds the decision of Permit to the one that Strapi makes. Both must allow. */
function wrapVerify(strapi: Strapi, verify: AuthService['verify']): AuthService['verify'] {
  return async (auth, config) => {
    const result = await verify(auth, config);
    if (config) await requireScopes(strapi, auth, config);
    return result;
  };
}

function respondUnavailable(ctx: RequestContext) {
  const message = 'Authorization unavailable';
  ctx.serviceUnavailable(message);
  // GraphQL clients look for `errors`. Its endpoint has no route configuration.
  if (!ctx.state.route?.config) {
    ctx.body = { errors: [{ message, extensions: { code: 'SERVICE_UNAVAILABLE' } }] };
  }
}

/** A write that has completed is reported as such, even if part of its response was left out. */
function isCompletedWrite({ method, state }: RequestContext) {
  return Boolean(state.route?.config) && method !== 'GET' && method !== 'HEAD';
}

async function finish(
  strapi: Strapi,
  ctx: RequestContext,
  request: GateRequest,
  { read, create }: Deferred,
) {
  if (read) {
    try {
      await filterResponse(read, ctx);
    } catch (error) {
      markUnavailable(strapi, request, error);
      return respondUnavailable(ctx);
    }
  }
  // Strapi leaves out a relation or a GraphQL field when its check fails, for whatever reason.
  if (request.isUnavailable && !isCompletedWrite(ctx)) return respondUnavailable(ctx);
  if (create) await assignCreatorRole(create, ctx, request.startedAt);
}

/**
 * Follows a request from its authentication to the response, inside Strapi's own middlewares.
 *
 * The calls can be nested: the route of Strapi's static files runs API routes inside its own. Each
 * call only finishes the route that was checked directly within it.
 */
function wrapAuthenticate(
  strapi: Strapi,
  authenticate: AuthService['authenticate'],
): AuthService['authenticate'] {
  return async (ctx, next) => {
    const request = openRequest(ctx);
    const deferred: Deferred = {};
    request.deferred = deferred;
    try {
      // A middleware can continue the request in a callback of no request, or of another one.
      await authenticate(ctx, () => strapi.requestContext.run(ctx, next));
    } catch (error) {
      if (!request.isUnavailable) throw error;
      return respondUnavailable(ctx);
    } finally {
      deferred.endTurn?.();
    }
    await finish(strapi, ctx, request, deferred);
  };
}

/**
 * Makes Strapi ask Permit about every action on a content type that it has allowed itself.
 *
 * Strapi's auth service decides on REST routes, on relations in queries, responses and submitted
 * data, and on GraphQL fields. Permit only gets asked about signed-in Users & Permissions users.
 *
 * Call it from `register()`, before any request is served.
 */
export function installGate(strapi: Strapi): void {
  const auth = strapi.get('auth');
  auth.verify = wrapVerify(strapi, auth.verify.bind(auth));
  auth.authenticate = wrapAuthenticate(strapi, auth.authenticate.bind(auth));
  guardGraphql(strapi, {
    authorize: (info, config) => requireScopes(strapi, info, config),
    authorizeData: (info, uid, data) =>
      requirePermit(strapi, info, (request, user) =>
        authorizeData(strapi, request, user, { uid, data }),
      ),
  });
}
