import type { Strapi } from '#server/strapi';

const systemFields = new Set([
  'password',
  'resetPasswordToken',
  'confirmationToken',
  'provider',
  'confirmed',
  'blocked',
]);

/** Only map public fields. Keep credentials out of PDP and synchronization requests. */
export function isPublicAttribute(strapi: Strapi, uid: string, name: string) {
  const attributes = strapi.contentTypes[uid]?.attributes;
  if (!attributes || !Object.hasOwn(attributes, name)) return false;
  const attr = attributes[name];
  return Boolean(
    attr &&
    !attr.private &&
    attr.type !== 'password' &&
    (uid !== 'plugin::users-permissions.user' || !systemFields.has(name)),
  );
}

// The same fields are sent by user synchronization and by authorization checks.
export function extractAttributes(entity: Record<string, unknown>, fields: string[]) {
  const attributes: Record<string, unknown> = {};
  for (const field of fields) {
    if (!Object.hasOwn(entity, field) || field === '__proto__') continue;
    const value = entity[field];
    if (value === undefined || value === null) continue;
    if (typeof value === 'object' && 'id' in value) {
      attributes[`${field}Id`] = value.id;
    } else {
      attributes[field] = value;
    }
  }
  return attributes;
}
