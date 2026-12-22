import { SETTINGS_PERMISSION } from '#server/permissions';
import type { Strapi } from '#server/strapi';
import { syncSchema } from '#server/sync-schema';
import { describeError } from '#server/utils/errors';

async function syncAtStartup(strapi: Strapi) {
  const plugin = strapi.plugin('permit-strapi');
  if (!(await syncSchema(strapi))) return;
  try {
    await plugin.service('resources').reportRenamedKeys();
  } catch (error) {
    strapi.log.error(`[permit-strapi] Could not check resource keys: ${describeError(error)}`);
  }
  await plugin.service('pendingUsers').retry();
}

const bootstrap = async ({ strapi }: { strapi: Strapi }) => {
  await strapi.service('admin::permission').actionProvider.registerMany([SETTINGS_PERMISSION]);
  strapi.plugin('permit-strapi').service('pendingUsers').startTimer();
  // Not awaited: Strapi has to start when Permit is slow or down.
  void syncAtStartup(strapi);
};

export default bootstrap;
