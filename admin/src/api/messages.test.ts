import { describe, expect, it } from 'vitest';
import { describeFailure, describeSync } from '#admin/api/messages';
import { httpError } from '#admin/testing/deferred';

describe('describeFailure', () => {
  it.each([
    [httpError(400, 'The PDP did not answer.'), 'Not saved. The PDP did not answer.'],
    [httpError(400), 'Not saved. Check the Strapi log for the reason.'],
    [httpError(404, 'Collection type not found'), 'Not saved. Collection type not found'],
    [httpError(401, 'Unauthorized'), 'Not saved. Your session has ended. Log in again.'],
    [
      httpError(403, 'Forbidden'),
      "Not saved. You don't have permission to manage Permit settings.",
    ],
    [httpError(500, 'secret detail'), 'Not saved. Check the Strapi log for the reason.'],
    [new TypeError('Failed to fetch'), "Not saved. Strapi didn't answer. Try again."],
    [httpError(504, 'Unknown Server Error'), "Not saved. Strapi didn't answer. Try again."],
    [undefined, "Not saved. Strapi didn't answer. Try again."],
  ])('explains %s', (error, expected) => {
    expect(describeFailure('Not saved.', error)).toBe(expected);
  });
});

describe('describeSync', () => {
  it.each([
    [{ synced: 5, failed: 0, total: 5 }, 'success', 'Synced 5 of 5 users.'],
    [
      { synced: 3, failed: 2, total: 5 },
      'warning',
      'Synced 3 of 5 users. 2 failed. Check the Strapi log for the reason.',
    ],
    [
      { synced: 0, failed: 5, total: 5 },
      'danger',
      'Synced 0 of 5 users. 5 failed. Check the Strapi log for the reason.',
    ],
    [
      { synced: 3, failed: 0, total: 5 },
      'warning',
      'Synced 3 of 5 users. 2 failed. Check the Strapi log for the reason.',
    ],
    [{ synced: 0, failed: 0, total: 0 }, 'success', 'There are no users to sync.'],
  ])('describes %o', (result, kind, message) => {
    expect(describeSync(result, 'users')).toEqual({ kind, message });
  });
});
