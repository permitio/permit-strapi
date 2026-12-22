/**
 * Runs a task for every item, at most `limit` at a time. After a failure no new task starts, and
 * the returned promise rejects with that failure.
 */
export async function forEachLimit<Item>(
  items: readonly Item[],
  limit: number,
  task: (item: Item) => Promise<unknown>,
): Promise<void> {
  // Shared, so each item goes to one worker.
  const rest = items.values();
  let failed = false;
  async function work() {
    for (const item of rest) {
      if (failed) return;
      try {
        await task(item);
      } catch (error) {
        failed = true;
        throw error;
      }
    }
  }
  await Promise.all(Array.from({ length: limit }, work));
}

/**
 * Creates a queue that runs the tasks of one key one after another, and at most `limit` tasks at
 * a time in total.
 *
 * A task has to read the current state when it starts: one that is still waiting also covers every
 * later request for its key, so many saves of one user lead to at most two runs.
 */
export function createQueue<Result>(limit: number) {
  const waiting = new Map<string, Promise<Result>>();
  const last = new Map<string, Promise<unknown>>();
  const turns: (() => void)[] = [];
  let running = 0;

  async function inTurn(task: () => Promise<Result>) {
    if (running < limit) {
      running += 1;
    } else {
      await new Promise<void>((resolve) => {
        turns.push(resolve);
      });
    }
    try {
      return await task();
    } finally {
      const next = turns.shift();
      if (next) next();
      else running -= 1;
    }
  }

  async function runAfter(previous: Promise<unknown> | undefined, task: () => Promise<Result>) {
    await previous;
    return inTurn(task);
  }

  return function enqueue(key: string, task: () => Promise<Result>): Promise<Result> {
    const queued = waiting.get(key);
    if (queued) return queued;
    const result = runAfter(last.get(key), () => {
      waiting.delete(key);
      return task();
    });
    const settled = result.then(
      () => {},
      () => {},
    );
    waiting.set(key, result);
    last.set(key, settled);
    void settled.then(() => last.get(key) === settled && last.delete(key));
    return result;
  };
}
