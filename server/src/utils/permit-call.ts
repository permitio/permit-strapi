import { PermitApiError, PermitContextError } from 'permitio';

/** Permit is there, but did not take the call. Sending it again is safe for every sync call. */
const BUSY = new Set([429, 502, 503, 504]);
/** Permit refused what was sent. The next user, role or type can still work. */
const REFUSED = new Set([400, 404, 409, 413, 422]);

const RETRY_DELAYS_MS = [500, 1000, 2000];

/** What Permit accepts as the key of a role, an action or an attribute. */
const PERMIT_KEY = /^[\w-]+$/u;

export function isPermitKey(value: unknown): value is string {
  return typeof value === 'string' && PERMIT_KEY.test(value);
}

/** The HTTP status of a failed call, or 0 when no answer arrived. */
const statusOf = (error: unknown): number =>
  error instanceof PermitApiError ? (error.status ?? 0) : 0;

/** Permit closes the connection after it fails with a 500, also under the next call. */
const isBusy = (error: unknown): boolean =>
  BUSY.has(statusOf(error)) || (error instanceof PermitApiError && error.code === 'ECONNRESET');

/**
 * No answer arrived in time, or at all. Permit can still have done what was asked. The SDK looks up
 * the API key before its first call, and has another error for that.
 */
const isUnanswered = (error: unknown): boolean =>
  (error instanceof PermitApiError || error instanceof PermitContextError) &&
  error.status === undefined &&
  error.code !== undefined;

/** Whether only this item failed. Otherwise Permit or the API key is the problem. */
export function isRefused(error: unknown): boolean {
  return REFUSED.has(statusOf(error));
}

const wait = (milliseconds: number) =>
  new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });

async function retryWhile<Result>(
  isTemporary: (error: unknown) => boolean,
  call: () => Promise<Result>,
): Promise<Result> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await call();
    } catch (error) {
      const delay = RETRY_DELAYS_MS[attempt];
      if (!isTemporary(error) || delay === undefined) throw error;
      await wait(delay);
    }
  }
}

/**
 * Makes a REST call, and tries again when Permit is busy or drops the connection.
 *
 * @param call - The call. It must be safe to repeat.
 * @param settled - Statuses that mean there is nothing left to do, such as 409 for a create.
 * @returns The answer, or null for a settled status.
 */
export async function callPermit<Result>(
  call: () => Promise<Result>,
  ...settled: number[]
): Promise<Result | null> {
  return retryWhile(isBusy, async () => {
    try {
      return await call();
    } catch (error) {
      if (settled.includes(statusOf(error))) return null;
      throw error;
    }
  });
}

/**
 * Runs a step of a long sync again when Permit did not answer. `callPermit` does not do that,
 * because each attempt can take as long as the timeout, and a save in the settings waits for it.
 *
 * @param step - The step. It must be safe to repeat.
 */
export async function retryUnanswered<Result>(step: () => Promise<Result>): Promise<Result> {
  return retryWhile(isUnanswered, step);
}

/** The largest page Permit returns. */
const PAGE_SIZE = 100;

/**
 * Reads a list in Permit page by page. Rows that others add or remove meanwhile can move between
 * pages, so a row can be missing or there twice.
 */
export async function readList<Row>(
  readPage: (paging: { page: number; perPage: number }) => Promise<Row[]>,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 1; ; page += 1) {
    const found = (await callPermit(() => readPage({ page, perPage: PAGE_SIZE }))) ?? [];
    rows.push(...found);
    if (found.length < PAGE_SIZE) return rows;
  }
}

/** How many rows go to Permit in one bulk call. */
export const BATCH_SIZE = 500;

/** Sends items in bulk calls. Makes no call without items, because Permit refuses an empty one. */
export async function sendInBatches<Item>(
  items: readonly Item[],
  send: (batch: Item[]) => Promise<unknown>,
): Promise<void> {
  for (let start = 0; start < items.length; start += BATCH_SIZE) {
    const batch = items.slice(start, start + BATCH_SIZE);
    await callPermit(() => send(batch));
  }
}
