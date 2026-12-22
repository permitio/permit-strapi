/** A small Permit in memory: what the plugin and the scenarios use of its REST API and its PDP. */
import { CONDITIONS, GRANTS, OWNER } from './policy.mjs';

const refuse = (status) => Object.assign(new Error('Refused'), { status });

function found(value) {
  if (value === undefined) throw refuse(404);
  return value;
}

const keyOf = ({ resource, key }) => (resource ? `${resource}:${key}` : key);

/** Every kind of item starts with all the parts that some kind has. */
const newItem = (body) => ({ actions: {}, attributes: {}, roles: {}, permissions: [], ...body });

/** Returns the function that answers one request with `{ status, body }`. */
export function createFakePermit(apiKey) {
  const tree = { resources: {}, roles: {}, users: {}, user_attributes: {}, resource_instances: {} };
  let assignments = [];

  function unassign({ user, role, resource_instance: instance }) {
    assignments = assignments.filter(
      (item) => item.user !== user || item.role !== role || item.resource_instance !== instance,
    );
  }

  function assign(assignment) {
    const { user, role, resource_instance: instance } = assignment;
    found(tree.users[user]);
    found((instance ? tree.resources[instance.split(':')[0]] : tree).roles[role]);
    if (instance) tree.resource_instances[instance] ??= newItem({ key: instance.split(':')[1] });
    unassign(assignment);
    assignments.push(assignment);
  }

  /** Permit refuses other characters in an instance key, and one key for a role and a resource. */
  function add(list, body) {
    if (list === tree.resource_instances && !/^[\w-]+$/u.test(body.key)) throw refuse(422);
    if (list === tree.roles && tree.resources[body.key]) throw refuse(409);
    if (list === tree.resources && tree.roles[body.key]) throw refuse(409);
    return (list[keyOf(body)] = newItem(body));
  }

  /** In the API, the roles of a user are the ones without those on a resource instance. */
  const withRoles = (user) => ({
    ...user,
    roles: assignments.filter((item) => item.user === user.key && !item.resource_instance),
  });

  const routes = {
    // Decisions follow `policy.mjs` itself.
    'POST /condition_sets': () => null,
    'POST /set_rules': () => null,
    'GET /users': () => ({ data: Object.values(tree.users).map((user) => withRoles(user)) }),
    'GET /role_assignments': (_body, query) =>
      assignments.filter((item) =>
        ['user', 'role', 'resource_instance'].every(
          (name) => !query.has(name) || query.getAll(name).includes(item[name]),
        ),
      ),
    'POST /role_assignments': assign,
    'DELETE /role_assignments': unassign,
    'POST /role_assignments/bulk': (body) => body.forEach((item) => assign(item)),
    'DELETE /role_assignments/bulk': (body) => body.forEach((item) => unassign(item)),
  };

  /** Answers for lists and items, such as `/resources/article/actions` and `/roles/staff`. */
  function useTree(method, path, body) {
    const parts = decodeURIComponent(path).slice(1).split('/');
    if (!(parts[0] in tree)) throw new Error(`The fake Permit does not have ${path}`);
    const isItem = parts.length % 2 === 0;
    const key = isItem ? parts.pop() : body && keyOf(body);
    const list = parts.reduce((value, part) => found(value[part]), tree);
    if (method === 'GET') {
      if (!isItem) return Object.values(list);
      return list === tree.users ? withRoles(found(list[key])) : found(list[key]);
    }
    if (method === 'POST' && Array.isArray(list)) return list.push(...(body.permissions ?? [body]));
    if (method === 'POST' && list[key]) throw refuse(409);
    if (method === 'POST' || method === 'PUT') return add(list, body);
    if (method === 'PATCH') return Object.assign(found(list[key]), body);
    found(list[key]);
    delete list[key];
    assignments = assignments.filter((item) => ![item.user, item.resource_instance].includes(key));
    return null;
  }

  function decide({ user, action, resource: { type, key, attributes = {} } }) {
    if (!tree.resources[type]?.actions[action]) return false;
    const own = { ...tree.users[user.key]?.attributes, ...user.attributes };
    return assignments.some(({ user: holder, role, resource_instance: instance }) => {
      if (holder !== user.key) return false;
      if (instance) return instance === `${type}:${key}` && OWNER.includes(action);
      if (GRANTS[role]?.includes(`${type}:${action}`)) return true;
      const conditions = CONDITIONS.filter((item) => item[0] === role && item[1] === type);
      return conditions.some((item) => item[2] in own && attributes[item[2]] === own[item[2]]);
    });
  }

  function route(method, { pathname, searchParams }, body) {
    if (pathname === '/v2/api-key/scope') {
      return { organization_id: 'fake', project_id: 'fake', environment_id: 'fake' };
    }
    if (pathname === '/allowed') return { allow: decide(body) };
    if (pathname === '/allowed/bulk') {
      return { allow: body.map((check) => ({ allow: decide(check) })) };
    }
    const path = pathname
      .replace(/^\/v2\/(?:facts|schema)\/fake\/fake/u, '')
      .replace(/^\/users\/attributes/u, '/user_attributes');
    if (path.startsWith('/bulk/')) {
      const list = tree[path.slice('/bulk/'.length)];
      for (const item of body.operations) add(list, item);
      return null;
    }
    const answer = routes[`${method} ${path}`];
    return answer ? answer(body, searchParams) : useTree(method, path, body);
  }

  return async ({ method, url, authorization, body }) => {
    if (authorization !== `Bearer ${apiKey}`) return { status: 401, body: {} };
    try {
      const answer = route(method, new URL(url, 'http://fake'), body);
      // A copy: what was sent must not change with the stored values.
      return { status: 200, body: structuredClone(answer ?? {}) };
    } catch (error) {
      if (!error.status) throw error;
      return { status: error.status, body: {} };
    }
  };
}
