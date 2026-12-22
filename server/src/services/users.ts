import { type IPermitClient, PermitApiError, type UserCreate, type UserRead } from 'permitio';
import type { Strapi, User } from '#server/strapi';
import { extractAttributes } from '#server/utils/attributes';
import { describeError } from '#server/utils/errors';
import { debugLog } from '#server/utils/logger';
import {
  callPermit,
  isPermitKey,
  isRefused,
  readList,
  retryUnanswered,
  sendInBatches,
} from '#server/utils/permit-call';
import { createQueue, forEachLimit } from '#server/utils/queue';
import { rowPages } from '#server/utils/row-pages';
import { isSameJson } from '#server/utils/same-json';

const USER_UID = 'plugin::users-permissions.user';
const DEFAULT_TENANT = 'default';
const CONCURRENCY = 5;
/** Rounds for a user who keeps changing while being synced. */
const MAX_ROUNDS = 5;

export interface SyncResult {
  synced: number;
  failed: number;
  total: number;
}

/** What Permit should have for a user, as far as Strapi decides it. */
interface Wanted {
  key: string;
  email: string | null;
  first_name: string | null;
  attributes: Record<string, unknown>;
  role: string | null;
  /** What could not be taken from the Strapi user. */
  problems: string[];
}

/** What Strapi decides in Permit. The other attributes and roles are made by hand and stay. */
interface Ownership {
  fields: readonly string[];
  attributes: ReadonlySet<string>;
  roles: ReadonlySet<string>;
}

/** The difference between Strapi and Permit for one user. */
interface Plan {
  user: User;
  wanted: Wanted;
  existing: UserRead | null;
  /** Null when Permit already has all of it. */
  write: UserCreate | null;
  assign: string | null;
  unassign: string[];
}

/**
 * Whether Permit can still take the other users. It answers 500 to a value it cannot store, and
 * anyone who can sign up can choose one, such as a name with a NUL character.
 */
const isUserProblem = (error: unknown) =>
  isRefused(error) || (error instanceof PermitApiError && error.status === 500);

/** Permit got a new connection, or none, while users were being sent to the old one. */
class ConnectionChangedError extends Error {
  override name = 'ConnectionChangedError';
}

export const userKey = (id: number | string) => `strapi-${id}`;

const assignment = (user: string, role: string) => ({ user, role, tenant: DEFAULT_TENANT });

const rolesGivenBy = (plans: Plan[]) =>
  plans.flatMap(({ wanted, assign }) => (assign ? [assignment(wanted.key, assign)] : []));

/**
 * Sends users, without the email addresses that Permit refuses. It is stricter about them than
 * Strapi, and one such address makes it refuse the whole call, so a refused call is split.
 *
 * @returns The keys of the users that Permit has without their address.
 */
async function sendUsers(
  users: UserCreate[],
  send: (users: UserCreate[]) => Promise<unknown>,
): Promise<string[]> {
  if (users.length === 0) return [];
  try {
    await callPermit(() => send(users));
    return [];
  } catch (error) {
    if (!(error instanceof PermitApiError) || error.status !== 422) throw error;
    const [first] = users;
    if (first && users.length > 1) {
      const middle = Math.ceil(users.length / 2);
      const keys = await sendUsers(users.slice(0, middle), send);
      return [...keys, ...(await sendUsers(users.slice(middle), send))];
    }
    if (!first?.email) throw error;
    // Null also removes the previous address.
    await callPermit(() => send([{ ...first, email: null }]));
    return [first.key];
  }
}

/** Returns the keys of the users that Permit has without their email address. */
async function applyInBulk({ api }: IPermitClient, plans: Plan[]): Promise<string[]> {
  const created: UserCreate[] = [];
  const replaced: UserCreate[] = [];
  for (const { write, existing } of plans) {
    if (write) (existing ? replaced : created).push(write);
  }
  // Create refuses a user that Permit has after all. Replace would wipe attributes added there.
  const withoutEmail = [
    ...(await sendUsers(created, (users) => api.users.bulkUserCreate(users))),
    ...(await sendUsers(replaced, (users) => api.users.bulkUserReplace(users))),
  ];
  await sendInBatches(rolesGivenBy(plans), (batch) => api.roleAssignments.bulkAssign(batch));
  await sendInBatches(
    plans.flatMap(({ wanted, unassign }) => unassign.map((role) => assignment(wanted.key, role))),
    (batch) => api.roleAssignments.bulkUnassign(batch),
  );
  return withoutEmail;
}

const usersService = ({ strapi }: { strapi: Strapi }) => {
  const enqueue = createQueue<boolean>(CONCURRENCY);
  let runningSync: Promise<SyncResult> | undefined;

  const plugin = () => strapi.plugin('permit-strapi');
  const logError = (message: string) => strapi.log.error(`[permit-strapi] ${message}`);
  const settings = () => plugin().service('config').getSettings();
  const getClient = () => plugin().service('client').getClient();

  function reportWithoutEmail(keys: string[]) {
    if (keys.length === 0) return;
    strapi.log.warn(
      `[permit-strapi] Permit refused the email addresses of ${keys.join(', ')}. ` +
        'It has these users without them.',
    );
  }

  /**
   * Every attribute a user field can have in Permit, mapped now or not. So the value of a field that
   * is no longer mapped goes away, and so do the private fields that 1.0.1 could send.
   */
  function ownedAttributes(): Set<string> {
    const fields = Object.keys(strapi.contentTypes[USER_UID]?.attributes ?? {});
    return new Set(['strapiId', ...fields.flatMap((name) => [name, `${name}Id`, `${name}Ids`])]);
  }

  async function readOwnership(): Promise<Ownership> {
    const [{ userFields: fields }, roles] = await Promise.all([
      settings(),
      plugin().service('roles').getStrapiKeys(),
    ]);
    return { fields, attributes: ownedAttributes(), roles };
  }

  function wantedOf(user: User, fields: readonly string[]): Wanted {
    const problems: string[] = [];
    let attributes: Record<string, unknown> = {};
    try {
      attributes = extractAttributes(strapi, USER_UID, user, fields);
    } catch (error) {
      problems.push(`attributes (${describeError(error)})`);
    }
    let role = plugin().service('roles').assignableKey(user.role);
    if (role !== null && !isPermitKey(role)) {
      problems.push('role (Permit does not accept its type as a key)');
      role = null;
    }
    return {
      key: userKey(user.id),
      email: user.email || null,
      first_name: user.username || null,
      attributes: { ...attributes, strapiId: user.id },
      role,
      problems,
    };
  }

  /**
   * Compares a user in Strapi with Permit.
   *
   * @param given - The role the user got a moment ago. Strapi can have deleted it since, and then
   *   it is no longer in `owned`.
   */
  function planFor(
    user: User,
    existing: UserRead | null,
    owned: Ownership,
    given: string | null = null,
  ): Plan {
    const wanted = wantedOf(user, owned.fields);
    const { key, email, first_name, role } = wanted;
    // Permit replaces all attributes of a user, so the ones added by hand have to be sent along.
    const kept = Object.entries(existing?.attributes ?? {}).filter(
      ([name]) => !owned.attributes.has(name),
    );
    const attributes = { ...Object.fromEntries(kept), ...wanted.attributes };
    const isCurrent =
      existing !== null &&
      (existing.email ?? null) === email &&
      (existing.first_name ?? null) === first_name &&
      isSameJson(existing.attributes, attributes);
    const roles = (existing?.roles ?? [])
      .filter(({ tenant }) => tenant === DEFAULT_TENANT)
      .map(({ role: name }) => name);
    return {
      user,
      wanted,
      existing,
      write: isCurrent ? null : { key, email, first_name, attributes },
      assign: role !== null && !roles.includes(role) ? role : null,
      unassign: roles.filter((name) => name !== role && (owned.roles.has(name) || name === given)),
    };
  }

  async function assignRole({ api }: IPermitClient, user: string, role: string) {
    const assign = () => api.roleAssignments.assign(assignment(user, role));
    if (await callPermit(assign, 404)) return;
    // The role can be so new that it is not in Permit yet.
    await plugin().service('roles').syncAll();
    await callPermit(assign);
  }

  /**
   * Applies a plan. The steps are independent: a refused attribute must not keep an old role alive.
   *
   * @returns Whether Permit has everything now.
   * @throws When Permit failed, after a 500 only once all steps have run.
   */
  async function apply(permit: IPermitClient, { wanted, write, assign, unassign }: Plan) {
    const { key } = wanted;
    const problems = [...wanted.problems];
    let failure: unknown;
    async function step(what: string, run: () => Promise<unknown>) {
      try {
        await run();
      } catch (error) {
        if (!isUserProblem(error)) throw error;
        // Only the user step sends values that Permit can fail on every time.
        if (!isRefused(error) && what !== 'user') failure ??= error;
        problems.push(`${what} (${describeError(error)})`);
      }
    }
    if (write) {
      const send = ([user = write]: UserCreate[]) => permit.api.users.sync(user);
      await step('user', async () => reportWithoutEmail(await sendUsers([write], send)));
    }
    if (assign) await step(`role ${assign}`, () => assignRole(permit, key, assign));
    for (const role of unassign) {
      await step(`removal of role ${role}`, () =>
        callPermit(() => permit.api.roleAssignments.unassign(assignment(key, role)), 404),
      );
    }
    if (problems.length > 0) logError(`User ${key} was not fully synced: ${problems.join(', ')}`);
    if (failure) throw failure;
    return problems.length === 0;
  }

  async function readUser(id: number | string) {
    const { userFields } = await settings();
    return strapi.db.query(USER_UID).findOne({ where: { id }, populate: ['role', ...userFields] });
  }

  /**
   * Makes Permit follow the current database row of a user, and removes a user without a row.
   *
   * Reads the row again afterwards. Another Strapi instance can have saved the user in between,
   * and the last write to Permit must not be the older one.
   */
  async function reconcile(id: number | string): Promise<boolean> {
    const permit = await getClient();
    if (!permit) throw new ConnectionChangedError();
    const key = userKey(id);
    let complete = false;
    let before: Wanted | undefined;
    for (let round = 0; round < MAX_ROUNDS; round += 1) {
      const [user, owned] = await Promise.all([readUser(id), readOwnership()]);
      if (!user) {
        await callPermit(() => permit.api.users.delete(key), 404);
        return true;
      }
      if (before && isSameJson(wantedOf(user, owned.fields), before)) return complete;
      const existing = await callPermit(() => permit.api.users.get(key), 404);
      const plan = planFor(user, existing, owned, before?.role);
      complete = await apply(permit, plan);
      before = plan.wanted;
    }
    logError(`User ${key} kept changing while it was synced. Run Sync All Users.`);
    return false;
  }

  /** The user stays remembered when this throws, or when Strapi stops before it is done. */
  async function syncUser(id: number | string): Promise<boolean> {
    if (!(await getClient())) return false;
    const pending = plugin().service('pendingUsers');
    const entry = await pending.remember(id);
    const complete = await enqueue(userKey(id), () => reconcile(id));
    await pending.forget(entry);
    return complete;
  }

  /** Returns the users whose row is gone or different from what was just sent to Permit. */
  async function changedSince(plans: Plan[], fields: readonly string[]): Promise<Plan[]> {
    const rows = await strapi.db.query(USER_UID).findMany({
      where: { id: { $in: plans.map(({ user }) => user.id) } },
      populate: ['role', ...fields],
    });
    const byId = new Map(rows.map((row) => [row.id, row]));
    return plans.filter(({ user, wanted }) => {
      const row = byId.get(user.id);
      return !row || !isSameJson(wantedOf(row, fields), wanted);
    });
  }

  /** Returns how many users of the page Permit has completely. */
  async function syncPage(
    permit: IPermitClient,
    page: User[],
    existing: Map<string, UserRead>,
    owned: Ownership,
  ): Promise<number> {
    const plans = page.map((user) => planFor(user, existing.get(userKey(user.id)) ?? null, owned));
    // One by one also reports what is wrong with each user.
    let single = plans.filter(({ wanted }) => wanted.problems.length > 0);
    const rest = plans.filter(({ wanted }) => wanted.problems.length === 0);
    try {
      reportWithoutEmail(await retryUnanswered(() => applyInBulk(permit, rest)));
      const changed = await changedSince(rest, owned.fields);
      // Strapi can have deleted a role that was just given, and then nothing else takes it back.
      await retryUnanswered(() =>
        sendInBatches(rolesGivenBy(changed), (batch) =>
          permit.api.roleAssignments.bulkUnassign(batch),
        ),
      );
      single = [...single, ...changed];
    } catch (error) {
      if (!isUserProblem(error)) throw error;
      single = plans;
    }
    let failed = 0;
    await forEachLimit(single, CONCURRENCY, async ({ user }) => {
      if (!(await retryUnanswered(() => syncUser(user.id)))) failed += 1;
    });
    return page.length - failed;
  }

  async function syncAll(): Promise<SyncResult> {
    const permit = await getClient();
    if (!permit) throw new Error('The plugin is not connected to Permit');
    let synced = 0;
    let total = 0;
    try {
      await retryUnanswered(() => plugin().service('roles').syncAll());
      const owned = await readOwnership();
      const users = await readList((paging) =>
        retryUnanswered(async () => (await permit.api.users.list(paging)).data),
      );
      const existing = new Map(users.map((user) => [user.key, user]));
      const populate = ['role', ...owned.fields];
      for await (const page of rowPages(strapi.db.query(USER_UID), { populate })) {
        if ((await getClient()) !== permit) throw new ConnectionChangedError();
        total += page.length;
        synced += await syncPage(permit, page, existing, owned);
      }
    } catch (error) {
      total = await strapi.db.query(USER_UID).count({});
      logError(`Sync All Users stopped: ${describeError(error)}. It is safe to run it again.`);
    }
    debugLog(strapi, `[permit-strapi] Synced ${synced} of ${total} users`);
    return { synced, failed: total - synced, total };
  }

  return {
    /**
     * Syncs one user with the state Strapi has when it is their turn, or removes them from Permit
     * when Strapi does not have them any more.
     *
     * @returns Whether Permit has everything. What it refused is logged.
     * @throws When Permit cannot be reached or refuses the API key. The user is then synced again
     *   later, also after a restart.
     */
    syncUser,

    /**
     * Syncs all users and counts them. Users that Permit already has as they are cost no write,
     * so running it again is quick. A call during a run gets the result of that run.
     *
     * @throws When the plugin is not connected to Permit.
     */
    async syncAllUsers(): Promise<SyncResult> {
      runningSync ??= syncAll().finally(() => {
        runningSync = undefined;
      });
      return runningSync;
    },
  };
};

export default usersService;
