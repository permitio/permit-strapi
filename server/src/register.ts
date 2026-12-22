import type { BeforeWriteEvent, DocumentContext, Strapi } from '#server/strapi';
import { installGate } from '#server/gate/install';
import { afterCommit } from '#server/utils/after-commit';

const ROLE_UID = 'plugin::users-permissions.role';
const USER_UID = 'plugin::users-permissions.user';

/** The Document Service methods that can add or remove a document. The others keep its ID. */
const DOCUMENT_ACTIONS = new Set(['create', 'clone', 'delete']);

/** Returns the ID of the document that was written, or null when nothing was. */
function writtenDocument({ uid, contentType, action }: DocumentContext, result: unknown) {
  if (!uid.startsWith('api::') || contentType.kind !== 'collectionType') return null;
  if (!DOCUMENT_ACTIONS.has(action) || typeof result !== 'object' || result === null) return null;
  if ('entries' in result && Array.isArray(result.entries) && result.entries.length === 0) {
    return null;
  }
  return 'documentId' in result && typeof result.documentId === 'string' ? result.documentId : null;
}

/** Adds the ID to a create or an update that selects fields: its result has only those. */
function selectId({ params }: BeforeWriteEvent) {
  if (params.select) params.select = [...new Set(['id', ...[params.select].flat()])];
}

const register = ({ strapi }: { strapi: Strapi }) => {
  installGate(strapi);

  const plugin = () => strapi.plugin('permit-strapi');

  const syncRoles = () => afterCommit(strapi, 'Roles', () => plugin().service('roles').syncAll());
  strapi.db.lifecycles.subscribe({
    models: [ROLE_UID],
    afterCreate: syncRoles,
    afterUpdate: syncRoles,
    afterDelete: syncRoles,
  });

  const syncUser = ({ result }: { result: { id: number | string } }) =>
    afterCommit(strapi, `User ${result.id}`, () => plugin().service('users').syncUser(result.id));
  strapi.db.lifecycles.subscribe({
    models: [USER_UID],
    beforeCreate: selectId,
    beforeUpdate: selectId,
    afterCreate: syncUser,
    afterUpdate: syncUser,
    afterDelete: syncUser,
  });

  // Publishing replaces database rows, so row hooks cannot tell when a document is gone.
  strapi.documents.use(async (ctx, next) => {
    const result = await next();
    const documentId = writtenDocument(ctx, result);
    if (documentId !== null) {
      await afterCommit(strapi, `Document ${documentId} of ${ctx.uid}`, () =>
        plugin().service('instances').syncInstance(ctx.uid, documentId),
      );
    }
    return result;
  });
};

export default register;
