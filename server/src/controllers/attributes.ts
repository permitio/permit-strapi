import type { ControllerContext, Strapi } from '#server/strapi';
import { syncSchema } from '#server/sync-schema';
import { isMappable } from '#server/utils/attributes';
import {
  findApiType,
  isRecord,
  isUniqueList,
  OUTDATED_PAGE,
  readBody,
} from '#server/utils/content-types';

const USER_UID = 'plugin::users-permissions.user';

const attributesController = ({ strapi }: { strapi: Strapi }) => {
  const config = () => strapi.plugin('permit-strapi').service('config');

  const mappableFields = (uid: string) =>
    Object.entries(strapi.contentTypes[uid]?.attributes ?? {})
      .filter(([name]) => isMappable(strapi, uid, name))
      .map(([name, { type }]) => ({ name, type }));

  function isResourceMapping(value: unknown): value is Record<string, string[]> {
    return (
      isRecord(value) &&
      Object.entries(value).every(
        ([uid, fields]) =>
          findApiType(strapi, uid) &&
          isUniqueList(fields, (field) => isMappable(strapi, uid, field)),
      )
    );
  }

  return {
    async getContentTypeFields(ctx: ControllerContext) {
      const { uid } = ctx.params;
      if (!findApiType(strapi, uid)) return ctx.notFound('Content type not found');
      ctx.body = { fields: mappableFields(uid) };
    },

    async getUserFields(ctx: ControllerContext) {
      if (!strapi.contentTypes[USER_UID]) return ctx.notFound('User content type not found');
      ctx.body = { fields: mappableFields(USER_UID) };
    },

    async getUserAttributeMappings(ctx: ControllerContext) {
      const { userFields } = await config().getSettings();
      ctx.body = { mappings: userFields };
    },

    async saveUserAttributeMappings(ctx: ControllerContext) {
      const { mappings } = readBody(ctx);
      if (!isUniqueList(mappings, (field) => isMappable(strapi, USER_UID, field))) {
        return ctx.badRequest(OUTDATED_PAGE);
      }
      await config().saveUserFields(mappings);
      await syncSchema(strapi);
      ctx.body = { success: true };
    },

    /** Leaves out types that are gone, so the admin page can send the rest back. */
    async getResourceAttributeMappings(ctx: ControllerContext) {
      const { resourceFields } = await config().getSettings();
      const mappings = Object.entries(resourceFields).filter(([uid]) => findApiType(strapi, uid));
      ctx.body = { mappings: Object.fromEntries(mappings) };
    },

    async saveResourceAttributeMappings(ctx: ControllerContext) {
      const { mappings } = readBody(ctx);
      if (!isResourceMapping(mappings)) {
        return ctx.badRequest(OUTDATED_PAGE);
      }
      await config().saveResourceFields(mappings);
      await syncSchema(strapi);
      ctx.body = { success: true };
    },
  };
};

export default attributesController;
