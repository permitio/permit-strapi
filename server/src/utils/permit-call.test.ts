import { PermitContextError } from 'permitio';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { connectionError, permitApiError } from '#server/test/permit';
import {
  callPermit,
  isPermitKey,
  isRefused,
  readList,
  retryUnanswered,
  sendInBatches,
} from '#server/utils/permit-call';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
});

describe('callPermit', () => {
  it.each([429, 502, 503, 504])('calls again after a %i', async (status) => {
    const call = vi.fn(async () => 'answer').mockRejectedValueOnce(permitApiError(status, 'BUSY'));
    const result = callPermit(call);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('answer');
    expect(call).toHaveBeenCalledTimes(2);
  });

  it('calls again after a dropped connection, but not after a timeout', async () => {
    const dropped = vi
      .fn(async () => 'answer')
      .mockRejectedValueOnce(connectionError('ECONNRESET'));
    const result = callPermit(dropped);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('answer');
    const slow = vi.fn(async () => 'answer').mockRejectedValueOnce(connectionError('ECONNABORTED'));
    await expect(callPermit(slow)).rejects.toMatchObject({ code: 'ECONNABORTED' });
    expect(slow).toHaveBeenCalledOnce();
  });

  it('gives up when Permit stays busy', async () => {
    const call = vi.fn(async () => {
      throw permitApiError(503, 'BUSY');
    });
    const result = expect(callPermit(call)).rejects.toMatchObject({ status: 503 });
    await vi.runAllTimersAsync();
    await result;
    expect(call).toHaveBeenCalledTimes(4);
  });

  it.each([400, 401, 404, 409, 422, 500])('does not call again after a %i', async (status) => {
    const call = vi.fn(async () => {
      throw permitApiError(status, 'REFUSED');
    });
    await expect(callPermit(call)).rejects.toMatchObject({ status });
    expect(call).toHaveBeenCalledOnce();
  });

  it('returns null for a settled status only', async () => {
    const call = vi.fn().mockRejectedValue(permitApiError(409, 'DUPLICATE_ENTITY'));
    await expect(callPermit(call, 404, 409)).resolves.toBeNull();
    await expect(callPermit(call, 404)).rejects.toMatchObject({ status: 409 });
  });
});

describe('retryUnanswered', () => {
  it.each(['ECONNABORTED', 'ECONNREFUSED'])('runs the step again after %s', async (code) => {
    const step = vi.fn(async () => 'answer').mockRejectedValueOnce(connectionError(code));
    const result = retryUnanswered(step);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('answer');
    expect(step).toHaveBeenCalledTimes(2);
  });

  it('runs the step again when the SDK could not look up the API key', async () => {
    const error = new PermitContextError('failed', { cause: connectionError('ECONNABORTED') });
    const step = vi.fn(async () => 'answer').mockRejectedValueOnce(error);
    const result = retryUnanswered(step);
    await vi.runAllTimersAsync();
    await expect(result).resolves.toBe('answer');
  });

  it.each([401, 500, 503])('does not run it again after a %i', async (status) => {
    const step = vi.fn(async () => {
      throw permitApiError(status, 'NO');
    });
    await expect(retryUnanswered(step)).rejects.toMatchObject({ status });
    expect(step).toHaveBeenCalledOnce();
  });
});

it('tells a refused item from a failure of Permit or the API key', () => {
  const refused = [400, 404, 409, 413, 422].map((status) => permitApiError(status, 'NO'));
  const failures = [401, 403, 429, 500, 503].map((status) => permitApiError(status, 'NO'));
  expect(refused.every((error) => isRefused(error))).toBe(true);
  expect(failures.some((error) => isRefused(error))).toBe(false);
  expect(isRefused(new Error('offline'))).toBe(false);
  expect(isRefused('offline')).toBe(false);
});

it.each([
  ['editor', true],
  ['Guest_Writer-2', true],
  ['', false],
  ['guest writer', false],
  ['éditeur', false],
  ['editor\n', false],
  [7, false],
])('checks the key %j', (key, isValid) => {
  expect(isPermitKey(key)).toBe(isValid);
});

it.each([0, 99, 100, 250])('reads all %i rows of a list', async (count) => {
  const rows = Array.from({ length: count }, (_, index) => index);
  const readPage = vi.fn(async ({ page, perPage }: { page: number; perPage: number }) =>
    rows.slice((page - 1) * perPage, page * perPage),
  );
  await expect(readList(readPage)).resolves.toEqual(rows);
});

it('sends batches of 500 and never an empty one', async () => {
  const send = vi.fn(async (_batch: number[]) => {});
  await sendInBatches([], send);
  expect(send).not.toHaveBeenCalled();
  await sendInBatches(
    Array.from({ length: 1000 }, (_, index) => index),
    send,
  );
  expect(send.mock.calls.map(([batch]) => batch.length)).toEqual([500, 500]);
});
