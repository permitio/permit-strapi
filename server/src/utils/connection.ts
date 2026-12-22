export interface Connection {
  apiKey: string;
  pdpUrl: string;
}

/** A connection that is configured or stored, but that the Permit SDK cannot use. */
export class UnusableConnectionError extends Error {
  override name = 'UnusableConnectionError';
}

/** The key goes into an HTTP header, where only these characters are safe. */
export const isApiKey = (value: unknown): value is string =>
  typeof value === 'string' && /^[\u0021-\u007E]+$/u.test(value);

/**
 * Whether Permit checks can be sent to this URL. The SDK adds a path to it, so it has no query or
 * fragment. A user name or password would replace the API key.
 */
export function isPdpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\/[^\s\p{Cc}\\?#]+$/iu.test(value)) return false;
  if (!URL.canParse(value)) return false;
  const { username, password } = new URL(value);
  return !username && !password;
}

export const trimmed = (value: unknown) => (typeof value === 'string' ? value.trim() : value);

/**
 * Reads a connection from the plugin configuration or the store.
 *
 * @returns The connection, or null when neither option is set.
 * @throws {UnusableConnectionError} When only one option is set or a value cannot be used. The
 *   message never contains the values.
 */
export function parseConnection(options: Record<string, unknown>): Connection | null {
  if (options['apiKey'] === undefined && options['pdpUrl'] === undefined) return null;
  const apiKey = trimmed(options['apiKey']);
  const pdpUrl = trimmed(options['pdpUrl']);
  if (!isApiKey(apiKey)) {
    throw new UnusableConnectionError(
      'apiKey must be a Permit API key. Set both apiKey and pdpUrl, or neither.',
    );
  }
  if (!isPdpUrl(pdpUrl)) {
    throw new UnusableConnectionError(
      'pdpUrl must be an http(s) URL without a user name, password, query or fragment. ' +
        'Set both apiKey and pdpUrl, or neither.',
    );
  }
  return { apiKey, pdpUrl };
}
