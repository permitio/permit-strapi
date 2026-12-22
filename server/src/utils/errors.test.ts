import { PermitConnectionError, PermitPDPStatusError } from 'permitio';
import { describe, expect, it } from 'vitest';
import { permitApiError } from '#server/test/permit';
import { describeError } from '#server/utils/errors';

describe('describeError', () => {
  it('names the status and code of an API error, never its message', () => {
    const error = permitApiError(409, 'DUPLICATE_ENTITY');
    expect(error.message).toContain('secret');
    expect(describeError(error)).toBe('PermitApiError 409 DUPLICATE_ENTITY');
  });

  it('names the PDP status and the transport code', () => {
    expect(describeError(new PermitPDPStatusError('secret', 429))).toBe('PermitPDPStatusError 429');
    const refused = Object.assign(new PermitConnectionError('secret'), { code: 'ECONNREFUSED' });
    expect(describeError(refused)).toBe('PermitConnectionError ECONNREFUSED');
  });

  it.each([
    [new TypeError('secret'), 'TypeError'],
    [Object.assign(new Error('secret'), { code: 'user jane@example.test' }), 'Error'],
    ['secret', 'Unknown error (string)'],
    [undefined, 'Unknown error (undefined)'],
  ])('describes other failures without their content', (error, description) => {
    expect(describeError(error)).toBe(description);
  });
});
