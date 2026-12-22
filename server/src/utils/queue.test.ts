import { describe, expect, it } from 'vitest';
import { createDeferred } from '#server/test/deferred';
import { createQueue, forEachLimit } from '#server/utils/queue';

/** A task that ends when the test says so. */
function createTask() {
  const { promise, settle } = createDeferred<string>();
  let runs = 0;
  const run = () => {
    runs += 1;
    return promise;
  };
  return { run, settle, runs: () => runs };
}

const tick = () =>
  new Promise((resolve) => {
    setTimeout(resolve, 0);
  });

describe('createQueue', () => {
  it('runs the tasks of one key one after another', async () => {
    const enqueue = createQueue<string>(5);
    const first = createTask();
    const second = createTask();
    const results = [enqueue('a', first.run)];
    await tick();
    results.push(enqueue('a', second.run));
    await tick();
    expect([first.runs(), second.runs()]).toEqual([1, 0]);
    first.settle('first');
    await tick();
    expect(second.runs()).toBe(1);
    second.settle('second');
    await expect(Promise.all(results)).resolves.toEqual(['first', 'second']);
  });

  it('lets a waiting task answer later requests, but not one that has started', async () => {
    const enqueue = createQueue<string>(5);
    const started = createTask();
    const waiting = createTask();
    const extra = createTask();
    void enqueue('a', started.run);
    await tick();
    const results = [enqueue('a', waiting.run), enqueue('a', extra.run)];
    started.settle('started');
    waiting.settle('waiting');
    await expect(Promise.all(results)).resolves.toEqual(['waiting', 'waiting']);
    expect(extra.runs()).toBe(0);
  });

  it('runs different keys at once, up to the limit', async () => {
    const enqueue = createQueue<string>(2);
    const tasks = [createTask(), createTask(), createTask()];
    const results = tasks.map((task, index) => enqueue(String(index), task.run));
    await tick();
    expect(tasks.map((task) => task.runs())).toEqual([1, 1, 0]);
    tasks[0]?.settle('done');
    await tick();
    expect(tasks[2]?.runs()).toBe(1);
    for (const task of tasks) task.settle('done');
    await Promise.all(results);
  });

  it('goes on after a failed task', async () => {
    const enqueue = createQueue<string>(1);
    const failing = createTask();
    const next = createTask();
    const failed = enqueue('a', failing.run);
    await tick();
    const succeeded = enqueue('a', next.run);
    failing.settle(new Error('refused'));
    next.settle('done');
    await expect(failed).rejects.toThrow('refused');
    await expect(succeeded).resolves.toBe('done');
  });
});

describe('forEachLimit', () => {
  it('runs the task for every item, at most two at a time', async () => {
    let running = 0;
    let most = 0;
    const seen: number[] = [];
    await forEachLimit([1, 2, 3, 4, 5], 2, async (item) => {
      running += 1;
      most = Math.max(most, running);
      await tick();
      seen.push(item);
      running -= 1;
    });
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect(most).toBe(2);
  });

  it('starts nothing after a failure', async () => {
    const seen: number[] = [];
    const run = forEachLimit([1, 2, 3, 4, 5, 6], 2, async (item) => {
      seen.push(item);
      await tick();
      if (item === 1) throw new Error('offline');
    });
    await expect(run).rejects.toThrow('offline');
    await tick();
    await tick();
    expect(seen).toEqual([1, 2]);
  });
});
