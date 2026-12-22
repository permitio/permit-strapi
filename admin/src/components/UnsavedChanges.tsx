import { useCallback, useEffect, useMemo, useState } from 'react';
import { ConfirmDialog } from '#admin/components/ConfirmDialog';
import { Dialog } from '@strapi/design-system';
import { UnsavedChangesContext } from '#admin/hooks/useUnsavedChanges';
import { useBlocker } from 'react-router-dom';

/** Asks before the user leaves the page with unsaved edits, inside Strapi or by closing the tab. */
const LeaveGuard = ({ isActive }: { isActive: boolean }) => {
  const blocker = useBlocker(
    ({ currentLocation, nextLocation }) =>
      isActive && currentLocation.pathname !== nextLocation.pathname,
  );

  useEffect(() => {
    if (!isActive) return;
    const askBrowser = (event: BeforeUnloadEvent) => event.preventDefault();
    globalThis.addEventListener('beforeunload', askBrowser);
    return () => globalThis.removeEventListener('beforeunload', askBrowser);
  }, [isActive]);

  if (blocker.state !== 'blocked') return null;
  return (
    <ConfirmDialog
      isOpen
      onOpenChange={() => blocker.reset()}
      title="Leave without saving?"
      cancel="Stay on this page"
      confirm="Leave without saving"
      onConfirm={() => blocker.proceed()}
    >
      <Dialog.Description textAlign="center">
        Your unsaved changes to the Permit settings will be lost.
      </Dialog.Description>
    </ConfirmDialog>
  );
};

/** Collects the unsaved edits of everything inside it and guards them. */
export const UnsavedChangesProvider = ({ children }: { children: React.ReactNode }) => {
  const [dirtyIds, setDirtyIds] = useState<string[]>([]);
  const report = useCallback((id: string, isDirty: boolean) => {
    setDirtyIds((ids) => {
      if (ids.includes(id) === isDirty) return ids;
      return isDirty ? [...ids, id] : ids.filter((item) => item !== id);
    });
  }, []);

  const hasUnsavedChanges = dirtyIds.length > 0;
  const context = useMemo(() => ({ hasUnsavedChanges, report }), [hasUnsavedChanges, report]);
  return (
    <UnsavedChangesContext.Provider value={context}>
      {children}
      <LeaveGuard isActive={hasUnsavedChanges} />
    </UnsavedChangesContext.Provider>
  );
};
