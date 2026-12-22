import type { Strapi } from '#server/strapi';

const destroy = ({ strapi }: { strapi: Strapi }) => {
  strapi.plugin('permit-strapi').service('pendingUsers').stopTimer();
};

export default destroy;
