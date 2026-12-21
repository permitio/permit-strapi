import { extractAttributes } from '#server/utils/attributes';
import type { Strapi, User } from '#server/strapi';
import { debugLog } from '#server/utils/logger';

const DEFAULT_TENANT = 'default';

const usersService = ({ strapi }: { strapi: Strapi }) => ({
  async getUserWithRole(userId: number | string) {
    const mappings = await strapi
      .plugin('permit-strapi')
      .service('config')
      .getUserAttributeMappings();

    return strapi.db.query('plugin::users-permissions.user').findOne({
      where: { id: userId },
      populate: ['role', ...mappings],
    });
  },

  /** Returns an object of mapped attribute values from a user record. */
  async extractUserAttributes(user: User): Promise<Record<string, unknown>> {
    const mappings = await strapi
      .plugin('permit-strapi')
      .service('config')
      .getUserAttributeMappings();

    return extractAttributes(user, mappings);
  },

  /**
   * Replaces the user's current Permit.io role assignments with the given role.
   * Unassigns all existing roles first to prevent stale accumulation.
   */
  async syncUserRole(key: string, roleType: string) {
    const { permit } = strapi;

    if (!permit) throw new Error('Permit.io client not initialized');
    const current = await permit.api.users.getAssignedRoles({
      user: key,
      tenant: DEFAULT_TENANT,
    });

    await Promise.all(
      current.map((assignment) =>
        permit.api.users.unassignRole({
          user: key,
          role: assignment.role,
          tenant: DEFAULT_TENANT,
        }),
      ),
    );

    await permit.api.users.assignRole({
      user: key,
      role: roleType,
      tenant: DEFAULT_TENANT,
    });

    debugLog(strapi, `[permit-strapi] Assigned role "${roleType}" to user ${key}`);
  },

  /** Syncs a user to Permit.io and assigns their current UP role. */
  async syncUserToPermit(user: User) {
    const { permit } = strapi;
    if (!permit) return false;

    const fullUser = await this.getUserWithRole(user.id);
    if (!fullUser) return false;

    const key = `strapi-${fullUser.id}`;
    const attributes = await this.extractUserAttributes(fullUser);
    attributes['strapiId'] = fullUser.id;

    try {
      await permit.api.users.sync({
        key,
        email: fullUser.email,
        first_name: fullUser.username,
        attributes,
      });
      debugLog(strapi, `[permit-strapi] Synced user: ${key}`);
    } catch {
      strapi.log.error(`[permit-strapi] Failed to sync user ${key}. Check Permit access.`);
      return false;
    }

    const roleType = fullUser.role?.type;
    if (!roleType || roleType === 'public') return true;

    try {
      await this.syncUserRole(key, roleType);
      return true;
    } catch {
      strapi.log.error(`[permit-strapi] Failed to sync role for user ${key}. Check Permit access.`);
      return false;
    }
  },

  /** Bulk syncs all existing UP users to Permit.io. */
  async syncAllUsers() {
    const { permit } = strapi;
    if (!permit) throw new Error('Permit.io client not initialized');

    const allUsers = await strapi.db
      .query('plugin::users-permissions.user')
      .findMany({ populate: ['role'] });

    let synced = 0;
    let failed = 0;

    for (const user of allUsers) {
      try {
        if (await this.syncUserToPermit(user)) synced++;
        else failed++;
      } catch {
        failed++;
      }
    }

    debugLog(strapi, `[permit-strapi] Bulk user sync: ${synced} synced, ${failed} failed`);
    return { synced, failed, total: allUsers.length };
  },

  async deletePermitUser(user: User) {
    const { permit } = strapi;
    if (!permit) return;

    const key = `strapi-${user.id}`;
    try {
      await permit.api.users.delete(key);
      debugLog(strapi, `[permit-strapi] Deleted user: ${key}`);
    } catch {
      strapi.log.warn(`[permit-strapi] Could not delete user ${key}. Check Permit access.`);
    }
  },
});

export default usersService;
