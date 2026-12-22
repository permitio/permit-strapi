import type { Subject } from '#server/gate/checks';
import { forbidden } from '#server/gate/errors';
import { typesChangedThroughRelations } from '#server/gate/relations';
import { isRecord } from '#server/utils/content-types';

/**
 * Decides on the documents of other types that submitted relations change. The user needs `update`
 * on the whole type, because the documents that lose the relation are not in the request.
 *
 * @param uid - The type that the data is for.
 */
export async function requireRelatedTypes(
  { strapi, settings, checkType }: Pick<Subject, 'strapi' | 'settings' | 'checkType'>,
  uid: string,
  data: unknown,
): Promise<void> {
  if (!isRecord(data)) return;
  const targets = typesChangedThroughRelations(strapi, uid, data, settings.resourceFields);
  for (const target of targets) {
    if (settings.excluded.includes(target)) continue;
    if (!(await checkType(target, 'update'))) throw forbidden();
  }
}
