import type { Outcome } from '#admin/api/messages';
import { useAction } from '#admin/hooks/useAction';
import { useLoad } from '#admin/hooks/useLoad';
import { useReportUnsaved } from '#admin/hooks/useUnsavedChanges';

interface EditableOptions<T> {
  load: () => Promise<T>;
  /** Sends the value and returns it as it was stored. */
  save: (value: T) => Promise<T>;
  /** Equal text means nothing to save. Leave out what doesn't matter, such as the order of a set. */
  fingerprint: (value: T) => string;
  loadFailure: string;
  saveFailure: string;
  saved: string;
  when?: boolean;
}

export type Editable<T> =
  | { status: 'loading' }
  | { status: 'error'; message: string; retry: () => void }
  | {
      status: 'ready';
      /** The value on screen. */
      value: T;
      /** The value the server has. */
      savedValue: T;
      isDirty: boolean;
      isSaving: boolean;
      outcome: Outcome | null;
      edit: (change: (current: T) => T) => void;
      save: () => Promise<void>;
    };

const CHANGED_ELSEWHERE =
  'They were changed elsewhere after this page loaded them. Reload the page and try again.';

/**
 * A setting that is loaded, edited on screen and saved with a button.
 *
 * Edits made while a save is running are kept and stay unsaved. A failed save keeps every edit.
 * A save replaces the whole setting, so it is refused when the server no longer has the value that
 * this page shows as saved: it would undo a change that the user has not seen.
 */
export function useEditable<T>(options: EditableOptions<T>): Editable<T> {
  const { load, fingerprint, saveFailure, when = true } = options;
  const { state, reload, update } = useLoad<{ saved: T; draft: T | null }>({
    load: async () => ({ saved: await load(), draft: null }),
    failure: options.loadFailure,
    when,
  });

  const action = useAction(async (expected: T, shown: T) => {
    const current = fingerprint(await load());
    // The server can already have the new value when the answer to an earlier try got lost.
    if (current !== fingerprint(expected) && current !== fingerprint(shown)) {
      return { kind: 'danger', message: `${saveFailure} ${CHANGED_ELSEWHERE}` };
    }
    const saved = await options.save(shown);
    update(({ draft }) => ({ saved, draft: draft === shown ? null : draft }));
    return { kind: 'success', message: options.saved };
  }, saveFailure);

  const isDirty =
    state.status === 'ready' &&
    state.data.draft !== null &&
    fingerprint(state.data.draft) !== fingerprint(state.data.saved);
  useReportUnsaved(isDirty);

  if (state.status === 'error') return { ...state, retry: () => void reload() };
  if (state.status === 'loading') return state;

  const { saved: savedValue, draft } = state.data;
  const value = draft ?? savedValue;
  const { isPending: isSaving, outcome } = action;
  return {
    status: 'ready',
    value,
    savedValue,
    isDirty,
    isSaving,
    // Edits made during a save are not part of it, so "saved" would be wrong for what is on screen.
    outcome: isDirty && outcome?.kind === 'success' ? null : outcome,
    edit: (change) => {
      update(({ saved, draft: now }) => ({ saved, draft: change(now ?? saved) }));
      action.clear();
    },
    save: async () => {
      await action.run(savedValue, value);
    },
  };
}
