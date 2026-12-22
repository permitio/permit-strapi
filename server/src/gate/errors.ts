type StrapiErrorName = 'ForbiddenError' | 'NotFoundError' | 'ValidationError';

const REFUSED = Symbol('permit-strapi.refused');

const brand = (name: string) => Symbol.for(`strapi.errors.class:${name}`);

/**
 * Builds an error that Strapi answers like one of its own: with a JSON body, with CORS and security
 * headers, and without an entry in the error log.
 *
 * Strapi recognises its errors by these symbols, so the plugin does not have to depend on
 * `@strapi/utils`. See `errors.js` there.
 */
function refuse(name: StrapiErrorName, message: string): Error {
  return Object.assign(new Error(message), {
    name,
    details: {},
    [REFUSED]: true,
    [brand('ApplicationError')]: true,
    [brand(name)]: true,
  });
}

/** Whether the gate has decided to refuse the request. Any other error means: no decision. */
export function isRefusal(error: unknown): error is Error {
  return error instanceof Error && REFUSED in error;
}

/** Permit denied the request, or what it would store cannot be described to Permit. */
export const forbidden = () => refuse('ForbiddenError', 'Forbidden');

export const notFound = () => refuse('NotFoundError', 'Not Found');

export const invalidData = () =>
  refuse('ValidationError', 'The "data" payload in the request body must be an object');

/** There is no decision, so the request is refused. The cause is in the log, never in here. */
export class UnavailableError extends Error {
  constructor() {
    super('Authorization unavailable');
    this.name = 'UnavailableError';
  }
}
