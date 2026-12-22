import type { IPermitClient } from 'permitio';
import type { Strapi } from '#server/strapi';
import { describeError } from '#server/utils/errors';
import { debugLog } from '#server/utils/logger';
import { BATCH_SIZE, callPermit, isPermitKey, readList } from '#server/utils/permit-call';
import { createQueue, forEachLimit } from '#server/utils/queue';
import { resourceKey } from '#server/utils/resource-key';
import { rowPages } from '#server/utils/row-pages';
import type { SyncResult } from '#server/services/users';

const DEFAULT_TENANT = 'default';
const CONCURRENCY = 5;

const instanceOf = (uid: string, documentId: string) => ({
  resource: resourceKey(uid),
  key: documentId,
  tenant: DEFAULT_TENANT,
});

const instancesService = ({ strapi }: { strapi: Strapi }) => {
  const enqueue = createQueue<void>(CONCURRENCY);
  const runningSyncs = new Map<string, Promise<SyncResult>>();

  const plugin = () => strapi.plugin('permit-strapi');

  async function hasInstances(uid: string): Promise<boolean> {
    const { excluded, rebac } = await plugin().service('config').getSettings();
    return !excluded.includes(uid) && rebac[uid]?.enabled === true;
  }

  async function reconcile(uid: string, documentId: string) {
    const permit = await plugin().service('client').getClient();
    if (!permit || !(await hasInstances(uid))) return;
    const { api } = permit;
    const rows = await strapi.db.query(uid).count({ where: { documentId } });
    if (rows > 0) {
      const instance = instanceOf(uid, documentId);
      await callPermit(() => api.resourceInstances.create(instance), 409);
    } else {
      const instance = `${resourceKey(uid)}:${documentId}`;
      await callPermit(() => api.resourceInstances.delete(instance), 404);
    }
    debugLog(strapi, `[permit-strapi] Synced instance ${resourceKey(uid)}:${documentId}`);
  }

  const syncInstance = (uid: string, documentId: string) =>
    enqueue(`${uid}:${documentId}`, () => reconcile(uid, documentId));

  /** A document has a row per locale and status. */
  async function readDocumentIds(uid: string): Promise<Set<string>> {
    const documentIds = new Set<string>();
    for await (const rows of rowPages(strapi.db.query(uid), { select: ['id', 'documentId'] })) {
      for (const { documentId } of rows) if (documentId) documentIds.add(documentId);
    }
    return documentIds;
  }

  async function createInstances({ api }: IPermitClient, uid: string, batch: string[]) {
    const instances = batch.map((documentId) => instanceOf(uid, documentId));
    await callPermit(() => api.resourceInstances.bulkReplace(instances));
    // Documents that were deleted during the sync must not come back as instances.
    const rows = await strapi.db.query(uid).findMany({
      select: ['documentId'],
      where: { documentId: { $in: batch } },
    });
    const left = new Set(rows.map(({ documentId }) => documentId));
    const deleted = batch.filter((documentId) => !left.has(documentId));
    await forEachLimit(deleted, CONCURRENCY, (documentId) => syncInstance(uid, documentId));
  }

  /** Strapi creates IDs that Permit accepts, but an application or an import can set its own. */
  function reportRefused(uid: string, [first, ...others]: string[]) {
    if (first === undefined) return;
    const more = others.length > 0 ? ` and ${others.length} more` : '';
    strapi.log.error(
      `[permit-strapi] Documents of ${uid} without an instance in Permit: "${first}"${more}. ` +
        'Their IDs may only have the letters a to z, digits, hyphens and underscores.',
    );
  }

  async function syncAll(uid: string): Promise<SyncResult> {
    const permit = await plugin().service('client').getClient();
    if (!permit) throw new Error('The plugin is not connected to Permit');
    const documentIds = [...(await readDocumentIds(uid))];
    const total = documentIds.length;
    const refused = documentIds.filter((documentId) => !isPermitKey(documentId));
    reportRefused(uid, refused);
    const missing = new Set(documentIds.filter((documentId) => isPermitKey(documentId)));
    try {
      await plugin().service('resources').sync(uid);
      // Replacing an instance empties the attributes added in Permit, so only missing ones are
      // sent. A list that changes while it is read can skip one: look twice before writing.
      for (let round = 0; round < 2 && missing.size > 0; round += 1) {
        const resource = resourceKey(uid);
        const rows = await readList((paging) =>
          permit.api.resourceInstances.list({ resource, ...paging }),
        );
        for (const { key } of rows) missing.delete(key);
      }
      while (missing.size > 0) {
        const batch = [...missing].slice(0, BATCH_SIZE);
        await createInstances(permit, uid, batch);
        for (const documentId of batch) missing.delete(documentId);
      }
    } catch (error) {
      strapi.log.error(
        `[permit-strapi] Sync Instances of ${resourceKey(uid)} stopped: ${describeError(error)}. ` +
          'It is safe to run it again.',
      );
    }
    const failed = refused.length + missing.size;
    debugLog(strapi, `[permit-strapi] Synced ${total - failed} of ${total} documents of ${uid}`);
    return { synced: total - failed, failed, total };
  }

  return {
    /**
     * Creates the instance of a document when it is missing, or deletes it when the document has
     * no row left. Does nothing for a type without instances.
     *
     * @throws When Permit fails or refuses the instance.
     */
    syncInstance,

    /**
     * Gives a user an instance role on a document, such as the creator role. Permit creates the
     * instance when it is missing. Never throws: the document exists, so a failure is only logged.
     *
     * @param userKey - The key of the user in Permit, `strapi-<id>`.
     */
    async assignInstanceRole(
      userKey: string,
      role: string,
      uid: string,
      documentId: string,
    ): Promise<void> {
      try {
        const permit = await plugin().service('client').getClient();
        if (!permit) return;
        const assignment = {
          user: userKey,
          role,
          resource_instance: `${resourceKey(uid)}:${documentId}`,
          tenant: DEFAULT_TENANT,
        };
        const assign = () => permit.api.roleAssignments.assign(assignment);
        // Refused when the sync of the new document creates the instance at the same moment.
        if (!(await callPermit(assign, 409))) await callPermit(assign);
      } catch (error) {
        strapi.log.error(
          `[permit-strapi] Role ${role} on document ${documentId} of ${uid} was not given to ` +
            `${userKey}: ${describeError(error)}`,
        );
      }
    },

    /**
     * Creates the missing instances of all documents of a type and counts the documents. Existing
     * instances are left alone. A call during a run gets the result of that run.
     *
     * @throws When the plugin is not connected to Permit.
     */
    async syncAllInstances(uid: string): Promise<SyncResult> {
      const running = runningSyncs.get(uid);
      if (running) return running;
      const sync = syncAll(uid).finally(() => runningSyncs.delete(uid));
      runningSyncs.set(uid, sync);
      return sync;
    },
  };
};

export default instancesService;
