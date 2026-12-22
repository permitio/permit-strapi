import type { Attribute, ContentType, Strapi } from '#server/strapi';

type AttributeType = 'string' | 'number' | 'bool' | 'json' | 'array';

const USER_UID = 'plugin::users-permissions.user';

const systemFields = new Set([
  'password',
  'resetPasswordToken',
  'confirmationToken',
  'provider',
  'confirmed',
  'blocked',
]);

/** The Permit type of each scalar field type. Fields of any other type are never sent. */
const SCALAR_TYPES = new Map<string, AttributeType>([
  ['string', 'string'],
  ['text', 'string'],
  ['richtext', 'string'],
  ['email', 'string'],
  ['uid', 'string'],
  ['enumeration', 'string'],
  ['integer', 'number'],
  ['biginteger', 'number'],
  ['float', 'number'],
  ['decimal', 'number'],
  ['boolean', 'bool'],
  ['date', 'string'],
  ['datetime', 'string'],
  ['time', 'string'],
  ['json', 'json'],
]);

interface MappedField {
  /** Name of the attribute in Permit. */
  key: string;
  type: AttributeType;
  attribute: Attribute;
}

/** The three places where Strapi looks to leave a field out of its own API responses. */
function isPrivate(strapi: Strapi, { options, attributes }: ContentType, name: string) {
  return (
    Boolean(attributes[name]?.private) ||
    options?.privateAttributes?.includes(name) === true ||
    strapi.config.get('api.responses.privateAttributes')?.includes(name) === true
  );
}

/** Returns null for a field that is never sent: private, a credential, or of another type. */
function mapField(strapi: Strapi, uid: string, name: string): MappedField | null {
  const contentType = strapi.contentTypes[uid];
  if (!contentType || !Object.hasOwn(contentType.attributes, name)) return null;
  const attribute = contentType.attributes[name];
  if (!attribute || isPrivate(strapi, contentType, name)) return null;
  if (uid === USER_UID && systemFields.has(name)) return null;
  if (attribute.type === 'relation') {
    return attribute.relation?.endsWith('Many')
      ? { key: `${name}Ids`, type: 'array', attribute }
      : { key: `${name}Id`, type: 'number', attribute };
  }
  const type = SCALAR_TYPES.get(attribute.type);
  return type ? { key: name, type, attribute } : null;
}

/** Whether the field can be sent to Permit as an attribute. */
export const isMappable = (strapi: Strapi, uid: string, name: string) =>
  mapField(strapi, uid, name) !== null;

function relatedId(row: unknown, name: string): number | string {
  const id = typeof row === 'object' && row !== null && 'id' in row ? row.id : undefined;
  if (typeof id !== 'number' && typeof id !== 'string') {
    throw new TypeError(`Relation "${name}" has no ID`);
  }
  return id;
}

/** The database returns big integers as strings, which compare differently from numbers. */
function toSafeInteger(value: unknown, name: string): number {
  const number = Number(value);
  if (!Number.isSafeInteger(number)) {
    throw new RangeError(`Field "${name}" is too large to compare exactly`);
  }
  return number;
}

const PRIMITIVES = new Map<AttributeType, string>([
  ['string', 'string'],
  ['number', 'number'],
  ['bool', 'boolean'],
]);

/** Databases return a different number of decimals for the same time. */
function withMilliseconds(time: string): string {
  const [seconds, fraction = ''] = time.split('.');
  return `${seconds}.${fraction.padEnd(3, '0')}`;
}

function scalarValue({ type, attribute }: MappedField, value: unknown, name: string) {
  if (attribute.type === 'biginteger') return toSafeInteger(value, name);
  const scalar = value instanceof Date ? value.toISOString() : value;
  const expected = PRIMITIVES.get(type);
  // Policies compare values of different types in surprising ways: a string is above any number.
  if (expected && typeof scalar !== expected) {
    throw new TypeError(`Field "${name}" is not a ${expected}`);
  }
  return attribute.type === 'time' ? withMilliseconds(String(scalar)) : scalar;
}

function attributeValue(field: MappedField, value: unknown, name: string) {
  if (field.attribute.type !== 'relation') return scalarValue(field, value, name);
  if (field.type !== 'array') return relatedId(value, name);
  if (!Array.isArray(value)) throw new TypeError(`Relation "${name}" is not a list`);
  return value.map((row) => relatedId(row, name));
}

/**
 * Builds the Permit attributes of a row, for synchronization and for authorization checks.
 *
 * The type in the schema decides what is sent, never the value: `<field>Id` for a relation to one
 * row, `<field>Ids` for a relation to many, and the value itself for other supported fields.
 * Related rows are never sent. Null, missing, private and unsupported fields are left out.
 *
 * @param entity - A row whose mapped relations are populated, with values as Strapi stores them.
 * @throws {TypeError} When a value does not have the type of its field, or a related row no ID.
 * @throws {RangeError} When a big integer cannot be compared exactly as a number.
 */
export function extractAttributes(
  strapi: Strapi,
  uid: string,
  entity: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const attributes: Record<string, unknown> = {};
  for (const name of fields) {
    const field = mapField(strapi, uid, name);
    if (!field || !Object.hasOwn(entity, name)) continue;
    const value = entity[name];
    if (value === undefined || value === null) continue;
    attributes[field.key] = attributeValue(field, value, name);
  }
  return attributes;
}

/** Builds the Permit attribute schema that matches `extractAttributes`. */
export function attributeSchema(
  strapi: Strapi,
  uid: string,
  fields: readonly string[],
): Record<string, { type: AttributeType; description: string }> {
  const schema: Record<string, { type: AttributeType; description: string }> = {};
  for (const name of fields) {
    const field = mapField(strapi, uid, name);
    if (!field) continue;
    const { key, type, attribute } = field;
    schema[key] = { type, description: `${key} (${attribute.type})` };
  }
  return schema;
}
