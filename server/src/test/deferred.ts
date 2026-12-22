/** A promise that the test settles. An error rejects it. */
export function createDeferred<Result>() {
  const settlers: ((result: Result | Promise<Result>) => void)[] = [];
  const promise = new Promise<Result>((resolve) => {
    settlers.push(resolve);
  });
  function settle(result: Result | Error) {
    for (const resolve of settlers) {
      resolve(result instanceof Error ? Promise.reject(result) : result);
    }
  }
  return { promise, settle };
}
