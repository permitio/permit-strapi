import { createContext, useContext, useEffect, useId } from 'react';

interface UnsavedChanges {
  hasUnsavedChanges: boolean;
  report: (id: string, isDirty: boolean) => void;
}

export const UnsavedChangesContext = createContext<UnsavedChanges>({
  hasUnsavedChanges: false,
  report: () => {},
});

/** Tells the page whether the calling component holds edits that are not saved yet. */
export function useReportUnsaved(isDirty: boolean) {
  const id = useId();
  const { report } = useContext(UnsavedChangesContext);
  useEffect(() => {
    report(id, isDirty);
    return () => report(id, false);
  }, [report, id, isDirty]);
}

/** True while any part of the page holds unsaved edits. */
export function useHasUnsavedChanges() {
  return useContext(UnsavedChangesContext).hasUnsavedChanges;
}
