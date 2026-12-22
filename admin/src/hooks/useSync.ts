import type { ActiveConnection, SyncResult } from '#admin/api/types';
import { describeSync } from '#admin/api/messages';
import { useAction } from '#admin/hooks/useAction';
import { usePermitApi } from '#admin/hooks/usePermitApi';
import { useState } from 'react';

/** Forgets the result once the connection changes: another environment has none of what was sent. */
function useSync(noun: string, sync: () => Promise<SyncResult>, connection: ActiveConnection) {
  const [syncedTo, setSyncedTo] = useState(connection);
  const action = useAction(async () => {
    setSyncedTo(connection);
    return describeSync(await sync(), noun);
  }, `Could not sync the ${noun}.`);
  return { ...action, outcome: syncedTo === connection ? action.outcome : null };
}

export function useUserSync(connection: ActiveConnection) {
  const api = usePermitApi();
  return useSync('users', api.syncUsers, connection);
}

export function useInstanceSync(uid: string, connection: ActiveConnection) {
  const api = usePermitApi();
  return useSync('entries', () => api.syncInstances(uid), connection);
}
