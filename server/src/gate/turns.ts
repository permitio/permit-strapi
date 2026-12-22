/** Longer than any normal write. A request that waits for itself would otherwise never end. */
const MAX_WAIT_MS = 10_000;

const last = new Map<string, Promise<void>>();

async function waitFor(previous: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error('Another write to the same document takes too long'));
    }, MAX_WAIT_MS);
  });
  try {
    await Promise.race([previous, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Waits until every earlier request for the same key has ended its turn.
 *
 * A decision is about the document as it is stored. Without turns, two writes at the same time
 * would both be decided on the old document, and store together what neither may store alone.
 * Other Strapi instances have turns of their own.
 *
 * @returns Ends the turn. Call it when the document has been written, or will not be.
 * @throws When the turn does not come in time.
 */
export async function takeTurn(key: string): Promise<() => void> {
  const previous = last.get(key) ?? Promise.resolve();
  let resolveEnded: (() => void) | undefined;
  const ended = new Promise<void>((resolve) => {
    resolveEnded = resolve;
  });
  const end = () => resolveEnded?.();
  const turn = previous.then(() => ended);
  last.set(key, turn);
  void turn.then(() => last.get(key) === turn && last.delete(key));
  try {
    await waitFor(previous);
  } catch (error) {
    end();
    throw error;
  }
  return end;
}
