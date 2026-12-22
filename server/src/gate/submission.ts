import type { Attribute, RequestContext } from '#server/strapi';
import type { RowState, Subject } from '#server/gate/checks';
import { forbidden, invalidData } from '#server/gate/errors';
import { hasDrafts, type RelationChange, resolveRelation } from '#server/gate/relations';
import { toStoredValue, UnclearValueError } from '#server/gate/values';
import { isRecord } from '#server/utils/content-types';
import { debugLog } from '#server/utils/logger';

const MANAGED = new Set(['id', 'documentId', 'createdAt', 'updatedAt', 'publishedAt']);

/** Whether Strapi sets the field itself and ignores what is submitted. */
export const isManaged = (name: string) => MANAGED.has(name);

/** How each submitted field changes: from its current value to the one that will be stored. */
export type Changes = Map<string, RelationChange>;

/**
 * Refuses `__pivot`. Strapi's database layer copies that key of a related row into the table that
 * links rows, where it can replace either side, and so change the relations of another document.
 * All types with a component share its table, so that document can also be of another type.
 */
export function refusePivot(data: unknown): void {
  if (JSON.stringify(data)?.includes('"__pivot":')) throw forbidden();
}

/** Returns `data` of the request body, or undefined when there is none. */
export function submittedData(ctx: RequestContext): unknown {
  const data = isRecord(ctx.request.body) ? ctx.request.body['data'] : undefined;
  refusePivot(data);
  return data;
}

/**
 * Refuses the request when it is not certain what a field will hold, since a check of anything
 * else would not be about the stored row.
 */
async function requireClear<Value>(
  { strapi, uid }: Subject,
  name: string,
  read: () => Value | Promise<Value>,
): Promise<Value> {
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof UnclearValueError)) throw error;
    debugLog(strapi, `[permit-strapi] Denied: unclear value for ${uid} field "${name}"`);
    throw forbidden();
  }
}

/**
 * Reads the mapped fields of a submission as Strapi will store them.
 *
 * @param locale - The locale that is written. Undefined when the type is not localized.
 */
export async function readChanges(
  subject: Subject,
  ctx: RequestContext,
  locale: string | undefined,
): Promise<Changes> {
  const { strapi, contentType, fields } = subject;
  const submitted = submittedData(ctx) ?? {};
  if (!isRecord(submitted)) throw invalidData();
  const data: Record<string, unknown> = submitted;
  const now = new Date().toISOString();
  const changes: Changes = new Map<string, RelationChange>([
    ['createdAt', (current) => current ?? now],
    ['updatedAt', () => now],
  ]);
  if (!hasDrafts(contentType)) changes.set('publishedAt', () => now);

  async function readField(name: string, attribute: Attribute): Promise<RelationChange> {
    if (attribute.type === 'relation') {
      return resolveRelation({ strapi, contentType, locale }, attribute, data[name]);
    }
    const stored = toStoredValue(attribute, data[name]);
    return () => stored;
  }

  for (const name of fields) {
    const attribute = contentType.attributes[name];
    if (!attribute || !Object.hasOwn(data, name)) continue;
    if (isManaged(name) || attribute.writable === false) continue;
    changes.set(name, await requireClear(subject, name, () => readField(name, attribute)));
  }
  // Strapi stores the requested locale, whatever the data says.
  if (locale !== undefined) changes.set('locale', () => locale);
  return changes;
}

export function applyChanges(row: RowState, changes: Changes): RowState {
  const next = { ...row };
  for (const [name, change] of changes) next[name] = change(next[name]);
  return next;
}

function initialValue(attribute: Attribute): unknown {
  if (attribute.type === 'relation') return attribute.relation?.endsWith('Many') ? [] : null;
  const value = typeof attribute.default === 'function' ? attribute.default() : attribute.default;
  return toStoredValue(attribute, value ?? null);
}

/** Builds the row that Strapi adds: schema defaults, then the submitted values. */
export async function newRow(subject: Subject, changes: Changes): Promise<RowState> {
  const row: RowState = {};
  for (const name of subject.fields) {
    const attribute = subject.contentType.attributes[name];
    if (!attribute || changes.has(name) || isManaged(name)) continue;
    row[name] = await requireClear(subject, name, () => initialValue(attribute));
  }
  return applyChanges(row, changes);
}
