import { Button, Flex, Modal, Typography } from '@strapi/design-system';
import { ActionButton } from '#admin/components/ActionButton';
import type { ConnectAction } from '#admin/hooks/useConnection';
import { ConnectionFields } from '#admin/components/ConnectionFields';
import { Pencil } from '@strapi/icons';
import { StatusLine } from '#admin/components/StatusLine';
import { UnsavedChangesModal } from '@strapi/strapi/admin';
import { useConnectionForm } from '#admin/hooks/useConnectionForm';
import { useFocusInvalid } from '#admin/hooks/useFocusInvalid';
import { useId, useState } from 'react';

interface EditConnectionModalProps {
  pdpUrl: string;
  connect: ConnectAction;
}

export const EditConnectionModal = ({ pdpUrl, connect }: EditConnectionModalProps) => {
  const formId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const form = useConnectionForm(pdpUrl);
  const { container, focusInvalid } = useFocusInvalid<HTMLFormElement>();

  const changeOpen = (open: boolean) => {
    if (connect.isPending) return;
    form.reset();
    connect.clear();
    setIsOpen(open);
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    const input = form.validate();
    if (!input) focusInvalid();
    else if (await connect.run(input)) {
      setIsOpen(false);
      // The form outlives the dialog, and the key must not stay in the page.
      form.setApiKey('');
    }
  };

  return (
    <UnsavedChangesModal
      open={isOpen}
      onOpenChange={changeOpen}
      hasUnsavedChanges={form.isDirty && !connect.isPending}
    >
      <Modal.Trigger>
        <Button variant="secondary" startIcon={<Pencil />}>
          Update connection
        </Button>
      </Modal.Trigger>
      <Modal.Content aria-describedby={undefined}>
        <Modal.Header>
          <Modal.Title>Update connection</Modal.Title>
        </Modal.Header>
        <Modal.Body>
          <form id={formId} ref={container} onSubmit={(event) => void submit(event)} noValidate>
            <Flex direction="column" alignItems="stretch" gap={5}>
              <Typography tag="p" textColor="neutral600">
                Enter the API key again even if you only change the PDP URL. After you switch to
                another environment, sync the users and entries again.
              </Typography>
              <ConnectionFields form={form} />
              <StatusLine
                outcome={connect.outcome}
                pending={connect.isPending && 'Connecting and syncing content types and roles.'}
              />
            </Flex>
          </form>
        </Modal.Body>
        <Modal.Footer>
          <Modal.Close>
            <Button variant="tertiary">Cancel</Button>
          </Modal.Close>
          <ActionButton type="submit" form={formId} isPending={connect.isPending}>
            Save connection
          </ActionButton>
        </Modal.Footer>
      </Modal.Content>
    </UnsavedChangesModal>
  );
};
