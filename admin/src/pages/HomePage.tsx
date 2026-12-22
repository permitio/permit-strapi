import type { ConnectAction, DisconnectAction } from '#admin/hooks/useConnection';
import { Layouts, Page } from '@strapi/strapi/admin';
import type { ActiveConnection } from '#admin/api/types';
import { AttributesSection } from '#admin/sections/AttributesSection';
import { ConnectionSection } from '#admin/sections/ConnectionSection';
import { Flex } from '@strapi/design-system';
import { ProtectedTypesSection } from '#admin/sections/ProtectedTypesSection';
import { RebacSection } from '#admin/sections/RebacSection';
import { UserSyncSection } from '#admin/sections/UserSyncSection';
import { useProtectedTypes } from '#admin/hooks/useProtectedTypes';

interface HomePageProps {
  connection: ActiveConnection;
  connect: ConnectAction;
  disconnect: DisconnectAction;
}

/** The settings page, once the plugin is connected to Permit. */
const HomePage = ({ connection, connect, disconnect }: HomePageProps) => {
  const protection = useProtectedTypes();
  return (
    <Page.Main>
      <Layouts.Header
        id="main-content-title"
        title="Permit.io"
        subtitle="When Strapi allows a signed-in API user's request, Permit decides whether it goes ahead."
      />
      <Layouts.Content>
        <Flex direction="column" alignItems="stretch" gap={6}>
          <ConnectionSection connection={connection} connect={connect} disconnect={disconnect} />
          <UserSyncSection connection={connection} />
          <ProtectedTypesSection protection={protection} />
          {protection.status === 'ready' && (
            <>
              <AttributesSection protection={protection.savedValue} pdpUrl={connection.pdpUrl} />
              <RebacSection protection={protection.savedValue} connection={connection} />
            </>
          )}
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

export { HomePage };
