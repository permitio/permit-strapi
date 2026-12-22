import { Button } from '@strapi/design-system';
import { GettingStarted } from '#admin/pages/GettingStarted';
import { HomePage } from '#admin/pages/HomePage';
import { Page } from '@strapi/strapi/admin';
import { SETTINGS_PERMISSIONS } from '#admin/permissions';
import { UnsavedChangesProvider } from '#admin/components/UnsavedChanges';
import { useConnection } from '#admin/hooks/useConnection';
import { useEffect, useState } from 'react';
import { useFocusNewPage } from '#admin/hooks/useFocusNewPage';

const Settings = () => {
  const { state, reload, connect, disconnect } = useConnection();
  useFocusNewPage(state.status === 'ready' ? state.data.configured : null);
  // Each status is a page of its own, so the button that was pressed is gone.
  const [retries, setRetries] = useState(0);
  useEffect(() => {
    if (retries > 0) document.querySelector('main')?.focus();
  }, [retries, state.status]);

  if (state.status === 'loading') return <Page.Loading>Loading the Permit settings.</Page.Loading>;
  if (state.status === 'error') {
    return (
      <Page.Error
        content={state.message}
        action={
          <Button
            variant="secondary"
            onClick={() => {
              setRetries((count) => count + 1);
              void reload();
            }}
          >
            Try again
          </Button>
        }
      />
    );
  }
  if (!state.data.configured) return <GettingStarted connect={connect} />;
  return <HomePage connection={state.data} connect={connect} disconnect={disconnect} />;
};

const App = () => (
  <Page.Protect permissions={SETTINGS_PERMISSIONS}>
    <Page.Title>Permit.io</Page.Title>
    <UnsavedChangesProvider>
      <Settings />
    </UnsavedChangesProvider>
  </Page.Protect>
);

export { App };
