import type { ContentType, ControllerContext, Strapi } from '#server/strapi';

/** For a save that names a type or field Strapi does not have. The page was loaded before a change. */
export const OUTDATED_PAGE =
  'The content types or their fields have changed in Strapi. Reload the page and try again.';

/** Returns the content type when it is one the plugin can protect, a type of the application. */
export function findApiType(strapi: Strapi, uid: unknown): ContentType | undefined {
  if (typeof uid !== 'string' || !uid.startsWith('api::')) return undefined;
  return strapi.contentTypes[uid];
}

/** Returns the type when it has documents that can be instances in Permit. */
export function findCollectionType(strapi: Strapi, uid: unknown): ContentType | undefined {
  const type = findApiType(strapi, uid);
  return type?.kind === 'collectionType' ? type : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Returns the submitted JSON object. It is empty for a request without one. */
export function readBody(ctx: ControllerContext): ControllerContext['request']['body'] {
  return isRecord(ctx.request.body) ? ctx.request.body : {};
}

/** Whether the value is a list of different strings that all pass the test. */
export function isUniqueList(
  value: unknown,
  isValid: (item: string) => boolean,
): value is string[] {
  return (
    Array.isArray(value) &&
    new Set(value).size === value.length &&
    value.every((item) => typeof item === 'string' && isValid(item))
  );
}
