import type { Entity, RequestContext } from '#server/strapi';
import { checkRows, chunk, loadRows, type Subject } from '#server/gate/checks';
import { isRecord } from '#server/utils/content-types';

interface ReturnedRow {
  id: number | string;
  documentId: string;
}

function isReturnedRow(row: unknown): row is ReturnedRow {
  if (!isRecord(row)) return false;
  const { id, documentId } = row;
  const hasId = typeof id === 'number' || (typeof id === 'string' && id !== '');
  return hasId && typeof documentId === 'string' && documentId !== '';
}

/**
 * Reads `{ data, meta }`, the response of Strapi's own controllers.
 *
 * @throws For any other shape, which could hold rows that nobody decided on.
 */
function parseBody(body: unknown) {
  if (!isRecord(body) || !Object.keys(body).every((key) => key === 'data' || key === 'meta')) {
    throw new TypeError('Unknown response shape');
  }
  const { data } = body;
  const rows = Array.isArray(data) ? data : [data].filter((row) => row !== null);
  if (!rows.every((row) => isReturnedRow(row))) throw new TypeError('Unknown response shape');
  return { rows, meta: body['meta'], isList: Array.isArray(data) };
}

/** Fields that are not in a column of their own. Except for relations, Permit never gets them. */
const WITHOUT_COLUMN = new Set(['relation', 'component', 'dynamiczone', 'media']);

/** Loads only what Permit receives, because the rows of a list can hold long texts. */
async function loadSent(subject: Subject, ids: ReturnedRow['id'][]): Promise<Entity[]> {
  const { strapi, uid, contentType, fields } = subject;
  const where = { id: { $in: ids } };
  const mapped = Object.entries(contentType.attributes).filter(([name]) => fields.includes(name));
  // Strapi needs more columns for these, and does not add them to a selection.
  if (mapped.some(([, { relation }]) => relation?.startsWith('morph'))) {
    return loadRows(subject, where);
  }
  const columns = mapped.filter(([, { type }]) => !WITHOUT_COLUMN.has(type));
  const relations = mapped.filter(([, { type }]) => type === 'relation');
  return strapi.db.query(uid).findMany({
    where,
    select: ['id', 'documentId', ...columns.map(([name]) => name)],
    populate: Object.fromEntries(relations.map(([name]) => [name, { select: ['id'] }])),
  });
}

/** Decides on the stored rows behind the returned ones. The row ID fixes the version and locale. */
async function decide(subject: Subject, returned: readonly ReturnedRow[]): Promise<boolean[]> {
  const stored = await loadSent(
    subject,
    returned.map(({ id }) => id),
  );
  const byId = new Map(stored.map((row) => [String(row.id), row]));
  const rows = returned.map(({ id, documentId }): Entity => {
    const row = byId.get(String(id));
    if (row?.documentId !== documentId) throw new Error('Missing row for authorization');
    return row;
  });
  return checkRows(subject, rows);
}

/** Strapi counts before Permit decides, so its totals would tell how many rows were hidden. */
function withoutTotals(meta: unknown) {
  if (!isRecord(meta) || !isRecord(meta['pagination'])) return meta;
  const { total: _total, pageCount: _pageCount, ...pagination } = meta['pagination'];
  return { ...meta, pagination };
}

/**
 * Removes the rows the user may not read from the response of a `find` or `findOne` controller,
 * or answers 403 when the response is one denied row.
 *
 * Deciding on what is returned, instead of on what was asked for, covers every filter, status and
 * locale. The controller has run by then, so its side effects have happened.
 *
 * @throws When there is no decision on every row. The caller must then replace the response.
 */
export async function filterResponse(subject: Subject, ctx: RequestContext): Promise<void> {
  if (ctx.status >= 300 || ctx.body == null) return;
  const { rows, meta, isList } = parseBody(ctx.body);

  const allowed: ReturnedRow[] = [];
  for (const part of chunk(rows)) {
    const results = await decide(subject, part);
    allowed.push(...part.filter((_, index) => results[index]));
  }

  if (isList) ctx.body = { data: allowed, meta: withoutTotals(meta) };
  else if (allowed.length < rows.length) ctx.forbidden();
}
