import type { Connection, ConnectionInput } from '#admin/api/types';
import { useAction } from '#admin/hooks/useAction';
import { useLoad } from '#admin/hooks/useLoad';
import { usePermitApi } from '#admin/hooks/usePermitApi';
import { useNotification } from '@strapi/strapi/admin';

/** Shows a saved key the way the server does, so the key itself doesn't stay in the page. */
const maskApiKey = (apiKey: string) => `${'*'.repeat(8)}${apiKey.slice(-4)}`;

/** The connection to Permit, and the two actions that change it. */
export function useConnection() {
  const api = usePermitApi();
  const { toggleNotification } = useNotification();
  const { state, reload, update } = useLoad<Connection>({
    load: api.getConnection,
    failure: 'Could not load the connection to Permit.',
  });

  const connect = useAction(async ({ apiKey, pdpUrl }: ConnectionInput) => {
    await api.connect({ apiKey, pdpUrl });
    const wasConnected = state.status === 'ready' && state.data.configured;
    const connection = { source: 'store' as const, pdpUrl, apiKey: maskApiKey(apiKey) };
    update(() => ({ configured: true, ...connection }));
    toggleNotification({
      type: 'success',
      message: wasConnected ? 'Connection updated.' : 'Connected to Permit.',
    });
    return null;
  }, 'Could not connect.');

  const disconnect = useAction(async () => {
    await api.disconnect();
    update(() => ({ configured: false }));
    toggleNotification({ type: 'success', message: 'Disconnected from Permit.' });
    return null;
  }, 'Could not disconnect.');

  return { state, reload, connect, disconnect };
}

export type ConnectAction = ReturnType<typeof useConnection>['connect'];
export type DisconnectAction = ReturnType<typeof useConnection>['disconnect'];
