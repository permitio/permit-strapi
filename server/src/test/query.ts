import { vi } from 'vitest';
import type {
  Attribute,
  ContentType,
  Entity,
  FindManyParams,
  FindOneParams,
  PopulateMap,
  Query,
} from '#server/strapi';

type Where = NonNullable<FindOneParams['where']>;

/** Of the rows that `create` made. Shared, because two hosts can have the same rows. */
let lastId = 1000;

function matchesCondition(value: unknown, condition: unknown): boolean {
  if (typeof condition !== 'object' || condition === null) return value === condition;
  return Object.entries(condition).every(([operator, operand]) => {
    if (operator === '$in') return (operand as unknown[]).includes(value);
    if (operator === '$null') return (value == null) === operand;
    if (operator === '$notNull') return (value != null) === operand;
    if (operator === '$gt') return Number(value) > Number(operand);
    if (operator === '$lt') return Number(value) < Number(operand);
    if (operator === '$startsWith') return String(value).startsWith(String(operand));
    throw new Error(`The fake database does not support ${operator}`);
  });
}

function matches(row: Entity, where: Where = {}) {
  return Object.entries(where).every(([field, condition]) =>
    matchesCondition(row[field], condition),
  );
}

function sortRows(rows: Entity[], orderBy: FindOneParams['orderBy'] = {}) {
  const [[field, direction] = []] = Object.entries(orderBy);
  if (!field) return rows;
  const sign = direction === 'desc' ? -1 : 1;
  const collator = new Intl.Collator('en', { numeric: true });
  return rows.toSorted((a, b) => sign * collator.compare(String(a[field]), String(b[field])));
}

/** What the database returns for a field without a value. */
function emptyValue({ type, relation }: Attribute) {
  return type === 'relation' && relation?.endsWith('Many') ? [] : null;
}

function pick(related: unknown, fields: readonly string[]): unknown {
  if (Array.isArray(related)) return related.map((row) => pick(row, fields));
  if (typeof related !== 'object' || related === null) return related;
  return Object.fromEntries(Object.entries(related).filter(([field]) => fields.includes(field)));
}

function project(row: Entity, contentType: ContentType | undefined, params: FindOneParams): Entity {
  const { select, populate = [] } = params;
  const relations = (
    Array.isArray(populate) ? Object.fromEntries(populate.map((name) => [name, true])) : populate
  ) as PopulateMap;
  const attributes = contentType?.attributes ?? {};
  const empty = Object.entries(attributes).map(([name, field]) => [name, emptyValue(field)]);
  const full = { ...Object.fromEntries(empty), ...row };
  const kept = Object.entries(full).flatMap(([field, value]) => {
    if (attributes[field]?.type === 'relation') {
      const related = relations[field];
      if (!related) return [];
      return [[field, related === true ? value : pick(value, related.select)]];
    }
    return !select || select.includes(field) ? [[field, value]] : [];
  });
  return { ...Object.fromEntries(kept), id: row.id };
}

/**
 * A `strapi.db.query(uid)` over an array of rows. Like the real one, it leaves relations out
 * unless they are populated. An unsupported operator throws instead of matching everything.
 */
export function createQuery(rows: Entity[], contentType: ContentType | undefined) {
  const find = (params: FindManyParams) =>
    sortRows(
      rows.filter((row) => matches(row, params.where)),
      params.orderBy,
    );
  return {
    findOne: vi.fn<Query<Entity>['findOne']>(async (params) => {
      const [row] = find(params);
      return row ? project(row, contentType, params) : null;
    }),
    findMany: vi.fn<Query<Entity>['findMany']>(async (params) => {
      const { offset = 0, limit = Infinity } = params;
      return find(params)
        .slice(offset, offset + limit)
        .map((row) => project(row, contentType, params));
    }),
    count: vi.fn<Query<Entity>['count']>(async (params) => find(params).length),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
      lastId += 1;
      const row = { ...data, id: lastId };
      rows.push(row);
      return { ...row };
    }),
    deleteMany: vi.fn(async (params: { where: Where }) => {
      for (const row of find(params)) rows.splice(rows.indexOf(row), 1);
    }),
  };
}
