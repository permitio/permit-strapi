import type { IPermitClient } from 'permitio';
import type { Role, Strapi } from '#server/strapi';
import { describeError } from '#server/utils/errors';
import { debugLog } from '#server/utils/logger';
import {
  callPermit,
  isPermitKey,
  isRefused,
  readList,
  sendInBatches,
} from '#server/utils/permit-call';
import { createQueue } from '#server/utils/queue';

const ROLE_UID = 'plugin::users-permissions.role';
const DEFAULT_TENANT = 'default';
const MAX_RELEASE_ROUNDS = 5;
/** Stored keys of the roles the plugin has synced, to find the ones Strapi has deleted since. */
const SYNCED_ROLES = 'syncedRoles';

/** The key of a Strapi role in Permit. */
const roleKey = (role: Role): string =>
  role.type || role.name.toLowerCase().replaceAll(/[^a-z0-9]+/gu, '-');

/** The synced users that have a role in the default tenant. */
async function assignedUsers({ api }: IPermitClient, role: string): Promise<string[]> {
  const rows = await readList((paging) =>
    api.roleAssignments.list({ tenant: DEFAULT_TENANT, role: [role], ...paging }),
  );
  const users = rows
    .filter((row) => !row.resource_instance && row.user.startsWith('strapi-'))
    .map((row) => row.user);
  return [...new Set(users)];
}

/**
 * Takes a role that is gone from Strapi away from the synced users. The role and its permissions
 * stay in Permit. Looks again after each round, because pages shift while rows change.
 *
 * @returns Whether no synced user has the role any more.
 */
async function releaseRole(permit: IPermitClient, role: string): Promise<boolean> {
  for (let round = 0; round < MAX_RELEASE_ROUNDS; round += 1) {
    const users = await assignedUsers(permit, role);
    if (users.length === 0) return true;
    await sendInBatches(
      users.map((user) => ({ user, role, tenant: DEFAULT_TENANT })),
      (batch) => permit.api.roleAssignments.bulkUnassign(batch),
    );
  }
  return false;
}

const rolesService = ({ strapi }: { strapi: Strapi }) => {
  const enqueue = createQueue<void>(1);
  const store = () => strapi.store({ type: 'plugin', name: 'permit-strapi' });

  async function readSyncedKeys(): Promise<string[]> {
    const keys = await store().get({ key: SYNCED_ROLES });
    return Array.isArray(keys) ? keys.filter((key) => isPermitKey(key)) : [];
  }

  async function saveSyncedKeys(keys: string[]) {
    await store().set({ key: SYNCED_ROLES, value: keys });
  }

  /** Strapi's roles by Permit key. Public belongs to anonymous visitors, so it is never synced. */
  async function strapiRoles(): Promise<Map<string, Role>> {
    const roles = await strapi.db.query(ROLE_UID).findMany({});
    return new Map(
      roles.filter(({ type }) => type !== 'public').map((role) => [roleKey(role), role]),
    );
  }

  async function ensureRole({ api }: IPermitClient, key: string, name: string) {
    const get = () => callPermit(() => api.roles.get(key), 404);
    const role =
      (await get()) ??
      (await callPermit(() => api.roles.create({ key, name }), 409)) ??
      // Another Strapi instance can have created it at the same time.
      (await get());
    if (!role) {
      strapi.log.error(
        `[permit-strapi] Role ${key} was not synced: Permit uses its key for a resource. ` +
          'Users with this role have no role in Permit until one of the two has another key.',
      );
      return;
    }
    if (role.name !== name) await callPermit(() => api.roles.update(key, { name }));
    debugLog(strapi, `[permit-strapi] Synced role ${key}`);
  }

  async function syncRoles() {
    const permit = await strapi.plugin('permit-strapi').service('client').getClient();
    if (!permit) return;
    const roles = await strapiRoles();
    const synced = await readSyncedKeys();
    const known = new Set([...synced, ...[...roles.keys()].filter((key) => isPermitKey(key))]);
    // Stored first: a role must not reach Permit before the plugin can take it back.
    if (known.size > synced.length) await saveSyncedKeys([...known]);

    for (const [key, { name }] of roles) {
      if (!isPermitKey(key)) {
        strapi.log.error(
          `[permit-strapi] Role "${name}" is not in Permit: the role type "${key}" may only ` +
            'have the letters a to z, digits, hyphens and underscores.',
        );
        continue;
      }
      try {
        await ensureRole(permit, key, name);
      } catch (error) {
        if (!isRefused(error)) throw error;
        strapi.log.error(`[permit-strapi] Role ${key} was not synced: ${describeError(error)}`);
      }
    }

    const gone = [...known].filter((key) => !roles.has(key));
    for (const key of gone) {
      if (!(await releaseRole(permit, key))) continue;
      strapi.log.info(`[permit-strapi] Took the deleted role ${key} away from all synced users.`);
      // Read again: another Strapi instance can have added a role meanwhile.
      await saveSyncedKeys((await readSyncedKeys()).filter((stored) => stored !== key));
    }
  }

  return {
    /** The Permit key of the role a user should have, or null without one or for Public. */
    assignableKey(role: Role | null | undefined): string | null {
      return role && role.type !== 'public' ? roleKey(role) : null;
    },

    /** Keys of the roles that Strapi has or had. Other roles in Permit are made by hand. */
    async getStrapiKeys(): Promise<Set<string>> {
      const [roles, synced] = await Promise.all([strapiRoles(), readSyncedKeys()]);
      return new Set([...roles.keys(), ...synced]);
    },

    /**
     * Makes Permit follow Strapi's roles: creates missing ones, updates changed names, and takes
     * deleted ones away from the synced users. Never deletes a role or changes its permissions.
     *
     * @throws When Permit cannot be reached or refuses the API key.
     */
    syncAll: () => enqueue('all', syncRoles),
  };
};

export default rolesService;
