import type { IUser } from 'permitio';
import type { Strapi, User } from '#server/strapi';
import { extractAttributes } from '#server/utils/attributes';

const USER_UID = 'plugin::users-permissions.user';

/**
 * Clears the ID of every mapped relation that is empty. A relation can be emptied from the other
 * side, which does not sync the user, and Permit uses its stored ID when a check has none.
 */
function clearedRelations(strapi: Strapi, user: User, fields: readonly string[]) {
  const isRelation = (name: string) =>
    strapi.contentTypes[USER_UID]?.attributes[name]?.type === 'relation';
  const cleared = fields.filter((name) => user[name] === null && isRelation(name));
  return Object.fromEntries(cleared.map((name) => [`${name}Id`, null]));
}

/**
 * Builds the Permit user of a Users & Permissions user, with the mapped fields as they are now.
 *
 * @throws When the user no longer exists or a mapped field cannot be read.
 */
export async function resolveUser(
  strapi: Strapi,
  id: number | string,
  fields: readonly string[],
): Promise<IUser> {
  const key = `strapi-${id}`;
  if (fields.length === 0) return { key };
  const user = await strapi.db.query(USER_UID).findOne({ where: { id }, populate: fields });
  if (!user) throw new Error('Missing user for authorization');
  const attributes = {
    ...extractAttributes(strapi, USER_UID, user, fields),
    ...clearedRelations(strapi, user, fields),
    strapiId: id,
  };
  return { key, attributes };
}
