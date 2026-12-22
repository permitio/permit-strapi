import type { SyncResult } from '#admin/api/types';

export interface Outcome {
  kind: 'success' | 'warning' | 'danger';
  message: string;
}

function readError(error: unknown): { status?: unknown; message?: unknown } {
  return typeof error === 'object' && error !== null ? error : {};
}

/** No response, or a proxy that got none in time. Strapi may still be working on the request. */
const NO_ANSWER = new Set<unknown>([undefined, 502, 503, 504]);

/**
 * Explains a failed request in one or two sentences.
 *
 * Only the text of a 400 or 404 is shown as the server wrote it: this plugin's routes use it to say
 * what to correct or what is gone, and don't log it. Strapi's fetch client puts the HTTP status on
 * the error. Without one, no response came.
 */
export function describeFailure(summary: string, error: unknown): string {
  const { status, message } = readError(error);
  if (NO_ANSWER.has(status)) return `${summary} Strapi didn't answer. Try again.`;
  const isExplained = status === 400 || status === 404;
  if (isExplained && typeof message === 'string' && message) return `${summary} ${message}`;
  if (status === 401) return `${summary} Your session has ended. Log in again.`;
  if (status === 403) return `${summary} You don't have permission to manage Permit settings.`;
  return `${summary} Check the Strapi log for the reason.`;
}

/** Turns the counts of a sync into a message. Only a sync of everything is shown as a success. */
export function describeSync({ synced, failed, total }: SyncResult, noun: string): Outcome {
  if (total === 0) return { kind: 'success', message: `There are no ${noun} to sync.` };
  const message = `Synced ${synced} of ${total} ${noun}.`;
  const missed = Math.max(failed, total - synced);
  if (missed === 0) return { kind: 'success', message };
  return {
    kind: synced === 0 ? 'danger' : 'warning',
    message: `${message} ${missed} failed. Check the Strapi log for the reason.`,
  };
}
