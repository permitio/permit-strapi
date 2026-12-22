import type { RequestContext } from '#server/strapi';
import type { Subject } from '#server/gate/checks';
import { describeError } from '#server/utils/errors';
import { isRecord } from '#server/utils/content-types';

function createdDocumentId({ status, body }: RequestContext) {
  if (status < 200 || status >= 300 || !isRecord(body) || !isRecord(body['data'])) return null;
  const { documentId } = body['data'];
  return typeof documentId === 'string' && documentId !== '' ? documentId : null;
}

/**
 * Gives the user the creator role on the document that a `create` route has returned.
 *
 * The document must have been created during this request. A custom controller can return one that
 * existed before, and the role would then hand it over. A failure does not change the response,
 * because the document exists by now.
 */
export async function assignCreatorRole(
  { strapi, settings, uid, user }: Subject,
  ctx: RequestContext,
  startedAt: number,
): Promise<void> {
  const rebac = settings.rebac[uid];
  const documentId = createdDocumentId(ctx);
  if (!rebac?.assignCreatorRole || !rebac.creatorRole || !documentId) return;
  try {
    const rows = await strapi.db.query(uid).findMany({ where: { documentId } });
    const isNew = rows.every((row) => new Date(row['createdAt'] as string).getTime() >= startedAt);
    if (rows.length === 0 || !isNew) return;
    const instances = strapi.plugin('permit-strapi').service('instances');
    await instances.assignInstanceRole(user.key, rebac.creatorRole, uid, documentId);
  } catch (error) {
    strapi.log.error(`[permit-strapi] Creator role not assigned: ${describeError(error)}`);
  }
}
