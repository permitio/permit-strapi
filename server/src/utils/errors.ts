const CODE = /^[A-Z][A-Z0-9_]*$/u;

/**
 * Describes a failure for the log, such as `PermitApiError 409 DUPLICATE_ENTITY`.
 *
 * Leaves out the message, which can hold request data or names from the Permit environment.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return `Unknown error (${typeof error})`;
  const { status, statusCode, errorCode, code } = error as unknown as Record<string, unknown>;
  const details = [status ?? statusCode, errorCode ?? code].filter(
    (detail) => typeof detail === 'number' || (typeof detail === 'string' && CODE.test(detail)),
  );
  return [error.constructor.name, ...details].join(' ');
}
