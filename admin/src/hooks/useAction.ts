import { describeFailure, type Outcome } from '#admin/api/messages';
import { useRef, useState } from 'react';

/**
 * Runs one request at a time and remembers how the last one ended.
 *
 * A call while another is running is ignored, so a double click sends one request.
 *
 * @param perform Sends the request and returns what to tell the user.
 * @param failure Shown when it throws, for example "Could not sync the users."
 */
export function useAction<Args extends unknown[]>(
  perform: (...args: Args) => Promise<Outcome | null>,
  failure: string,
) {
  const [isPending, setIsPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const isRunning = useRef(false);

  /** Resolves to false when the request failed or was not sent. */
  const run = async (...args: Args): Promise<boolean> => {
    if (isRunning.current) return false;
    isRunning.current = true;
    setIsPending(true);
    setOutcome(null);
    try {
      setOutcome(await perform(...args));
      return true;
    } catch (error) {
      setOutcome({ kind: 'danger', message: describeFailure(failure, error) });
      return false;
    } finally {
      isRunning.current = false;
      setIsPending(false);
    }
  };

  return { isPending, outcome, run, clear: () => setOutcome(null) };
}
