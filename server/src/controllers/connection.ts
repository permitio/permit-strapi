import type { ControllerContext, Strapi } from '#server/strapi';
import { syncSchema } from '#server/sync-schema';
import {
  isApiKey,
  isPdpUrl,
  parseConnection,
  trimmed,
  UnusableConnectionError,
} from '#server/utils/connection';
import { readBody } from '#server/utils/content-types';
import { testConnection } from '#server/utils/test-connection';

const SET_IN_CONFIG = 'The Permit connection is set in config/plugins. Change it there.';

const connectionController = ({ strapi }: { strapi: Strapi }) => {
  const config = () => strapi.plugin('permit-strapi').service('config');

  /** Does not look at the store: an unusable stored connection must stay replaceable. */
  function isSetInConfig(): boolean {
    const plugin = strapi.plugin('permit-strapi');
    const options = { apiKey: plugin.config('apiKey'), pdpUrl: plugin.config('pdpUrl') };
    return parseConnection(options) !== null;
  }

  /** Counts an unusable stored connection as none, so that the page offers to replace it. */
  async function readConnection() {
    try {
      return (await config().getSettings()).connection;
    } catch (error) {
      if (!(error instanceof UnusableConnectionError)) throw error;
      strapi.log.error(
        '[permit-strapi] The stored connection cannot be used, so requests that need a decision ' +
          `are refused. Connect again on the settings page. ${error.message}`,
      );
      return null;
    }
  }

  return {
    async getConfig(ctx: ControllerContext) {
      const connection = await readConnection();
      if (!connection) {
        ctx.body = { configured: false };
        return;
      }
      const { apiKey, pdpUrl, source } = connection;
      ctx.body = {
        configured: true,
        source,
        pdpUrl,
        apiKey: `${'*'.repeat(8)}${apiKey.slice(-4)}`,
      };
    },

    /** Tests the API key and the PDP, and only saves them when both work. */
    async saveConfig(ctx: ControllerContext) {
      if (isSetInConfig()) return ctx.badRequest(SET_IN_CONFIG);
      const body = readBody(ctx);
      const apiKey = trimmed(body.apiKey);
      const pdpUrl = trimmed(body.pdpUrl);
      // Never falls back to the stored key: a new PDP URL alone would send that key to its server.
      if (!isApiKey(apiKey)) {
        return ctx.badRequest('Enter the API key exactly as Permit shows it.');
      }
      if (!isPdpUrl(pdpUrl)) {
        return ctx.badRequest(
          'The PDP URL must start with http:// or https:// and have no spaces, user name, ' +
            'password, query or fragment.',
        );
      }
      const connection = { apiKey, pdpUrl };
      const problem = await testConnection(strapi, connection);
      if (problem) return ctx.badRequest(problem);

      await config().saveConnection(connection);
      await syncSchema(strapi);
      ctx.body = { success: true };
    },

    async deleteConfig(ctx: ControllerContext) {
      if (isSetInConfig()) return ctx.badRequest(SET_IN_CONFIG);
      await config().deleteConnection();
      ctx.body = { success: true };
    },
  };
};

export default connectionController;
