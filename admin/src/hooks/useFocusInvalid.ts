import { useEffect, useRef, useState } from 'react';

/** Moves the focus to the first field with an error, once the errors are on screen. */
export function useFocusInvalid<E extends HTMLElement>() {
  const container = useRef<E>(null);
  const [attempts, setAttempts] = useState(0);
  useEffect(() => {
    if (attempts === 0) return;
    container.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [attempts]);
  return { container, focusInvalid: () => setAttempts((count) => count + 1) };
}
