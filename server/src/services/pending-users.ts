import type { Strapi } from '#server/strapi';
import { describeError } from '#server/utils/errors';
import { forEachLimit } from '#server/utils/queue';

const RETRY_INTERVAL_MS = 60_000;
const CONCURRENCY = 5;

/** `strapi.store()` cannot list keys, so this queries its rows. They start with type and name. */
const KEY_PREFIX = 'plugin_permit-strapi_pendingUser_';

/**
 * Remembers the users whose last change, or deletion, may not be in Permit yet. An entry is made
 * before the sync, so it also survives when Strapi stops while Permit does not answer.
 *
 * Strapi instances share the entries. Each sync adds its own and removes only that one, so an
 * instance never forgets a change that another one has made meanwhile.
 */
const pendingUsersService = ({ strapi }: { strapi: Strapi }) => {
  const rows = () => strapi.db.query('strapi::core-store');
  let timer: ReturnType<typeof setInterval> | undefined;
  let running: Promise<void> | undefined;

  async function syncPending() {
    // The oldest first. A user that fails gets a new entry, so the others have their turn too.
    const entries = await rows().findMany({
      where: { key: { $startsWith: KEY_PREFIX } },
      orderBy: { id: 'asc' },
    });
    const users = strapi.plugin('permit-strapi').service('users');
    let synced = 0;
    try {
      // Stops at the first failure, so an outage does not cost a call for every user.
      await forEachLimit(entries, CONCURRENCY, async ({ value }) => {
        if (await users.syncUser(JSON.parse(value))) synced += 1;
      });
    } finally {
      if (synced > 0) strapi.log.info(`[permit-strapi] Synced ${synced} waiting users with Permit`);
    }
  }

  async function retry(): Promise<void> {
    running ??= syncPending()
      .catch((error: unknown) => {
        strapi.log.warn(
          `[permit-strapi] Users still wait for a sync with Permit: ${describeError(error)}. ` +
            'The plugin tries again within a minute.',
        );
      })
      .finally(() => {
        running = undefined;
      });
    return running;
  }

  return {
    /**
     * Adds an entry for a user, in place of older ones. The caller must read the row of the user
     * after this, because that row then has the changes of the older entries too.
     *
     * @returns The entry to forget, or null when a newer one has replaced it already.
     */
    async remember(id: number | string): Promise<number | null> {
      const key = `${KEY_PREFIX}${id}`;
      const row = await rows().create({
        data: { key, value: JSON.stringify(id), type: typeof id },
      });
      if (!row) return null;
      await rows().deleteMany({ where: { key, id: { $lt: row.id } } });
      return row.id;
    },

    async forget(entry: number | null): Promise<void> {
      if (entry !== null) await rows().deleteMany({ where: { id: entry } });
    },

    /** Syncs all remembered users. Never rejects. A call during a run waits for that run. */
    retry,

    /** Retries every minute. The timer does not keep the process alive. */
    startTimer() {
      timer = setInterval(() => void retry(), RETRY_INTERVAL_MS);
      timer.unref();
    },

    stopTimer() {
      clearInterval(timer);
    },
  };
};

export default pendingUsersService;
