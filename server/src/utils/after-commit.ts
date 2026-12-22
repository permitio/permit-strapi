import type { Strapi } from '#server/strapi';
import { describeError } from '#server/utils/errors';

/**
 * Runs a task once the current database transaction is committed, or right away without one. The
 * task never runs for a write that is rolled back, and the write never waits for it. A failure is
 * logged with `what`, such as `User 5`. Strapi waits a few seconds for running tasks when it shuts down.
 */
export async function afterCommit(
  strapi: Strapi,
  what: string,
  task: () => Promise<unknown>,
): Promise<void> {
  const report = (error: unknown) =>
    strapi.log.error(`[permit-strapi] ${what} not synced with Permit: ${describeError(error)}`);
  try {
    await strapi.db.transaction(async ({ onCommit }) => {
      onCommit(async () => {
        try {
          await task();
        } catch (error) {
          report(error);
        }
      });
    });
  } catch (error) {
    report(error);
  }
}
