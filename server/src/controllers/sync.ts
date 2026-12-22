import type { ControllerContext, Strapi } from '#server/strapi';
import { findCollectionType } from '#server/utils/content-types';

const NOT_CONNECTED = 'Connect the plugin to Permit first.';
const NOT_PROTECTED = 'Permit does not protect this content type. Protect it first.';

/**
 * Both syncs go on when the browser or a proxy gives up on the request. Sending the request again
 * joins the running sync, or checks everything once more and writes only what is missing.
 */
const syncController = ({ strapi }: { strapi: Strapi }) => {
  const plugin = () => strapi.plugin('permit-strapi');
  const settings = () => plugin().service('config').getSettings();

  return {
    async syncAllUsers(ctx: ControllerContext) {
      const { connection } = await settings();
      if (!connection) return ctx.badRequest(NOT_CONNECTED);
      ctx.body = await plugin().service('users').syncAllUsers();
    },

    async syncInstances(ctx: ControllerContext) {
      const { uid } = ctx.params;
      if (!findCollectionType(strapi, uid)) return ctx.notFound('Collection type not found');
      const { connection, excluded } = await settings();
      if (!connection) return ctx.badRequest(NOT_CONNECTED);
      if (excluded.includes(uid)) return ctx.badRequest(NOT_PROTECTED);
      ctx.body = await plugin().service('instances').syncAllInstances(uid);
    },
  };
};

export default syncController;
