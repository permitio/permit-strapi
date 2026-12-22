import type { ICheckQuery, IPermitClient, IResource, IUser } from 'permitio';
import type { Settings } from '#server/services/config';
import type { Entity, Strapi } from '#server/strapi';
import { extractAttributes } from '#server/utils/attributes';
import { forbidden } from '#server/gate/errors';
import type { Scope } from '#server/gate/scope';

/** The largest number of rows in one database query and in one bulk check. */
export const CHUNK_SIZE = 500;

/** The PDP refuses a request of more than 2 MiB. The SDK adds a few bytes to every check. */
const MAX_BULK_BYTES = 1_500_000;

/** One action of one user on one content type, with everything needed to decide on it. */
export interface Subject extends Scope {
  strapi: Strapi;
  permit: IPermitClient;
  settings: Settings;
  user: IUser;
  /** The fields that Permit receives as resource attributes. */
  fields: readonly string[];
  /** The decision on the whole type, made at most once per request. */
  checkType(uid: string, action: string): Promise<boolean>;
}

/** A row as it is stored, or as it will be: without an ID when it does not exist yet. */
export type RowState = Record<string, unknown> & { documentId?: string | undefined };

/** Splits a list, keeping its order. */
export function chunk<Item>(items: readonly Item[]): Item[][] {
  const count = Math.ceil(items.length / CHUNK_SIZE);
  return Array.from({ length: count }, (_, index) =>
    items.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE),
  );
}

function describeRow({ strapi, uid, type, fields }: Subject, row: RowState): IResource {
  const resource: IResource = { type };
  if (row.documentId) resource.key = row.documentId;
  if (fields.length > 0) resource.attributes = extractAttributes(strapi, uid, row, fields);
  return resource;
}

/** Splits checks into requests that the PDP accepts, for mapped fields with long texts. */
function splitBySize(checks: readonly ICheckQuery[]): ICheckQuery[][] {
  const parts: ICheckQuery[][] = [];
  let part: ICheckQuery[] = [];
  let bytes = MAX_BULK_BYTES;
  for (const check of checks) {
    const size = Buffer.byteLength(JSON.stringify(check));
    if (bytes + size > MAX_BULK_BYTES) {
      part = [];
      parts.push(part);
      bytes = 0;
    }
    part.push(check);
    bytes += size;
  }
  return parts;
}

/**
 * Decides on up to `CHUNK_SIZE` rows. Only `true` allows a row.
 *
 * @throws When Permit does not answer for every row.
 */
export async function checkRows(subject: Subject, rows: readonly RowState[]): Promise<boolean[]> {
  const { permit, user, action } = subject;
  const checks = rows.map((row) => ({ user, action, resource: describeRow(subject, row) }));
  const decisions: boolean[] = [];
  for (const part of splitBySize(checks)) {
    const results = await permit.bulkCheck(part);
    if (results.length !== part.length) throw new Error('Incomplete decision');
    decisions.push(...results.map((result) => result === true));
  }
  return decisions;
}

/** Refuses the request unless the user may act on every one of the rows. */
export async function requireRows(subject: Subject, rows: readonly RowState[]): Promise<void> {
  if (rows.length === 0) throw new Error('No rows to decide on');
  for (const part of chunk(rows)) {
    const results = await checkRows(subject, part);
    if (!results.every(Boolean)) throw forbidden();
  }
}

/** Refuses the request unless the user may act on the type, whatever the row. */
export async function requireType({ checkType, uid, action }: Subject) {
  if (!(await checkType(uid, action))) throw forbidden();
}

/** Refuses the request unless the user may act on the document. No attributes are sent. */
export async function requireDocument({ permit, user, action, type }: Subject, key: string) {
  if ((await permit.check(user, action, { type, key })) !== true) throw forbidden();
}

/** Loads whole rows, with the relations that Permit receives. */
export async function loadRows(
  { strapi, uid, fields }: Subject,
  where: Record<string, unknown>,
): Promise<Entity[]> {
  return strapi.db.query(uid).findMany({ where, populate: fields });
}
