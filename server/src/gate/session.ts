import type { IPermitClient, IUser } from 'permitio';
import type { Settings } from '#server/services/config';
import type { RequestContext, Strapi } from '#server/strapi';
import type { Scope } from '#server/gate/scope';
import type { Subject } from '#server/gate/checks';
import { resolveUser } from '#server/gate/user';
import { resourceKey } from '#server/utils/resource-key';

/** One user during one request: the same settings, attributes and type decisions throughout. */
interface Session {
  strapi: Strapi;
  permit: IPermitClient;
  settings: Settings;
  user: IUser;
  checkType: Subject['checkType'];
}

/** What is left to do when the controller of a route has set the response. */
export interface Deferred {
  /** Set when the rows in the response still have to be decided on. */
  read?: Subject;
  /** Set when the creator of the document in the response may get a role on it. */
  create?: Subject;
  /** Set when other writes to the same document wait for this one. */
  endTurn?: () => void;
}

/** What the gate remembers about a request. Nothing is kept from one request to the next. */
export interface GateRequest {
  startedAt: number;
  sessions: Map<string, Promise<Session | null>>;
  /** A decision could not be made, even if Strapi has handled the error since. */
  isUnavailable: boolean;
  deferred: Deferred;
}

const requests = new WeakMap<RequestContext, GateRequest>();

export function openRequest(ctx: RequestContext): GateRequest {
  const request = requests.get(ctx) ?? newRequest();
  requests.set(ctx, request);
  return request;
}

/** For checks outside a request, where nothing can be remembered. */
export const newRequest = (): GateRequest => ({
  startedAt: Date.now(),
  sessions: new Map(),
  isUnavailable: false,
  deferred: {},
});

export const findRequest = (ctx: RequestContext | undefined) => ctx && requests.get(ctx);

async function openSession(strapi: Strapi, userId: number | string): Promise<Session | null> {
  const plugin = strapi.plugin('permit-strapi');
  const permit = await plugin.service('client').getClient();
  if (!permit) return null;
  const settings = await plugin.service('config').getSettings();
  const user = await resolveUser(strapi, userId, settings.userFields);

  const decisions = new Map<string, Promise<boolean>>();
  const checkType = (uid: string, action: string) => {
    const key = JSON.stringify([uid, action]);
    const decision =
      decisions.get(key) ??
      permit
        .check(user, action, { type: resourceKey(uid) })
        .then((isAllowed) => isAllowed === true);
    decisions.set(key, decision);
    return decision;
  };
  return { strapi, permit, settings, user, checkType };
}

/** Returns the session of a user, or null when the plugin is not connected to Permit. */
export function getSession(request: GateRequest, strapi: Strapi, userId: number | string) {
  const key = String(userId);
  const session = request.sessions.get(key) ?? openSession(strapi, userId);
  request.sessions.set(key, session);
  return session;
}

/** Builds what a check needs, or null when the type is excluded from Permit. */
export function toSubject(session: Session, scope: Scope): Subject | null {
  const { settings } = session;
  if (settings.excluded.includes(scope.uid)) return null;
  return { ...session, ...scope, fields: settings.resourceFields[scope.uid] ?? [] };
}
