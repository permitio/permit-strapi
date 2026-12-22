import { useEffect, useRef } from 'react';

/**
 * Moves the focus to the page after connecting or disconnecting. Both replace the page, and with it
 * the button that had the focus.
 *
 * @param isConfigured Whether the plugin is connected, or null while that isn't known.
 */
export function useFocusNewPage(isConfigured: boolean | null) {
  const previous = useRef(isConfigured);
  useEffect(() => {
    if (isConfigured === null) return;
    if (previous.current !== null && previous.current !== isConfigured) {
      document.querySelector('main')?.focus();
    }
    previous.current = isConfigured;
  }, [isConfigured]);
}
