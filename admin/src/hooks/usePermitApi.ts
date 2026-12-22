import { createPermitApi } from '#admin/api/client';
import { useFetchClient } from '@strapi/strapi/admin';
import { useMemo } from 'react';

/** The plugin's API, stable for as long as the component is mounted. */
export function usePermitApi() {
  const client = useFetchClient();
  return useMemo(() => createPermitApi(client), [client]);
}
