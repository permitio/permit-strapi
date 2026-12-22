// Stands in for `react-router-dom`, which the running Strapi app provides.
import { useState } from 'react';
import { vi } from 'vitest';

type ShouldBlock = (args: {
  currentLocation: { pathname: string };
  nextLocation: { pathname: string };
}) => boolean;

export const proceed = vi.fn();

let attempt: (pathname: string) => boolean = () => false;

/** Tries to go to another page. Returns whether the page asked the user first. */
export const navigate = (pathname: string) => attempt(pathname);

export function useBlocker(shouldBlock: ShouldBlock) {
  const [isBlocked, setIsBlocked] = useState(false);
  attempt = (pathname) => {
    const blocked = shouldBlock({
      currentLocation: { pathname: '/plugins/permit-strapi' },
      nextLocation: { pathname },
    });
    setIsBlocked(blocked);
    return blocked;
  };
  return isBlocked
    ? { state: 'blocked' as const, proceed, reset: () => setIsBlocked(false) }
    : { state: 'unblocked' as const };
}
