/** The policy of the scenarios, which the fake Permit follows and a real one gets. */

const CRUD = ['find', 'findOne', 'create', 'update', 'delete'];
const TYPES = ['article', 'company', 'page', 'work_project', 'work_task'];
const ON_TYPES = TYPES.flatMap((type) => CRUD.map((action) => `${type}:${action}`));

/** What a role may do with every row. For projects, `member` only has instance roles. */
export const GRANTS = {
  staff: [...ON_TYPES, 'article:featured', 'homepage:find', 'homepage:update'],
  reader: ['company:find', 'homepage:find'],
  partner: ['company:find'],
  member: ['company:update', 'article:find'],
};

/** What the instance role `owner` may do with a project. */
export const OWNER = ['find', 'findOne', 'update'];

/** A role may do all of `CRUD` with the rows whose attribute equals the user's. */
export const CONDITIONS = [
  ['reader', 'article', 'region'],
  ['reader', 'page', 'region'],
  ['partner', 'article', 'companyId'],
];

/** Fails unless the plugin has created the resources, attributes and roles in Permit. */
export async function applyPolicy(must) {
  function addSet(key, rest, condition) {
    const conditions = { allOf: [{ allOf: [condition] }] };
    return must('POST', '/condition_sets', { key, name: key, ...rest, conditions });
  }

  for (const [role, permissions] of Object.entries(GRANTS)) {
    await must('POST', `/roles/${role}/permissions`, { permissions });
  }
  await must('POST', '/resources/work_project/roles/owner/permissions', { permissions: OWNER });
  for (const [role, type, name] of CONDITIONS) {
    await must('GET', `/resources/${type}/attributes/${name}`);
    const [users, rows] = [`${role}_${type}`, `${type}_with_${name}`];
    await addSet(users, { type: 'userset' }, { 'user.roles': { array_contains: role } });
    const isEqual = { [`resource.${name}`]: { equals: { ref: `user.${name}` } } };
    await addSet(rows, { type: 'resourceset', resource_id: type }, isEqual);
    for (const action of CRUD) {
      const permission = `${type}:${action}`;
      await must('POST', '/set_rules', { user_set: users, resource_set: rows, permission });
    }
  }
}
