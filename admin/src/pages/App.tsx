import { useEffect, useState } from 'react';
import { Page, useFetchClient } from '@strapi/strapi/admin';

import { HomePage } from '#admin/pages/HomePage';
import { GettingStarted } from '#admin/pages/GettingStarted';

const App = () => {
  const [isConfigured, setIsConfigured] = useState<boolean | null>(null);
  const { get } = useFetchClient();

  useEffect(() => {
    get<{ configured: boolean }>('/permit-strapi/config')
      .then(({ data }) => setIsConfigured(data.configured))
      .catch(() => setIsConfigured(false));
  }, []);

  if (isConfigured === null) {
    return <Page.Loading />;
  }

  if (!isConfigured) {
    return <GettingStarted onConnect={() => setIsConfigured(true)} />;
  }

  return <HomePage onDisconnect={() => setIsConfigured(false)} />;
};

export { App };
