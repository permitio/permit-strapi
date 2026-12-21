import type { Role, Strapi } from '#server/strapi';
import { debugLog } from '#server/utils/logger';

/** Derives a URL-safe Permit.io role key from a UP role object. */
const getRoleKey = (role: Role): string =>
  role.type || role.name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-');

const rolesService = ({ strapi }: { strapi: Strapi }) => ({
  async getUPRoles() {
    const roles = await strapi.db.query('plugin::users-permissions.role').findMany({});
    return roles.filter((role: Role) => role.type !== 'public');
  },

  /** Upserts a single UP role to Permit.io. */
  async createOrUpdatePermitRole(role: Role) {
    const { permit } = strapi;
    if (!permit || role.type === 'public') return;

    const key = getRoleKey(role);
    const { name } = role;

    try {
      await permit.api.roles.get(key);
      await permit.api.roles.update(key, { name });
      debugLog(strapi, `[permit-strapi] Updated role: ${key}`);
    } catch {
      try {
        await permit.api.roles.create({ key, name });
        debugLog(strapi, `[permit-strapi] Created role: ${key}`);
      } catch {
        strapi.log.error(`[permit-strapi] Failed to sync role ${key}. Check Permit access.`);
      }
    }
  },

  async deletePermitRole(role: Role) {
    const { permit } = strapi;
    if (!permit || role.type === 'public') return;

    const key = getRoleKey(role);
    try {
      await permit.api.roles.delete(key);
      debugLog(strapi, `[permit-strapi] Deleted role: ${key}`);
    } catch {
      strapi.log.warn(`[permit-strapi] Could not delete role ${key}. Check Permit access.`);
    }
  },

  /** Upserts all non-public UP roles to Permit.io. Called on bootstrap. */
  async syncRolesToPermit() {
    const { permit } = strapi;
    if (!permit) return;

    const roles = await this.getUPRoles();
    for (const role of roles) {
      await this.createOrUpdatePermitRole(role);
    }
  },
});

export default rolesService;
