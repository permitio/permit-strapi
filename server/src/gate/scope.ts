import type { AuthConfig, ContentType, Strapi } from '#server/strapi';
import { resourceKey } from '#server/utils/resource-key';

/** What Strapi asks its auth service about: one action on one content type. */
export interface Scope {
  uid: string;
  contentType: ContentType;
  /** The Permit resource key. */
  type: string;
  action: string;
}

function parseScope(strapi: Strapi, scope: string): Scope | null {
  const separator = scope.lastIndexOf('.');
  const uid = scope.slice(0, separator);
  const contentType = uid.startsWith('api::') ? strapi.contentTypes[uid] : undefined;
  if (!contentType) return null;
  return { uid, contentType, type: resourceKey(uid), action: scope.slice(separator + 1) };
}

/**
 * Lists the scopes that are about a content type of the application, such as
 * `api::article.article.find`. Strapi alone decides on plugins and on controllers without a type.
 */
export function contentScopes(strapi: Strapi, config: AuthConfig): Scope[] {
  return [config.scope ?? []]
    .flat()
    .map((scope) => parseScope(strapi, scope))
    .filter((scope) => scope !== null);
}
