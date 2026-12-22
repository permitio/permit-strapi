import type { Strapi } from '#server/strapi';
import { isMappable } from '#server/utils/attributes';
import { type Connection, parseConnection } from '#server/utils/connection';
import { debugLog } from '#server/utils/logger';

/** How long an instance can act on settings that another instance has changed. */
const SNAPSHOT_TTL_MS = 5000;

const KEYS = {
  connection: 'config',
  excluded: 'excludedResources',
  userFields: 'userAttributeMappings',
  resourceFields: 'resourceAttributeMappings',
  rebac: 'rebacConfig',
  instanceRoles: 'rebacInstanceRoles',
} as const;

export interface RebacSettings {
  enabled: boolean;
  creatorRole: string;
  /** Older settings always store a creator role, so the role is only assigned when this is set. */
  assignCreatorRole?: boolean;
}

export interface InstanceRole {
  key: string;
  name: string;
}

/** Everything the plugin is configured with. Shared between callers, so it is read-only. */
export interface Settings {
  /** Null when the plugin is not connected to Permit. */
  readonly connection: Readonly<Connection & { source: 'config' | 'store' }> | null;
  /** UIDs of the content types that Permit does not protect. */
  readonly excluded: readonly string[];
  /** User fields sent to Permit as user attributes. */
  readonly userFields: readonly string[];
  /** Fields sent to Permit as resource attributes, by content type UID. */
  readonly resourceFields: Readonly<Record<string, readonly string[]>>;
  /** By content type UID. */
  readonly rebac: Readonly<Record<string, Readonly<RebacSettings>>>;
  /** By content type UID. */
  readonly instanceRoles: Readonly<Record<string, readonly Readonly<InstanceRole>[]>>;
}

function asList(value: unknown, key: string): string[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw new TypeError(`The stored setting ${key} is not a list`);
  return value;
}

function asRecord<Value>(value: unknown, key: string): Record<string, Value> {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError(`The stored setting ${key} is not an object`);
  }
  return value as Record<string, Value>;
}

function storedConnection(value: unknown): Settings['connection'] {
  if (value == null) return null;
  const connection = parseConnection(asRecord(value, KEYS.connection));
  if (!connection) throw new Error('The stored Permit connection is empty');
  return { ...connection, source: 'store' };
}

const configService = ({ strapi }: { strapi: Strapi }) => {
  const store = () => strapi.store({ type: 'plugin', name: 'permit-strapi' });
  const read = (key: string) => store().get({ key });

  let snapshot: { settings: Promise<Settings>; expiresAt: number } | undefined;

  async function readConnection(): Promise<Settings['connection']> {
    const plugin = strapi.plugin('permit-strapi');
    const configured = parseConnection({
      apiKey: plugin.config('apiKey'),
      pdpUrl: plugin.config('pdpUrl'),
    });
    if (configured) return { ...configured, source: 'config' };
    return storedConnection(await read(KEYS.connection));
  }

  async function load(): Promise<Settings> {
    const [connection, excluded, userFields, resourceFields, rebac, instanceRoles] =
      await Promise.all([
        readConnection(),
        read(KEYS.excluded),
        read(KEYS.userFields),
        read(KEYS.resourceFields),
        read(KEYS.rebac),
        read(KEYS.instanceRoles),
      ]);
    const mappableFields = (uid: string, fields: unknown, key: string) =>
      asList(fields, key).filter((field) => isMappable(strapi, uid, field));
    return {
      connection,
      excluded: asList(excluded, KEYS.excluded),
      userFields: mappableFields('plugin::users-permissions.user', userFields, KEYS.userFields),
      resourceFields: Object.fromEntries(
        Object.entries(asRecord(resourceFields, KEYS.resourceFields)).map(([uid, fields]) => [
          uid,
          mappableFields(uid, fields, KEYS.resourceFields),
        ]),
      ),
      rebac: asRecord(rebac, KEYS.rebac),
      instanceRoles: asRecord(instanceRoles, KEYS.instanceRoles),
    };
  }

  /** Drops the snapshot even after a failed write, which may still have reached the database. */
  async function write(change: () => Promise<unknown>) {
    try {
      await change();
    } finally {
      snapshot = undefined;
    }
  }

  async function save(key: string, value: unknown) {
    await write(() => store().set({ key, value }));
    debugLog(strapi, `[permit-strapi] Saved ${key}`);
  }

  return {
    /**
     * Returns the current settings. A change made on another Strapi instance shows up within
     * five seconds, a change made on this one at once.
     *
     * @throws When the settings cannot be read. Callers that enforce access must then deny.
     */
    async getSettings(): Promise<Settings> {
      if (snapshot && performance.now() < snapshot.expiresAt) return snapshot.settings;
      const settings = load();
      const current = { settings, expiresAt: Number.POSITIVE_INFINITY };
      const startedAt = performance.now();
      snapshot = current;
      try {
        return await settings;
      } catch (error) {
        if (snapshot === current) snapshot = undefined;
        throw error;
      } finally {
        current.expiresAt = startedAt + SNAPSHOT_TTL_MS;
      }
    },

    async saveConnection({ apiKey, pdpUrl }: Connection) {
      await save(KEYS.connection, { apiKey, pdpUrl });
    },

    async deleteConnection() {
      await write(() => store().delete({ key: KEYS.connection }));
    },

    async saveExcluded(uids: string[]) {
      await save(KEYS.excluded, uids);
    },

    async saveUserFields(fields: string[]) {
      await save(KEYS.userFields, fields);
    },

    async saveResourceFields(fields: Record<string, string[]>) {
      await save(KEYS.resourceFields, fields);
    },

    async saveRebac(rebac: Record<string, RebacSettings>) {
      await save(KEYS.rebac, rebac);
    },

    /** Reads the stored roles again, so the roles another instance has just saved are kept. */
    async saveInstanceRoles(uid: string, roles: InstanceRole[]) {
      const stored = asRecord(await read(KEYS.instanceRoles), KEYS.instanceRoles);
      await save(KEYS.instanceRoles, { ...stored, [uid]: roles });
    },
  };
};

export default configService;
