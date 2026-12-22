import type { RequestContext, Route } from '#server/strapi';
import {
  loadRows,
  requireDocument,
  requireRows,
  requireType,
  type RowState,
  type Subject,
} from '#server/gate/checks';
import {
  changedRows,
  requireNewLocale,
  type StoredDocument,
  type TargetLocale,
  targetLocale,
  updatedRows,
} from '#server/gate/document';
import { forbidden, notFound } from '#server/gate/errors';
import { publishedVersions } from '#server/gate/published';
import type { Deferred } from '#server/gate/session';
import { type Changes, newRow, readChanges } from '#server/gate/submission';
import { takeTurn } from '#server/gate/turns';

const isRebacEnabled = ({ settings, uid }: Subject) => settings.rebac[uid]?.enabled === true;

/**
 * Returns the ID of the document that the route is about.
 *
 * With several parameters, `:id` can belong to another type, as in `/authors/:id/articles/:slug`.
 * Then only the parameter right after the plural name of the type counts.
 */
function documentKey({ contentType }: Subject, { params = {}, state }: RequestContext) {
  const { path } = state.route as Route;
  if ((path.match(/:\w/gu) ?? []).length <= 1) return params['id'] ?? params['documentId'];
  const own = new RegExp(`/${contentType.info.pluralName}/:(\\w+)`, 'u').exec(path)?.[1];
  return own === undefined ? undefined : params[own];
}

/** Reads the submission for one locale. Which rows several locales would get is not certain. */
async function readSubmission(
  subject: Subject,
  ctx: RequestContext,
  { isLocalized, code }: TargetLocale,
): Promise<Changes> {
  if (isLocalized && code === undefined) throw forbidden();
  return readChanges(subject, ctx, code);
}

async function requireFutureRows(subject: Subject, rows: readonly RowState[]) {
  const published = await publishedVersions(subject, rows);
  await requireRows(subject, [...rows, ...published]);
}

async function requireNewRow(subject: Subject, ctx: RequestContext) {
  const locale = await targetLocale(subject, ctx);
  const changes = await readSubmission(subject, ctx, locale);
  await requireFutureRows(subject, [await newRow(subject, changes)]);
}

/**
 * Decides on every stored row that the request can change. An update must also be allowed on the
 * rows as they will be, or a user could move a document out of, or into, what a policy covers.
 */
async function requireStoredRows(
  subject: Subject,
  ctx: RequestContext,
  key: string | undefined,
  deferred: Deferred,
) {
  const { uid, contentType, action } = subject;
  const where = key === undefined ? {} : { documentId: key };
  deferred.endTurn ??= await takeTurn(JSON.stringify([uid, where]));
  const isUpdate = action === 'update';
  const locale = await targetLocale(subject, ctx);
  const found = await loadRows(subject, where);
  // MySQL ignores capitals and accents. Another spelling of an ID would have a turn of its own.
  const rows = found.filter(({ documentId }) => key === undefined || documentId === key);
  const document: StoredDocument = { contentType, locale, rows };
  if (rows.length === 0) {
    if (contentType.kind !== 'singleType') throw notFound();
    // Strapi creates a single type on its first update.
    return isUpdate ? requireNewRow(subject, ctx) : requireType(subject);
  }
  await requireRows(subject, changedRows(document, isUpdate, ctx));
  if (!isUpdate) return;
  await requireNewLocale(subject, document, where);
  const changes = await readSubmission(subject, ctx, locale);
  await requireFutureRows(subject, await updatedRows(subject, document, changes, ctx));
}

async function requireAction(subject: Subject, ctx: RequestContext, deferred: Deferred) {
  // A document that does not exist yet has no ID. One in the path belongs to something else.
  const key = subject.action === 'create' ? undefined : documentKey(subject, ctx);
  if (subject.fields.length === 0) {
    return key ? requireDocument(subject, key) : requireType(subject);
  }
  if (subject.action === 'create') return requireNewRow(subject, ctx);
  if (subject.contentType.kind === 'singleType') {
    return requireStoredRows(subject, ctx, undefined, deferred);
  }
  if (!key) return requireType(subject);
  return requireStoredRows(subject, ctx, key, deferred);
}

/**
 * Decides on the action of the requested route, with the document ID and the mapped fields.
 *
 * | Action    | Fields mapped                          | No fields mapped                    |
 * | --------- | -------------------------------------- | ----------------------------------- |
 * | `find`    | returned rows, afterwards              | the type, or returned rows if ReBAC |
 * | `findOne` | returned row, afterwards               | the document                        |
 * | `create`  | the new row                            | the type                            |
 * | `update`  | stored rows, and the rows as they will | the document                        |
 * | other     | stored rows                            | the document, or else the type      |
 *
 * Reads with mapped fields are left for `filterResponse`, through `deferred.read`.
 */
export async function authorizeRoute(
  subject: Subject,
  ctx: RequestContext,
  deferred: Deferred,
): Promise<void> {
  const { action, fields } = subject;
  const isRead = action === 'find' || action === 'findOne';
  const isDecidedByRow = fields.length > 0 || (action === 'find' && isRebacEnabled(subject));
  if (isRead && isDecidedByRow) {
    deferred.read = subject;
    return;
  }
  if (action === 'find') return requireType(subject);

  await requireAction(subject, ctx, deferred);
  if (action === 'create' && isRebacEnabled(subject)) deferred.create = subject;
}
