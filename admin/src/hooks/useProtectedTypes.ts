import { namesFingerprint, withName } from '#admin/model/mappings';
import type { ContentType } from '#admin/api/types';
import { useEditable } from '#admin/hooks/useEditable';
import { usePermitApi } from '#admin/hooks/usePermitApi';

export interface Protection {
  contentTypes: ContentType[];
  /** UIDs of the types that Permit does not check. */
  excluded: string[];
}

export const setProtected = (protection: Protection, uid: string, isProtected: boolean) => ({
  ...protection,
  excluded: withName(protection.excluded, uid, !isProtected),
});

/** The types that Permit checks now and would stop checking with the next save. */
export const newlyExcluded = (current: Protection, saved: Protection) =>
  current.contentTypes.filter(
    ({ uid }) => current.excluded.includes(uid) && !saved.excluded.includes(uid),
  );

/** Which content types exist, and which of them Permit protects. */
export function useProtectedTypes() {
  const api = usePermitApi();
  return useEditable<Protection>({
    load: async () => {
      const [contentTypes, excluded] = await Promise.all([
        api.getContentTypes(),
        api.getExcludedTypes(),
      ]);
      return { contentTypes, excluded };
    },
    save: async (protection) => {
      await api.saveExcludedTypes(protection.excluded);
      return protection;
    },
    fingerprint: ({ excluded }) => namesFingerprint(excluded),
    loadFailure: 'Could not load the content types.',
    saveFailure: 'Could not save the protected resources.',
    saved: 'Protected resources saved.',
  });
}
