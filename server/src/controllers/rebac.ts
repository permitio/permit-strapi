import type { ControllerContext, Strapi } from '#server/strapi';
import { debugLog } from '#server/utils/logger';

/** "api::article.article" → "article" */
const extractResourceKey = (uid: string): string => uid.split('::')[1]?.split('.')[0] ?? uid;

function isRebacConfig(
  value: unknown,
): value is Record<string, { enabled: boolean; creatorRole: string }> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([uid, settings]) =>
        uid.startsWith('api::') &&
        typeof settings?.enabled === 'boolean' &&
        typeof settings.creatorRole === 'string',
    )
  );
}

const rebacController = ({ strapi }: { strapi: Strapi }) => ({
  async getRebacConfig(ctx: ControllerContext) {
    const config = await strapi.plugin('permit-strapi').service('config').getRebacConfig();
    ctx.body = { config };
  },

  async saveRebacConfig(ctx: ControllerContext) {
    const { config } = ctx.request.body;

    if (!isRebacConfig(config)) {
      return ctx.badRequest('config must be an object');
    }

    await strapi.plugin('permit-strapi').service('config').saveRebacConfig(config);
    ctx.body = { success: true };
  },

  async syncInstances(ctx: ControllerContext) {
    const uid = decodeURIComponent(ctx.params.uid);
    const ct = strapi.contentTypes[uid];

    if (!ct || !uid.startsWith('api::')) {
      return ctx.notFound(`Content type ${uid} not found`);
    }

    try {
      const result = await strapi
        .plugin('permit-strapi')
        .service('instances')
        .syncAllInstances(uid);
      ctx.body = result;
    } catch {
      return ctx.badRequest('Unable to sync instances. Check your Permit configuration.');
    }
  },

  async getInstanceRoles(ctx: ControllerContext) {
    const uid = decodeURIComponent(ctx.params.uid);
    const store = await strapi.plugin('permit-strapi').service('config').getStore();
    const allRoles = (await store.get({ key: 'rebacInstanceRoles' })) as Record<
      string,
      { key: string; name: string }[]
    > | null;
    ctx.body = { roles: allRoles?.[uid] || [] };
  },

  /**
   * Saves instance roles to the Strapi store and syncs them to Permit.io
   * as resource roles on the corresponding resource.
   *
   * Body: `{ roles: [{ key: "owner", name: "Owner" }, ...] }`
   */
  async saveInstanceRoles(ctx: ControllerContext) {
    const uid = decodeURIComponent(ctx.params.uid);
    const { roles } = ctx.request.body;

    if (
      !Array.isArray(roles) ||
      !roles.every((role) => typeof role?.key === 'string' && typeof role.name === 'string')
    ) {
      return ctx.badRequest('roles must be an array of { key, name }');
    }

    const ct = strapi.contentTypes[uid];
    if (!ct || !uid.startsWith('api::')) {
      return ctx.notFound(`Content type ${uid} not found`);
    }

    const store = await strapi.plugin('permit-strapi').service('config').getStore();
    const allRoles =
      ((await store.get({ key: 'rebacInstanceRoles' })) as Record<string, unknown> | null) || {};
    allRoles[uid] = roles;
    await store.set({ key: 'rebacInstanceRoles', value: allRoles });

    const { permit } = strapi;
    if (permit) {
      const resourceKey = extractResourceKey(uid);
      for (const role of roles) {
        try {
          await permit.api.resourceRoles.create(resourceKey, {
            key: role.key,
            name: role.name,
          });
          debugLog(strapi, `[permit-strapi] Created resource role "${role.key}" on ${resourceKey}`);
        } catch {
          try {
            await permit.api.resourceRoles.update(resourceKey, role.key, { name: role.name });
            debugLog(
              strapi,
              `[permit-strapi] Updated resource role "${role.key}" on ${resourceKey}`,
            );
          } catch {
            strapi.log.warn(
              `[permit-strapi] Role sync failed for "${role.key}" on ${resourceKey}.`,
            );
          }
        }
      }
    }

    ctx.body = { success: true };
  },
});

export default rebacController;
