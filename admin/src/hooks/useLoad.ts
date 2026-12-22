import { useCallback, useEffect, useRef, useState } from 'react';
import { describeFailure } from '#admin/api/messages';

export type LoadState<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; data: T };

interface LoadOptions<T> {
  load: () => Promise<T>;
  /** Shown when the request fails, for example "Could not load the users." */
  failure: string;
  /** Loading starts the first time this is true, and doesn't start over when it changes later. */
  when?: boolean;
}

/** Loads one value. Only the answer to the newest request counts, in whatever order they arrive. */
export function useLoad<T>({ load, failure, when = true }: LoadOptions<T>) {
  const [state, setState] = useState<LoadState<T>>({ status: 'loading' });
  const [isWanted, setIsWanted] = useState(when);
  if (when && !isWanted) setIsWanted(true);

  const newest = useRef(0);
  const options = useRef({ load, failure });
  options.current = { load, failure };

  const reload = useCallback(async () => {
    newest.current += 1;
    const request = newest.current;
    setState({ status: 'loading' });
    let next: LoadState<T>;
    try {
      next = { status: 'ready', data: await options.current.load() };
    } catch (error) {
      next = { status: 'error', message: describeFailure(options.current.failure, error) };
    }
    if (request === newest.current) setState(next);
  }, []);

  /** Changes the loaded value without a request. Does nothing before there is one. */
  const update = (change: (data: T) => T) => {
    setState((now) => (now.status === 'ready' ? { ...now, data: change(now.data) } : now));
  };

  useEffect(() => {
    if (isWanted) void reload();
  }, [isWanted, reload]);

  return { state, reload, update };
}
