import type { Strapi } from '#server/strapi';
import { describeError } from '#server/utils/errors';

/**
 * Brings roles, resources and user attributes in Permit up to date with Strapi. Never throws: the
 * settings are saved and the checks work without it, so a failure is only logged.
 *
 * @returns Whether Permit could be reached.
 */
export async function syncSchema(strapi: Strapi): Promise<boolean> {
  const plugin = strapi.plugin('permit-strapi');
  try {
    // First, because it stores the role keys, also when Permit is down. Without them a role that is
    // deleted later would stay with its users in Permit.
    await plugin.service('roles').syncAll();
    await plugin.service('resources').syncAll();
    await plugin.service('resources').syncUserAttributes();
    return true;
  } catch (error) {
    strapi.log.error(
      `[permit-strapi] Could not sync resources and roles with Permit: ${describeError(error)}. ` +
        'Permit keeps what it has. Strapi tries again when it starts or a setting is saved.',
    );
    return false;
  }
}
