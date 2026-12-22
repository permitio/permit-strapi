import type { RebacConfig } from '#admin/api/types';
import {
  rebacFingerprint,
  type RoleRow,
  rolesFingerprint,
  trimCreatorRoles,
} from '#admin/model/rebac';
import { useEditable } from '#admin/hooks/useEditable';
import { usePermitApi } from '#admin/hooks/usePermitApi';

/** ReBAC settings of all collection types. They are stored, and therefore saved, together. */
export function useRebacConfig() {
  const api = usePermitApi();
  return useEditable<RebacConfig>({
    load: api.getRebacConfig,
    save: async (config) => {
      const trimmed = trimCreatorRoles(config);
      await api.saveRebacConfig(trimmed);
      return trimmed;
    },
    fingerprint: rebacFingerprint,
    loadFailure: 'Could not load the ReBAC settings.',
    saveFailure: 'Could not save the ReBAC settings.',
    saved: 'ReBAC settings saved.',
  });
}

let rowCount = 0;

/** An empty row with an id of its own. */
export function newRoleRow(): RoleRow {
  rowCount += 1;
  return { id: `role-${rowCount}`, key: '', name: '' };
}

/** The instance roles of one content type, loaded when first needed. */
export function useInstanceRoles(uid: string, isNeeded: boolean) {
  const api = usePermitApi();
  return useEditable<RoleRow[]>({
    load: async () =>
      (await api.getInstanceRoles(uid)).map(({ key, name }) => ({ ...newRoleRow(), key, name })),
    save: async (rows) => {
      const trimmed = rows.map((row) => ({
        ...row,
        key: row.key.trim(),
        name: row.name.trim(),
      }));
      await api.saveInstanceRoles(
        uid,
        trimmed.map(({ key, name }) => ({ key, name })),
      );
      return trimmed;
    },
    fingerprint: rolesFingerprint,
    loadFailure: 'Could not load the instance roles.',
    saveFailure: 'Could not save the instance roles.',
    saved: 'Instance roles saved.',
    when: isNeeded,
  });
}
