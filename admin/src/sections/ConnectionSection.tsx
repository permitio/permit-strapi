import { Button, Checkbox, Dialog, Flex, Typography } from '@strapi/design-system';
import type { ConnectAction, DisconnectAction } from '#admin/hooks/useConnection';
import type { ActiveConnection } from '#admin/api/types';
import { ConfirmDialog } from '#admin/components/ConfirmDialog';
import { EditConnectionModal } from '#admin/sections/EditConnectionModal';
import { Section } from '#admin/components/Section';
import { Trash } from '@strapi/icons';
import { useHasUnsavedChanges } from '#admin/hooks/useUnsavedChanges';
import { useState } from 'react';

const DisconnectButton = ({ disconnect }: { disconnect: DisconnectAction }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [isUnderstood, setIsUnderstood] = useState(false);
  const hasUnsavedChanges = useHasUnsavedChanges();

  const changeOpen = (open: boolean) => {
    setIsOpen(open);
    setIsUnderstood(false);
    disconnect.clear();
  };

  return (
    <ConfirmDialog
      isOpen={isOpen}
      onOpenChange={changeOpen}
      trigger={
        <Button variant="danger-light" startIcon={<Trash />}>
          Disconnect
        </Button>
      }
      title="Disconnect from Permit?"
      confirm="Disconnect"
      canConfirm={isUnderstood}
      isPending={disconnect.isPending}
      outcome={disconnect.outcome}
      onConfirm={() => void disconnect.run()}
    >
      <Dialog.Description>
        Permit stops checking API requests, and only Strapi's own permissions protect your content.
        Changes to users, roles and entries are no longer sent to Permit.
      </Dialog.Description>
      <Typography tag="p">
        What is already in Permit stays there, and the saved settings on this page are kept for the
        next time you connect.
        {hasUnsavedChanges && ' Unsaved changes on this page will be lost.'}
      </Typography>
      <Checkbox
        checked={isUnderstood}
        onCheckedChange={(checked) => setIsUnderstood(checked === true)}
      >
        I understand that Permit will stop checking requests
      </Checkbox>
    </ConfirmDialog>
  );
};

const Detail = ({ name, value }: { name: string; value: string }) => (
  <Flex direction="column" alignItems="flex-start" gap={1}>
    <Typography tag="dt" variant="pi" fontWeight="bold" textColor="neutral600">
      {name}
    </Typography>
    <Typography tag="dd" textColor="neutral800" style={{ overflowWrap: 'anywhere', margin: 0 }}>
      {value}
    </Typography>
  </Flex>
);

interface ConnectionSectionProps {
  connection: ActiveConnection;
  connect: ConnectAction;
  disconnect: DisconnectAction;
}

export const ConnectionSection = ({ connection, connect, disconnect }: ConnectionSectionProps) => {
  const isEditable = connection.source === 'store';
  return (
    <Section
      title="Connection"
      description={
        isEditable ? (
          "The Permit environment and the PDP that the plugin uses. This page doesn't check whether they answer now."
        ) : (
          <>
            The Permit environment and the PDP that the plugin uses. They come from{' '}
            <code>config/plugins</code>. To change them, edit that file or its environment
            variables, build a TypeScript project again, and restart Strapi. This page doesn't check
            whether they answer now.
          </>
        )
      }
      action={
        isEditable && (
          <Flex gap={2} wrap="wrap">
            <EditConnectionModal pdpUrl={connection.pdpUrl} connect={connect} />
            <DisconnectButton disconnect={disconnect} />
          </Flex>
        )
      }
    >
      <Flex tag="dl" gap={8} wrap="wrap" alignItems="flex-start">
        <Detail name="API key" value={connection.apiKey} />
        <Detail name="PDP URL" value={connection.pdpUrl} />
      </Flex>
    </Section>
  );
};
