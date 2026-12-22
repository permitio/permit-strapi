import type { ControllerContext, Strapi } from '#server/strapi';
import { syncSchema } from '#server/sync-schema';
import { findApiType, isUniqueList, OUTDATED_PAGE, readBody } from '#server/utils/content-types';
import { resourceKey } from '#server/utils/resource-key';

const contentTypesController = ({ strapi }: { strapi: Strapi }) => {
  const config = () => strapi.plugin('permit-strapi').service('config');

  return {
    async getContentTypes(ctx: ControllerContext) {
      const contentTypes = Object.values(strapi.contentTypes)
        .filter(({ uid }) => findApiType(strapi, uid))
        .map(({ uid, kind, info }) => ({
          uid,
          displayName: info.displayName || uid,
          apiID: info.singularName || uid,
          kind,
          key: resourceKey(uid),
        }));
      ctx.body = { contentTypes };
    },

    /** Leaves out types that are gone, so the admin page can send the list back. */
    async getExcludedResources(ctx: ControllerContext) {
      const { excluded } = await config().getSettings();
      ctx.body = { excludedResources: excluded.filter((uid) => findApiType(strapi, uid)) };
    },

    /** Excluding a type changes nothing in Permit. Protecting it again adds what is missing. */
    async saveExcludedResources(ctx: ControllerContext) {
      const { excludedResources } = readBody(ctx);
      if (!isUniqueList(excludedResources, (uid) => Boolean(findApiType(strapi, uid)))) {
        return ctx.badRequest(OUTDATED_PAGE);
      }
      await config().saveExcluded(excludedResources);
      await syncSchema(strapi);
      ctx.body = { success: true };
    },
  };
};

export default contentTypesController;
