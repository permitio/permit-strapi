import type { InstanceRole, RebacSettings } from '#server/services/config';
import type { ControllerContext, Strapi } from '#server/strapi';
import { syncSchema } from '#server/sync-schema';
import { findCollectionType, isRecord, OUTDATED_PAGE, readBody } from '#server/utils/content-types';
import { isPermitKey } from '#server/utils/permit-call';

const KEY_RULE = 'Use only letters, numbers, hyphens and underscores in a role key.';

/** Reads the settings of one type, or returns null when they are not usable. */
function parseRebac(value: unknown): RebacSettings | null {
  if (!isRecord(value)) return null;
  const { enabled, creatorRole, assignCreatorRole } = value;
  if (typeof enabled !== 'boolean' || typeof creatorRole !== 'string') return null;
  if (assignCreatorRole === undefined) return { enabled, creatorRole };
  if (typeof assignCreatorRole !== 'boolean') return null;
  // The role only has to be usable when it is used. Version 1.0.1 stored any text.
  if (enabled && assignCreatorRole && !isPermitKey(creatorRole)) return null;
  return { enabled, creatorRole, assignCreatorRole };
}

function parseInstanceRoles(value: unknown): InstanceRole[] | null {
  if (!Array.isArray(value)) return null;
  const roles: InstanceRole[] = [];
  for (const item of value) {
    if (!isRecord(item)) return null;
    const { key, name } = item;
    if (!isPermitKey(key) || typeof name !== 'string' || !name.trim()) return null;
    roles.push({ key, name: name.trim() });
  }
  return new Set(roles.map(({ key }) => key)).size === roles.length ? roles : null;
}

const rebacController = ({ strapi }: { strapi: Strapi }) => {
  const config = () => strapi.plugin('permit-strapi').service('config');

  return {
    /** Leaves out types that are gone, so the admin page can send the rest back. */
    async getRebacConfig(ctx: ControllerContext) {
      const { rebac } = await config().getSettings();
      const known = Object.entries(rebac).filter(([uid]) => findCollectionType(strapi, uid));
      ctx.body = { config: Object.fromEntries(known) };
    },

    async saveRebacConfig(ctx: ControllerContext) {
      const { config: submitted } = readBody(ctx);
      if (!isRecord(submitted)) return ctx.badRequest(OUTDATED_PAGE);
      const rebac: Record<string, RebacSettings> = {};
      for (const [uid, value] of Object.entries(submitted)) {
        const type = findCollectionType(strapi, uid);
        if (!type) return ctx.badRequest(OUTDATED_PAGE);
        const settings = parseRebac(value);
        if (!settings) {
          return ctx.badRequest(
            `Correct the creator role of ${type.info.displayName || uid}. ${KEY_RULE}`,
          );
        }
        rebac[uid] = settings;
      }
      await config().saveRebac(rebac);
      ctx.body = { success: true };
    },

    async getInstanceRoles(ctx: ControllerContext) {
      const { uid } = ctx.params;
      if (!findCollectionType(strapi, uid)) return ctx.notFound('Collection type not found');
      const { instanceRoles } = await config().getSettings();
      ctx.body = { roles: instanceRoles[uid] ?? [] };
    },

    /** Saves the roles and adds them to the resource in Permit. Roles left out stay in Permit. */
    async saveInstanceRoles(ctx: ControllerContext) {
      const { uid } = ctx.params;
      if (!findCollectionType(strapi, uid)) return ctx.notFound('Collection type not found');
      const roles = parseInstanceRoles(readBody(ctx).roles);
      if (!roles) {
        return ctx.badRequest(`Give each role a name and a key of its own. ${KEY_RULE}`);
      }
      await config().saveInstanceRoles(uid, roles);
      await syncSchema(strapi);
      ctx.body = { success: true };
    },
  };
};

export default rebacController;
