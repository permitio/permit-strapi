import type { Attribute, Entity, Strapi } from '#server/strapi';
import type { RowState, Subject } from '#server/gate/checks';
import { forbidden } from '#server/gate/errors';
import { hasDrafts } from '#server/gate/relations';

/** Finds the published row behind each related draft. Strapi drops the ones that have none. */
async function publishedTargets(
  strapi: Strapi,
  target: string,
  related: readonly Entity[],
): Promise<Entity[]> {
  if (related.length === 0) return [];
  const published = await strapi.db.query(target).findMany({
    where: {
      documentId: { $in: related.map(({ documentId }) => documentId) },
      publishedAt: { $notNull: true },
    },
  });
  return related.flatMap(({ documentId, locale }) =>
    published.filter((row) => row.documentId === documentId && row['locale'] === locale),
  );
}

function draftRelation({ strapi }: Subject, attribute: Attribute | undefined) {
  const target = attribute?.type === 'relation' ? attribute.target : undefined;
  return target && hasDrafts(strapi.contentType(target)) ? target : undefined;
}

/**
 * Whether the published version of a relation cannot be known before. A published row gets a new
 * ID, which a relation to itself then holds. From one locale to another, Strapi links either the
 * same locale or the related one, and which one differs from request to request.
 */
function isUnpredictable(row: RowState, related: Entity) {
  const isItself = row.documentId !== undefined && row.documentId === related.documentId;
  const isOtherLocale =
    row['locale'] != null && related['locale'] != null && row['locale'] !== related['locale'];
  return isItself || isOtherLocale;
}

async function publishRow(subject: Subject, row: RowState) {
  const published: RowState = { ...row, publishedAt: new Date().toISOString() };
  let isDifferent = subject.fields.includes('publishedAt');
  for (const name of subject.fields) {
    const attribute = subject.contentType.attributes[name];
    const target = draftRelation(subject, attribute);
    const value = row[name];
    if (!target || value == null) continue;
    const related = [value].flat() as Entity[];
    if (related.some((relatedRow) => isUnpredictable(row, relatedRow))) throw forbidden();
    const targets = await publishedTargets(subject.strapi, target, related);
    published[name] = attribute?.relation?.endsWith('Many') ? targets : targets[0];
    isDifferent ||= String(targets.map(({ id }) => id)) !== String(related.map(({ id }) => id));
  }
  return isDifferent ? published : null;
}

/**
 * Lists the rows that Strapi adds when it publishes the given ones, as far as they differ. A draft
 * is related to drafts, and its published version to the published versions of these.
 */
export async function publishedVersions(
  subject: Subject,
  rows: readonly RowState[],
): Promise<RowState[]> {
  if (!hasDrafts(subject.contentType)) return [];
  const drafts = rows.filter((row) => row['publishedAt'] == null);
  const versions = await Promise.all(drafts.map((row) => publishRow(subject, row)));
  return versions.filter((row) => row !== null);
}
