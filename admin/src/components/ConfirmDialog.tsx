import { Button, Dialog, Flex } from '@strapi/design-system';
import { ActionButton } from '#admin/components/ActionButton';
import type { Outcome } from '#admin/api/messages';
import { StatusLine } from '#admin/components/StatusLine';

interface ConfirmDialogProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  confirm: string;
  cancel?: string;
  onConfirm: () => void;
  /** Off until the user has done what the dialog asks for first. */
  canConfirm?: boolean;
  isPending?: boolean;
  /** How the request ended. Leave it out when the dialog sends none. */
  outcome?: Outcome | null;
  /** Gets the focus when the dialog closes. While it is empty, the trigger gets it. */
  returnFocusTo?: React.RefObject<HTMLElement>;
  trigger?: React.ReactNode;
  children: React.ReactNode;
}

/** Asks before something that is hard to undo. It stays open while the request runs. */
export const ConfirmDialog = ({
  isOpen,
  onOpenChange,
  title,
  confirm,
  cancel = 'Cancel',
  onConfirm,
  canConfirm = true,
  isPending = false,
  outcome,
  returnFocusTo,
  trigger,
  children,
}: ConfirmDialogProps) => (
  <Dialog.Root open={isOpen} onOpenChange={(open) => !isPending && onOpenChange(open)}>
    {trigger && <Dialog.Trigger>{trigger}</Dialog.Trigger>}
    <Dialog.Content
      onCloseAutoFocus={(event) => {
        if (!returnFocusTo?.current) return;
        event.preventDefault();
        returnFocusTo.current.focus();
      }}
    >
      <Dialog.Header>{title}</Dialog.Header>
      <Dialog.Body>
        <Flex direction="column" alignItems="stretch" gap={4} width="100%">
          {children}
          {outcome !== undefined && <StatusLine outcome={outcome} />}
        </Flex>
      </Dialog.Body>
      <Dialog.Footer>
        <Dialog.Cancel>
          <Button variant="tertiary" fullWidth>
            {cancel}
          </Button>
        </Dialog.Cancel>
        <ActionButton
          variant="danger"
          fullWidth
          isPending={isPending}
          isDisabled={!canConfirm}
          onClick={onConfirm}
        >
          {confirm}
        </ActionButton>
      </Dialog.Footer>
    </Dialog.Content>
  </Dialog.Root>
);
