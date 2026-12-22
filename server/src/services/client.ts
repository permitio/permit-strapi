import { type IPermitClient, Permit } from 'permitio';
import type { Strapi } from '#server/strapi';
import type { Connection } from '#server/utils/connection';

const PDP_TIMEOUT_MS = 5000;
/** For the whole answer. The timeout of the SDK starts again with every part that arrives. */
const PDP_ANSWER_TIMEOUT_MS = 6000;
const API_TIMEOUT_MS = 10_000;
/** Far more than the decisions on one batch of rows need. */
const MAX_PDP_ANSWER_BYTES = 20_000_000;

/**
 * Builds a client that throws when no decision or answer arrives in time.
 *
 * An admin chooses the PDP URL, so only the server at that URL may answer: a redirect could lead
 * to an address that only Strapi can reach.
 */
function createClient({ apiKey, pdpUrl }: Connection): IPermitClient {
  const options = {
    token: apiKey,
    pdp: pdpUrl,
    throwOnError: true,
    timeout: PDP_TIMEOUT_MS,
    apiTimeout: API_TIMEOUT_MS,
    // The SDK logs every 404 and 409 as an error, also the expected ones. The plugin logs failures.
    log: { level: process.env['PERMIT_LOG_LEVEL'] ?? 'silent' },
  };
  // Axios comes with the SDK and is not a dependency of the plugin.
  const { axiosInstance } = new Permit(options).config;
  const pdpAxiosInstance = axiosInstance.create({
    maxRedirects: 0,
    maxContentLength: MAX_PDP_ANSWER_BYTES,
  });
  pdpAxiosInstance.interceptors.request.use((request) => {
    request.signal = AbortSignal.timeout(PDP_ANSWER_TIMEOUT_MS);
    return request;
  });
  return new Permit({ ...options, pdpAxiosInstance });
}

const clientService = ({ strapi }: { strapi: Strapi }) => {
  let current: { connection: Connection; client: IPermitClient } | undefined;

  return {
    createClient,

    /**
     * Returns the client of the current connection, or null when the plugin is not connected.
     *
     * @throws When the settings cannot be read. That is not the same as not being connected.
     */
    async getClient(): Promise<IPermitClient | null> {
      const { connection } = await strapi.plugin('permit-strapi').service('config').getSettings();
      if (!connection) {
        current = undefined;
        return null;
      }
      const { apiKey, pdpUrl } = connection;
      if (current?.connection.apiKey !== apiKey || current.connection.pdpUrl !== pdpUrl) {
        current = { connection, client: createClient(connection) };
      }
      return current.client;
    },
  };
};

export default clientService;
