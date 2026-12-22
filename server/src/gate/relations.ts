import type { Attribute, ContentType, Entity, Strapi } from '#server/strapi';
import { UnclearValueError } from '#server/gate/values';
import { isRecord } from '#server/utils/content-types';

/** Turns the related rows a field has now into the ones it will have. */
export type RelationChange = (current: unknown) => unknown;

/** The row that a relation is submitted for. Strapi links the matching version of the target. */
interface Source {
  strapi: Strapi;
  contentType: ContentType;
  /** Undefined when the type is not localized. */
  locale: string | undefined;
}

interface RelatedRow {
  id: number | string;
}

const REGULAR = new Set(['oneToOne', 'oneToMany', 'manyToOne', 'manyToMany']);
const DIGITS = /^\d+$/u;
/** The largest ID that fits in the column. A database can fail on a larger one. */
const MAX_ROW_ID = 2_147_483_647;

export const hasDrafts = (type: ContentType | undefined) => type?.options?.draftAndPublish === true;

function asList(value: unknown): unknown[] {
  if (value == null) return [];
  return Array.isArray(value) ? value : [value];
}

function toRowId(id: unknown): number {
  const number = typeof id === 'string' && DIGITS.test(id) ? Number(id) : id;
  if (!Number.isInteger(number) || Number(number) > MAX_ROW_ID) throw new UnclearValueError();
  return Number(number);
}

/** Reads one submitted reference the way Strapi does: digits are a row ID, other text a document. */
function parseReference(reference: unknown): Record<string, unknown> {
  if (typeof reference === 'number') return { id: reference };
  if (typeof reference === 'string') {
    return DIGITS.test(reference) ? { id: reference } : { documentId: reference };
  }
  if (isRecord(reference)) return reference;
  throw new UnclearValueError();
}

async function targetLocale({ strapi, locale }: Source, target: ContentType, requested: unknown) {
  if (!strapi.localization.isLocalizedContentType(target)) return {};
  const code = locale ?? (requested || (await strapi.localization.getDefaultLocale()));
  if (typeof code !== 'string') throw new UnclearValueError();
  return { locale: code };
}

/** Finds the rows that Strapi links for one reference, which are drafts when both sides have them. */
async function findTargets(source: Source, target: ContentType, reference: unknown) {
  const { strapi, contentType } = source;
  const { id, documentId, locale, status } = parseReference(reference);
  const query = strapi.db.query(target.uid);
  const linksDrafts = hasDrafts(contentType) && hasDrafts(target);

  if (documentId) {
    if (typeof documentId !== 'string') throw new UnclearValueError();
    // Strapi would link the draft, the published row or both, depending on the reference.
    if (hasDrafts(target) && !linksDrafts && status) throw new UnclearValueError();
    const version = linksDrafts ? { publishedAt: { $null: true } } : {};
    const where = { documentId, ...version, ...(await targetLocale(source, target, locale)) };
    return query.findMany({ where });
  }

  const row = await query.findOne({ where: { id: toRowId(id) } });
  if (!row || !linksDrafts) return row ? [row] : [];
  const sameLocale = strapi.localization.isLocalizedContentType(target)
    ? { locale: row['locale'] }
    : {};
  return query.findMany({
    where: { documentId: row.documentId, publishedAt: { $null: true }, ...sameLocale },
  });
}

function without<Row extends RelatedRow>(rows: readonly Row[], removed: readonly RelatedRow[]) {
  const ids = new Set(removed.map(({ id }) => String(id)));
  return rows.filter(({ id }) => !ids.has(String(id)));
}

async function resolve(
  source: Source,
  target: ContentType,
  references: unknown,
): Promise<Entity[]> {
  const found: Entity[] = [];
  for (const reference of asList(references)) {
    const rows = await findTargets(source, target, reference);
    if (rows.length === 0) throw new UnclearValueError();
    found.push(...without(rows, found));
  }
  return found;
}

function parseOperations(value: unknown) {
  const isOperations = isRecord(value) && !('id' in value) && !('documentId' in value);
  if (!isOperations) return { set: value };
  const { set, connect, disconnect } = value;
  if (!('set' in value)) return { connect, disconnect };
  // Strapi's answer to a null set, or to a set next to other changes, depends on the relation.
  if (set === null || connect != null || disconnect != null) throw new UnclearValueError();
  return { set };
}

/**
 * Resolves a submitted relation value to the related rows that Strapi will store.
 *
 * Accepts what Strapi accepts: an ID, a document ID, `{ id }`, `{ documentId }`, lists of them, and
 * `connect`, `disconnect` and `set`.
 *
 * @throws {UnclearValueError} When it is not certain which rows Strapi would store.
 */
export async function resolveRelation(
  source: Source,
  attribute: Attribute,
  value: unknown,
): Promise<RelationChange> {
  const target = attribute.target ? source.strapi.contentType(attribute.target) : undefined;
  const { relation = '' } = attribute;
  if (!target || !REGULAR.has(relation) || attribute.useJoinTable === false) {
    throw new UnclearValueError();
  }
  const isToMany = relation.endsWith('Many');
  const operations = parseOperations(value);

  if ('set' in operations) {
    const list = asList(operations.set);
    const rows = await resolve(source, target, isToMany ? list : list.slice(-1));
    if (isToMany) return () => rows;
    if (rows.length > 1) throw new UnclearValueError();
    return () => rows[0] ?? null;
  }

  const added = await resolve(source, target, operations.connect);
  const removed = await resolve(source, target, operations.disconnect);
  if (without(added, removed).length < added.length) throw new UnclearValueError();
  if (isToMany) {
    return (current) => {
      const kept = without(asList(current) as RelatedRow[], [...removed, ...added]);
      return [...kept, ...added];
    };
  }
  if (added.length > 1) throw new UnclearValueError();
  return (current) => added[0] ?? without(asList(current) as RelatedRow[], removed)[0] ?? null;
}

/**
 * Lists the types whose mapped fields change with a submitted relation, because they hold the other
 * side of it. Setting `author.articles` also sets `article.author`.
 */
export function typesChangedThroughRelations(
  strapi: Strapi,
  uid: string,
  data: Record<string, unknown>,
  fieldsByType: Readonly<Record<string, readonly string[]>>,
): string[] {
  const attributes = strapi.contentTypes[uid]?.attributes ?? {};
  const changed = Object.keys(data).flatMap((name) => {
    const attribute = attributes[name];
    if (attribute?.type !== 'relation' || !attribute.target) return [];
    const { target } = attribute;
    const isOtherSide = (field: string) => {
      const other = strapi.contentTypes[target]?.attributes[field];
      const names = [attribute.inversedBy, attribute.mappedBy, attribute.morphBy];
      return names.includes(field) || [other?.inversedBy, other?.mappedBy].includes(name);
    };
    return fieldsByType[target]?.some(isOtherSide) ? [target] : [];
  });
  return [...new Set(changed)];
}
