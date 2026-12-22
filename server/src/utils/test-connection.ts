import type { Strapi } from '#server/strapi';
import type { Connection } from '#server/utils/connection';
import { describeError } from '#server/utils/errors';

function isKeyRefused(error: unknown): boolean {
  return error instanceof Error && 'status' in error && [401, 403].includes(Number(error.status));
}

/**
 * Checks that the API key belongs to an environment and that the PDP decides with it.
 *
 * @returns What is wrong, for the admin, or null. It never repeats what the server at the PDP URL
 *   answered, because the admin chooses that URL.
 */
export async function testConnection(
  strapi: Strapi,
  connection: Connection,
): Promise<string | null> {
  const permit = strapi.plugin('permit-strapi').service('client').createClient(connection);
  const logCause = (error: unknown) =>
    strapi.log.warn(`[permit-strapi] The connection test failed: ${describeError(error)}`);

  try {
    const { environment_id: environment } = await permit.api.apiKeys.getScope();
    if (!environment) {
      return 'This API key is for a project or an organization. Use the key of an environment.';
    }
  } catch (error) {
    logCause(error);
    return isKeyRefused(error)
      ? 'Permit does not accept this API key.'
      : 'The API key could not be checked, because Permit did not answer. Try again.';
  }

  try {
    // Nobody has this access. Any decision shows that the PDP works with this key.
    await permit.check('permit-strapi-connection-test', 'connect', 'permit-strapi');
    return null;
  } catch (error) {
    logCause(error);
    return (
      'The API key works, but the PDP did not give a decision. Check that the PDP URL is right, ' +
      'that Strapi can reach it, and that the PDP uses the environment of the API key.'
    );
  }
}
