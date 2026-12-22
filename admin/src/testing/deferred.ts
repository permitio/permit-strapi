/** A promise that the test fulfills when it wants to. */
export function deferred<T>() {
  const settle: { resolve?: (value: T) => void } = {};
  const promise = new Promise<T>((resolve) => {
    settle.resolve = resolve;
  });
  return { promise, resolve: (value: T) => settle.resolve?.(value) };
}

/** An error as Strapi's fetch client throws it. */
export const httpError = (status: number, message = '') =>
  Object.assign(new Error(message), { status });
