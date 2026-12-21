import type { ControllerContext, Strapi } from '#server/strapi';

const controller = ({ strapi }: { strapi: Strapi }) => ({
  index(ctx: ControllerContext) {
    ctx.body = strapi.plugin('permit-strapi').service('service').getWelcomeMessage();
  },
});

export default controller;
