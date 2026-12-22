import type { ResourceMappings } from '#admin/api/types';
import { mappingsFingerprint } from '#admin/model/mappings';
import { useEditable } from '#admin/hooks/useEditable';
import { useLoad } from '#admin/hooks/useLoad';
import { usePermitApi } from '#admin/hooks/usePermitApi';

/** The fields of each content type that are sent to Permit. */
export function useResourceAttributes() {
  const api = usePermitApi();
  return useEditable<ResourceMappings>({
    load: api.getResourceMappings,
    save: async (mappings) => {
      await api.saveResourceMappings(mappings);
      return mappings;
    },
    fingerprint: mappingsFingerprint,
    loadFailure: 'Could not load the resource attributes.',
    saveFailure: 'Could not save the resource attributes.',
    saved: 'Resource attributes saved.',
  });
}

/** The fields of one content type that can be sent to Permit. */
export function useContentTypeFields(uid: string) {
  const api = usePermitApi();
  return useLoad({
    load: () => api.getContentTypeFields(uid),
    failure: 'Could not load the fields.',
  });
}
