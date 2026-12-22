import { PermitApiError } from 'permitio';

/** The error of a REST call that Permit answered with a status and an error code. */
export function permitApiError(status: number, errorCode: string) {
  const response = { status, data: { error_code: errorCode } };
  const cause = { message: 'secret response text', isAxiosError: true, response };
  return new PermitApiError(
    'secret response text',
    cause as unknown as ConstructorParameters<typeof PermitApiError>[1],
  );
}

/** The error of a REST call without an answer, such as `ECONNABORTED` for a timeout. */
export function connectionError(code: string) {
  const cause = { isAxiosError: true, code };
  return new PermitApiError(
    'failed',
    cause as unknown as ConstructorParameters<typeof PermitApiError>[1],
  );
}
