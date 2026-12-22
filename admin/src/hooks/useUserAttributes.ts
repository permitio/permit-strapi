import type { FieldInfo } from '#admin/api/types';
import { namesFingerprint } from '#admin/model/mappings';
import { useEditable } from '#admin/hooks/useEditable';
import { usePermitApi } from '#admin/hooks/usePermitApi';

export interface UserAttributes {
  fields: FieldInfo[];
  /** Names of the fields that are sent to Permit. */
  mapped: string[];
}

/** The fields of a Strapi user, and which of them are sent to Permit. */
export function useUserAttributes() {
  const api = usePermitApi();
  return useEditable<UserAttributes>({
    load: async () => {
      const [fields, mapped] = await Promise.all([api.getUserFields(), api.getUserMappings()]);
      return { fields, mapped };
    },
    save: async (attributes) => {
      await api.saveUserMappings(attributes.mapped);
      return attributes;
    },
    fingerprint: ({ mapped }) => namesFingerprint(mapped),
    loadFailure: 'Could not load the user attributes.',
    saveFailure: 'Could not save the user attributes.',
    saved: 'User attributes saved. Use Sync All Users to update the users you already have.',
  });
}
