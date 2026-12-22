import type { ContentType, Entity, RequestContext } from '#server/strapi';
import type { RowState, Subject } from '#server/gate/checks';
import { forbidden } from '#server/gate/errors';
import { hasDrafts } from '#server/gate/relations';
import {
  applyChanges,
  type Changes,
  isManaged,
  newRow,
  submittedData,
} from '#server/gate/submission';
import { extractAttributes } from '#server/utils/attributes';
import { isRecord } from '#server/utils/content-types';
import { isSameJson } from '#server/utils/same-json';

/** The locale a request writes. */
export interface TargetLocale {
  isLocalized: boolean;
  /** Undefined for a type without locales, and for a request about several of them. */
  code: string | undefined;
}

/** Reads the locale as Strapi does: the query parameter, or else the default locale. */
export async function targetLocale(
  { strapi, contentType }: Subject,
  ctx: RequestContext,
): Promise<TargetLocale> {
  if (!strapi.localization.isLocalizedContentType(contentType)) {
    return { isLocalized: false, code: undefined };
  }
  const code = ctx.query['locale'] || (await strapi.localization.getDefaultLocale());
  const isOne = typeof code === 'string' && code !== '*';
  return { isLocalized: true, code: isOne ? code : undefined };
}

export interface StoredDocument {
  contentType: ContentType;
  locale: TargetLocale;
  /** Every version and locale of the document. */
  rows: readonly Entity[];
}

/**
 * Refuses a new locale that the database takes for an existing one. MySQL ignores capitals and
 * accents, so for `EN` Strapi would change the `en` row instead of adding one.
 */
export async function requireNewLocale(
  { strapi, uid }: Subject,
  { locale: { code }, rows }: StoredDocument,
  where: Record<string, unknown>,
): Promise<void> {
  if (code === undefined || rows.some((row) => row['locale'] === code)) return;
  const existing = await strapi.db.query(uid).count({ where: { ...where, locale: code } });
  if (existing > 0) throw forbidden();
}

/** A row that Strapi writes, and the stored row that its values come from, if there is one. */
interface WrittenRow {
  origin?: Entity;
  row: RowState;
}

const isPublished = (row: Entity) => row['publishedAt'] != null;

/** Whether an update writes the row itself: a draft, or the only version of a type without them. */
const isWritten = (contentType: ContentType, row: Entity) =>
  !hasDrafts(contentType) || !isPublished(row);

/** Whether Strapi publishes what an update has written. It does by default. */
function isPublishing({ contentType }: StoredDocument, { query }: RequestContext): boolean {
  const { status = 'published' } = query;
  return hasDrafts(contentType) && status === 'published';
}

function splitByLocale({ rows, locale }: StoredDocument) {
  const isInLocale = (row: Entity) => !locale.isLocalized || row['locale'] === locale.code;
  return {
    inLocale: rows.filter((row) => isInLocale(row)),
    others: rows.filter((row) => !isInLocale(row)),
  };
}

/** Lists the fields that have one value for all locales. The same rule as in the i18n plugin. */
function sharedFields({ attributes }: ContentType): string[] {
  return Object.keys(attributes).filter((name) => {
    const attribute = attributes[name];
    if (!attribute || attribute.visible === false || isManaged(name)) return false;
    if (name === 'locale' || attribute.type === 'relation' || attribute.type === 'uid') {
      return false;
    }
    return attribute.pluginOptions?.i18n?.localized !== true;
  });
}

/** Returns the value that a field was submitted with, or else the one in the given row. */
function givenValue(data: unknown, name: string, row: RowState): unknown {
  return isRecord(data) && Object.hasOwn(data, name) ? data[name] : row[name];
}

/** Whether an update in one locale can change others, by itself or by publishing the draft. */
function canChangeOtherLocales(document: StoredDocument, ctx: RequestContext): boolean {
  const { contentType } = document;
  const { inLocale } = splitByLocale(document);
  const names = sharedFields(contentType);
  const data = submittedData(ctx);
  const written = inLocale.filter((row) => isWritten(contentType, row));
  // Without a draft, Strapi starts one from the submitted values alone.
  if (written.length === 0) return true;
  return written.some((source) =>
    inLocale.some((row) =>
      names.some((name) => !isSameJson(givenValue(data, name, source), row[name])),
    ),
  );
}

/**
 * Lists the stored rows that a request can change: the draft and the published version in the
 * requested locale, or the whole document when that is not certain.
 */
export function changedRows(
  document: StoredDocument,
  isUpdate: boolean,
  ctx: RequestContext,
): readonly Entity[] {
  const { inLocale } = splitByLocale(document);
  if (inLocale.length === 0) return document.rows;
  return isUpdate && canChangeOtherLocales(document, ctx) ? document.rows : inLocale;
}

function copyFields(row: RowState, source: RowState, names: readonly string[]): RowState {
  return { ...row, ...Object.fromEntries(names.map((name) => [name, source[name]])) };
}

/**
 * Narrows the other locales down to those that Strapi copies shared fields from: the default
 * locale, or else any of them.
 */
async function copySources({ strapi }: Subject, others: readonly Entity[]) {
  const code = await strapi.localization.getDefaultLocale();
  const preferred = others.filter((row) => row['locale'] === code);
  return preferred.length > 0 ? preferred : others;
}

/** Lists what an update writes first. What it publishes is made from that. */
async function writtenRows(
  subject: Subject,
  document: StoredDocument,
  changes: Changes,
): Promise<WrittenRow[]> {
  const { contentType } = subject;
  const { inLocale, others } = splitByLocale(document);
  const existing = inLocale.filter((row) => isWritten(contentType, row));
  if (existing.length > 0) {
    return existing.map((origin) => ({ origin, row: applyChanges(origin, changes) }));
  }
  // Strapi adds the missing row, and fills the shared fields that the request does not set.
  const added: RowState = {
    ...(await newRow(subject, changes)),
    documentId: document.rows[0]?.documentId,
  };
  const sources = await copySources(
    subject,
    others.filter((row) => isWritten(contentType, row)),
  );
  if (sources.length === 0) return [{ row: added }];
  const unset = sharedFields(contentType).filter(
    (name) => !changes.has(name) || added[name] == null,
  );
  return sources.map((origin) => ({ origin, row: copyFields(added, origin, unset) }));
}

/** On its first publication, a locale takes the shared fields of a published one. */
async function firstPublications(
  subject: Subject,
  document: StoredDocument,
  written: readonly WrittenRow[],
): Promise<RowState[]> {
  const { inLocale, others } = splitByLocale(document);
  if (inLocale.some((row) => isPublished(row))) return [];
  const sources = await copySources(
    subject,
    others.filter((row) => isPublished(row)),
  );
  const shared = sharedFields(subject.contentType);
  return sources.flatMap((source) => written.map(({ row }) => copyFields(row, source, shared)));
}

/** Lists the shared fields that a write changes, compared as Permit receives them if mapped. */
function changedFields(
  { strapi, uid, contentType, fields }: Subject,
  data: unknown,
  { origin = { id: 0 }, row }: WrittenRow,
): string[] {
  return sharedFields(contentType).filter((name) => {
    if (!fields.includes(name)) return !isSameJson(origin[name], givenValue(data, name, row));
    const [before, after] = [origin, row].map((state) =>
      extractAttributes(strapi, uid, state, [name]),
    );
    return !isSameJson(before, after);
  });
}

/**
 * Lists the rows of other locales as they will be. Strapi only copies the shared fields that
 * changed, to the version it writes last, so locales that differed before stay different.
 */
function syncedRows(
  subject: Subject,
  document: StoredDocument,
  written: readonly WrittenRow[],
  ctx: RequestContext,
): RowState[] {
  const { inLocale, others } = splitByLocale(document);
  const isPublication = isPublishing(document, ctx);
  const targets = others.filter(
    (row) => !hasDrafts(subject.contentType) || isPublished(row) === isPublication,
  );
  const published = inLocale.filter((row) => isPublished(row));
  const writes = isPublication
    ? published.flatMap((origin) => written.map(({ row }) => ({ origin, row })))
    : written;
  return writes.flatMap((write) => {
    const names = changedFields(subject, submittedData(ctx), write);
    if (names.length === 0) return [];
    return targets.map((target) => copyFields(target, write.row, [...names, 'updatedAt']));
  });
}

/**
 * Lists the rows as they will be after an update: the draft, what is published from it if that
 * differs, and the other locales when a field they share changes.
 */
export async function updatedRows(
  subject: Subject,
  document: StoredDocument,
  changes: Changes,
  ctx: RequestContext,
): Promise<RowState[]> {
  const written = await writtenRows(subject, document, changes);
  const first = isPublishing(document, ctx)
    ? await firstPublications(subject, document, written)
    : [];
  const synced = syncedRows(subject, document, written, ctx);
  return [...written.map(({ row }) => row), ...first, ...synced];
}
