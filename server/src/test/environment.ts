import { vi } from 'vitest';
import { permitApiError } from '#server/test/permit';

type Row = Record<string, unknown>;

interface Paging {
  page?: number;
  perPage?: number;
}

interface Resource {
  key: string;
  name: string;
  actions: Record<string, { name: string }>;
  attributes: Record<string, { type: string }>;
  roles: Record<string, { name: string }>;
}

interface User {
  key: string;
  email: string | null;
  first_name: string | null;
  attributes: Row;
}

interface UserWrite {
  key: string;
  email?: string | null;
  first_name?: string | null;
  attributes?: Row;
}

interface Assignment {
  user: string;
  role: string;
  tenant: string;
  resource_instance?: string;
}

interface Instance {
  resource: string;
  key: string;
  tenant: string;
  attributes?: Row;
}

const missing = () => permitApiError(404, 'NOT_FOUND');
const duplicate = () => permitApiError(409, 'DUPLICATE_ENTITY');
const invalid = () => permitApiError(422, 'VALIDATION_ERROR');

/** Permit has these user attributes from the start. */
const BUILT_IN_USER_ATTRIBUTES = ['email', 'key', 'roles'];

function checkKey(key: string) {
  if (!/^[\w-]+$/u.test(key)) throw invalid();
}

/** Permit refuses a bulk call without items. */
function checkBatch(items: unknown[]) {
  if (items.length === 0) throw permitApiError(400, 'BAD_REQUEST');
}

/** Permit takes fewer email addresses than Strapi. Null removes the address. */
function checkEmails(users: UserWrite[]) {
  const isValid = ({ email }: UserWrite) =>
    email == null || /^[^@\s]+@[^@\s]+\.(?!(?:test|local|localhost|invalid)$)[a-z]+$/u.test(email);
  if (!users.every((user) => isValid(user))) throw invalid();
}

function find<Value>(items: Map<string, Value>, key: string): Value {
  const item = items.get(key);
  if (!item) throw missing();
  return item;
}

function add<Value>(items: Map<string, Value>, key: string, value: Value) {
  checkKey(key);
  if (items.has(key)) throw duplicate();
  items.set(key, value);
}

/** Like `add`, for the parts of a resource. */
function addPart<Value>(parts: Record<string, Value>, key: string, value: Value) {
  checkKey(key);
  if (Object.hasOwn(parts, key)) throw duplicate();
  parts[key] = value;
}

/** Permit refuses to return more than 100 rows at once. */
function pageOf<Value>(rows: Value[], { page = 1, perPage = 30 }: Paging) {
  if (perPage > 100) throw invalid();
  return structuredClone(rows.slice((page - 1) * perPage, page * perPage));
}

const isSame = (first: Assignment, second: Assignment) =>
  first.user === second.user &&
  first.role === second.role &&
  first.tenant === second.tenant &&
  first.resource_instance === second.resource_instance;

/**
 * A Permit environment in memory, with the answers of the real API for the calls of the sync.
 * Tests look at what it holds afterwards. Every call is a mock, so a test can make one fail.
 */
export function createEnvironment() {
  const state = {
    resources: new Map<string, Resource>(),
    roles: new Map<string, { key: string; name: string }>(),
    users: new Map<string, User>(),
    userAttributes: new Map<string, { key: string; type: string }>(),
    /** By `resource:key`. */
    instances: new Map<string, Instance>(),
    assignments: [] as Assignment[],
  };

  function readUser(user: User) {
    const roles = state.assignments
      .filter((row) => row.user === user.key && !row.resource_instance)
      .map(({ role, tenant }) => ({ role, tenant }));
    return structuredClone({ ...user, roles });
  }

  function writeUser({ key, ...changes }: UserWrite) {
    const previous = state.users.get(key);
    const empty = { email: null, first_name: null, attributes: {} };
    state.users.set(key, { ...empty, ...previous, ...changes, key });
  }

  function assign(row: Assignment) {
    find(state.users, row.user);
    if (row.resource_instance) {
      const [resource = '', key = ''] = row.resource_instance.split(':');
      if (!Object.hasOwn(find(state.resources, resource).roles, row.role)) throw missing();
      const instance = { resource, key, tenant: row.tenant };
      if (!state.instances.has(row.resource_instance)) {
        state.instances.set(row.resource_instance, instance);
      }
    } else {
      find(state.roles, row.role);
    }
    if (!state.assignments.some((other) => isSame(other, row))) state.assignments.push(row);
  }

  function unassign(row: Assignment) {
    state.assignments = state.assignments.filter((other) => !isSame(other, row));
  }

  const api = {
    apiKeys: {
      getScope: vi.fn(async (): Promise<Row> => ({
        organization_id: 'org',
        project_id: 'project',
        environment_id: 'environment',
      })),
    },
    resources: {
      get: vi.fn(async (key: string) => structuredClone(find(state.resources, key))),
      create: vi.fn(async ({ key, name, actions }: Pick<Resource, 'key' | 'name' | 'actions'>) => {
        for (const action of Object.keys(actions)) checkKey(action);
        add(state.resources, key, {
          key,
          name,
          actions: { ...actions },
          attributes: {},
          roles: {},
        });
        return {};
      }),
      update: vi.fn(async (key: string, { name }: { name: string }) => {
        find(state.resources, key).name = name;
        return {};
      }),
      delete: vi.fn(async (key: string) => {
        state.resources.delete(key);
      }),
    },
    resourceActions: {
      create: vi.fn(async (resource: string, { key, name }: { key: string; name: string }) => {
        addPart(find(state.resources, resource).actions, key, { name });
        return {};
      }),
    },
    resourceAttributes: {
      create: vi.fn(async (resource: string, { key, type }: { key: string; type: string }) => {
        addPart(find(state.resources, resource).attributes, key, { type });
        return {};
      }),
    },
    resourceRoles: {
      create: vi.fn(async (resource: string, { key, name }: { key: string; name: string }) => {
        addPart(find(state.resources, resource).roles, key, { name });
        return {};
      }),
      update: vi.fn(async (resource: string, key: string, { name }: { name: string }) => {
        const { roles } = find(state.resources, resource);
        if (!Object.hasOwn(roles, key)) throw missing();
        roles[key] = { name };
        return {};
      }),
    },
    resourceInstances: {
      list: vi.fn(async ({ resource, ...paging }: Paging & { resource: string }) =>
        pageOf(
          [...state.instances.values()].filter((instance) => instance.resource === resource),
          paging,
        ),
      ),
      create: vi.fn(async (instance: Instance) => {
        find(state.resources, instance.resource);
        checkKey(instance.key);
        const id = `${instance.resource}:${instance.key}`;
        if (state.instances.has(id)) throw duplicate();
        state.instances.set(id, instance);
        return {};
      }),
      delete: vi.fn(async (id: string) => {
        if (!state.instances.delete(id)) throw missing();
        state.assignments = state.assignments.filter((row) => row.resource_instance !== id);
      }),
      bulkReplace: vi.fn(async (instances: Instance[]) => {
        checkBatch(instances);
        for (const { resource, key } of instances) {
          find(state.resources, resource);
          checkKey(key);
        }
        for (const instance of instances) {
          state.instances.set(`${instance.resource}:${instance.key}`, instance);
        }
        return {};
      }),
    },
    userAttributes: {
      list: vi.fn(async (paging: Paging) => {
        const builtIn = BUILT_IN_USER_ATTRIBUTES.map((key) => ({ key, type: 'string' }));
        return pageOf([...builtIn, ...state.userAttributes.values()], paging);
      }),
      create: vi.fn(async ({ key, type }: { key: string; type: string }) => {
        if (BUILT_IN_USER_ATTRIBUTES.includes(key)) throw duplicate();
        add(state.userAttributes, key, { key, type });
        return {};
      }),
    },
    roles: {
      get: vi.fn(async (key: string) => structuredClone(find(state.roles, key))),
      create: vi.fn(async ({ key, name }: { key: string; name: string }) => {
        add(state.roles, key, { key, name });
        return { key, name };
      }),
      update: vi.fn(async (key: string, { name }: { name: string }) => {
        find(state.roles, key).name = name;
        return {};
      }),
      delete: vi.fn(async (key: string) => {
        state.roles.delete(key);
      }),
    },
    users: {
      get: vi.fn(async (key: string) => readUser(find(state.users, key))),
      list: vi.fn(async (paging: Paging) => ({
        data: pageOf([...state.users.values()], paging).map((user) => readUser(user)),
        total_count: state.users.size,
      })),
      sync: vi.fn(async (user: UserWrite) => {
        checkEmails([user]);
        writeUser(user);
        return {};
      }),
      delete: vi.fn(async (key: string) => {
        if (!state.users.delete(key)) throw missing();
        state.assignments = state.assignments.filter((row) => row.user !== key);
      }),
      bulkUserCreate: vi.fn(async (users: UserWrite[]) => {
        checkBatch(users);
        checkEmails(users);
        if (users.some(({ key }) => state.users.has(key))) throw duplicate();
        for (const user of users) writeUser(user);
        return {};
      }),
      bulkUserReplace: vi.fn(async (users: UserWrite[]) => {
        checkBatch(users);
        checkEmails(users);
        for (const user of users) writeUser(user);
        return {};
      }),
    },
    roleAssignments: {
      list: vi.fn(
        async ({ role, tenant, ...paging }: Paging & { role: string[]; tenant: string }) =>
          pageOf(
            state.assignments.filter((row) => role.includes(row.role) && row.tenant === tenant),
            paging,
          ),
      ),
      assign: vi.fn(async (row: Assignment) => {
        assign(row);
        return {};
      }),
      unassign: vi.fn(async (row: Assignment) => {
        if (!state.assignments.some((other) => isSame(other, row))) throw missing();
        unassign(row);
      }),
      bulkAssign: vi.fn(async (rows: Assignment[]) => {
        checkBatch(rows);
        for (const row of rows) {
          find(state.users, row.user);
          find(state.roles, row.role);
        }
        for (const row of rows) assign(row);
        return {};
      }),
      bulkUnassign: vi.fn(async (rows: Assignment[]) => {
        checkBatch(rows);
        for (const row of rows) unassign(row);
        return {};
      }),
    },
  };

  return {
    state,
    api,
    check: vi.fn(async (..._args: unknown[]) => false),
    bulkCheck: vi.fn(async (checks: unknown[]) => checks.map(() => false)),
    /** The roles of a user in the default tenant, without instance roles. */
    rolesOf: (key: string) =>
      state.assignments
        .filter((row) => row.user === key && row.tenant === 'default' && !row.resource_instance)
        .map(({ role }) => role)
        .toSorted(),
    /** How many calls could change something in Permit. */
    countWrites() {
      const readers = new Set(['get', 'list', 'getScope']);
      return Object.values(api)
        .flatMap((group) => Object.entries(group))
        .filter(([name]) => !readers.has(name))
        .reduce((total, [, call]) => total + call.mock.calls.length, 0);
    },
  };
}

export type FakeEnvironment = ReturnType<typeof createEnvironment>;
