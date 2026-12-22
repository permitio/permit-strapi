import type { IPermitClient } from 'permitio';
import type { ContentType, Strapi } from '#server/strapi';
import { attributeSchema } from '#server/utils/attributes';
import { describeError } from '#server/utils/errors';
import { debugLog } from '#server/utils/logger';
import { callPermit, isRefused, readList } from '#server/utils/permit-call';
import { forEachLimit } from '#server/utils/queue';
import { resourceKey } from '#server/utils/resource-key';

const USER_UID = 'plugin::users-permissions.user';
const CONCURRENCY = 5;

const COLLECTION_ACTIONS = {
  find: { name: 'Find' },
  findOne: { name: 'Find One' },
  create: { name: 'Create' },
  update: { name: 'Update' },
  delete: { name: 'Delete' },
};
const SINGLE_ACTIONS = {
  find: { name: 'Find' },
  update: { name: 'Update' },
  delete: { name: 'Delete' },
};

const coreActions = ({ kind }: ContentType) =>
  kind === 'singleType' ? SINGLE_ACTIONS : COLLECTION_ACTIONS;

/** `blog` for `api::blog.post`. */
const apiFolder = (uid: string) => uid.slice('api::'.length, uid.indexOf('.'));

/** Returns null when Permit refuses to create the resource because its key is in use. */
async function getOrCreate({ api }: IPermitClient, type: ContentType, key: string, name: string) {
  const actions = coreActions(type);
  const get = () => callPermit(() => api.resources.get(key), 404);
  return (
    (await get()) ??
    (await callPermit(() => api.resources.create({ key, name, actions }), 409)) ??
    // Another Strapi instance has created it in the meantime.
    (await get())
  );
}

const resourcesService = ({ strapi }: { strapi: Strapi }) => {
  const plugin = () => strapi.plugin('permit-strapi');

  /** Actions of a type beyond the core ones, from the scopes of the routes that lead to it. */
  function customActions(uid: string): string[] {
    const prefix = `${uid}.`;
    const routes = Object.values(strapi.apis)
      .flatMap((api) => Object.values(api.routes ?? {}))
      .flatMap((router) => router.routes ?? []);
    const scopes = routes.flatMap(({ config }) => (config?.auth && config.auth.scope) || []);
    return scopes
      .filter((scope) => scope.startsWith(prefix))
      .map((scope) => scope.slice(prefix.length));
  }

  function actionsOf(type: ContentType): Record<string, { name: string }> {
    const custom = customActions(type.uid).map((action) => [action, { name: action }]);
    return { ...Object.fromEntries(custom), ...coreActions(type) };
  }

  /** Logs what Permit refuses and goes on. Any other failure would hit the next call as well. */
  async function attempt(what: string, call: () => Promise<unknown>) {
    try {
      await callPermit(call, 409);
    } catch (error) {
      if (!isRefused(error)) throw error;
      strapi.log.error(`[permit-strapi] Permit refused ${what}: ${describeError(error)}`);
    }
  }

  async function syncType(permit: IPermitClient, type: ContentType) {
    const { api } = permit;
    const { resourceFields, instanceRoles } = await plugin().service('config').getSettings();
    const key = resourceKey(type.uid);
    const name = type.info.displayName || key;
    const found = await getOrCreate(permit, type, key, name);
    if (!found) {
      strapi.log.error(
        `[permit-strapi] Resource ${key} was not synced: Permit uses its key for a role. ` +
          `Signed-in users are denied access to ${type.uid} until the role has another key.`,
      );
      return;
    }

    if (found.name !== name) await attempt(key, () => api.resources.update(key, { name }));
    for (const [action, { name: actionName }] of Object.entries(actionsOf(type))) {
      if (found.actions && Object.hasOwn(found.actions, action)) continue;
      const create = { key: action, name: actionName };
      await attempt(`${key}:${action}`, () => api.resourceActions.create(key, create));
    }
    const fields = attributeSchema(strapi, type.uid, resourceFields[type.uid] ?? []);
    for (const [attribute, schema] of Object.entries(fields)) {
      const existing = found.attributes?.[attribute];
      if (existing && existing.type !== schema.type) {
        strapi.log.warn(
          `[permit-strapi] Attribute ${key}.${attribute} has the type ${existing.type} in Permit, ` +
            `but Strapi sends ${schema.type}. Change it in Permit.`,
        );
      }
      if (existing) continue;
      const create = { key: attribute, ...schema };
      await attempt(`${key}.${attribute}`, () => api.resourceAttributes.create(key, create));
    }
    for (const role of instanceRoles[type.uid] ?? []) {
      const existing = found.roles?.[role.key];
      if (existing?.name === role.name) continue;
      await attempt(`${key}#${role.key}`, () =>
        existing
          ? api.resourceRoles.update(key, role.key, { name: role.name })
          : api.resourceRoles.create(key, { key: role.key, name: role.name }),
      );
    }
    debugLog(strapi, `[permit-strapi] Synced resource ${key}`);
  }

  async function protectedTypes(): Promise<ContentType[]> {
    const { excluded } = await plugin().service('config').getSettings();
    return Object.values(strapi.contentTypes).filter(
      ({ uid }) => uid.startsWith('api::') && !excluded.includes(uid),
    );
  }

  async function syncTypes(types: ContentType[]) {
    const permit = await plugin().service('client').getClient();
    if (!permit) return;
    await forEachLimit(types, CONCURRENCY, async (type) => {
      try {
        await syncType(permit, type);
      } catch (error) {
        if (!isRefused(error)) throw error;
        strapi.log.error(
          `[permit-strapi] Resource ${resourceKey(type.uid)} was not synced: ${describeError(error)}`,
        );
      }
    });
  }

  return {
    /**
     * Gives every protected content type a resource in Permit, with its actions, its mapped
     * attributes and its instance roles. Adds what is missing and never removes anything, so what
     * was added by hand stays.
     *
     * @throws When Permit cannot be reached or refuses the API key.
     */
    async syncAll() {
      await syncTypes(await protectedTypes());
    },

    /** Does the same for one content type. Does nothing when Permit does not protect it. */
    async sync(uid: string) {
      await syncTypes((await protectedTypes()).filter((type) => type.uid === uid));
    },

    /** Adds the mapped user fields to the user attributes in Permit. */
    async syncUserAttributes() {
      const permit = await plugin().service('client').getClient();
      if (!permit) return;
      const { userFields } = await plugin().service('config').getSettings();
      const attributes = attributeSchema(strapi, USER_UID, userFields);
      const existing = await readList((paging) => permit.api.userAttributes.list(paging));
      const existingKeys = new Set(existing.map(({ key }) => key));
      for (const [key, schema] of Object.entries(attributes)) {
        if (existingKeys.has(key)) continue;
        const create = { key, ...schema };
        await attempt(`user.${key}`, () => permit.api.userAttributes.create(create));
      }
    },

    /**
     * Logs the types that got their own resource since 1.0.1, which used one resource for a whole
     * API folder. Policies on the old resource do not apply to them.
     */
    async reportRenamedKeys() {
      const permit = await plugin().service('client').getClient();
      if (!permit) return;
      const renamed = (await protectedTypes())
        .map(({ uid }) => ({ uid, key: resourceKey(uid), folder: apiFolder(uid) }))
        .filter(({ key, folder }) => key !== folder);
      if (renamed.length === 0) return;
      const folders = [...new Set(renamed.map((type) => type.folder))];
      const old = await Promise.all(
        folders.map((folder) => callPermit(() => permit.api.resources.get(folder), 404)),
      );
      const oldKeys = folders.filter((_folder, index) => old[index]);
      const names = renamed.map(({ uid, key }) => `${uid} is "${key}"`).join(', ');
      if (oldKeys.length === 0) {
        strapi.log.info(`[permit-strapi] Resource keys in Permit: ${names}`);
        return;
      }
      strapi.log.warn(
        `[permit-strapi] Version 1.0.1 used one resource for a whole API folder. Now ${names}. ` +
          `Policies on the old resource ${oldKeys.join(', ')} do not apply to these types.`,
      );
    },
  };
};

export default resourcesService;
