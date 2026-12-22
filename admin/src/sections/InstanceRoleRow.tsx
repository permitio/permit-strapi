import { Box, Button, Dialog, Field, Flex, TextInput } from '@strapi/design-system';
import type { InstanceRole } from '#admin/api/types';
import type { RoleErrors, RoleRow } from '#admin/model/rebac';
import { ConfirmDialog } from '#admin/components/ConfirmDialog';
import { Trash } from '@strapi/icons';
import { useRef, useState } from 'react';

interface InstanceRoleRowProps {
  role: RoleRow;
  position: number;
  /** Removing a role that was never saved needs no question. */
  isSaved: boolean;
  errors: RoleErrors;
  onChange: (changes: Partial<InstanceRole>) => void;
  onRemove: () => void;
  focusAfterRemove: React.RefObject<HTMLElement>;
}

export const InstanceRoleRow = ({
  role,
  position,
  isSaved,
  errors,
  onChange,
  onRemove,
  focusAfterRemove,
}: InstanceRoleRowProps) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const returnFocusTo = useRef<HTMLElement | null>(null);
  const name = role.name.trim() || role.key.trim() || `role ${position}`;

  const remove = () => {
    onRemove();
    returnFocusTo.current = focusAfterRemove.current;
    focusAfterRemove.current?.focus();
  };
  const button = (
    <Button
      variant="danger-light"
      startIcon={<Trash />}
      aria-label={`Remove ${name}`}
      {...(isSaved ? {} : { onClick: remove })}
    >
      Remove
    </Button>
  );

  return (
    <Flex tag="li" gap={3} alignItems="flex-start" wrap="wrap">
      <Field.Root name={`${role.id}-key`} flex="1 1 16rem" required error={errors.key ?? false}>
        <Field.Label>Key</Field.Label>
        <TextInput
          placeholder="owner"
          value={role.key}
          onChange={(event) => onChange({ key: event.target.value })}
        />
        <Field.Error />
      </Field.Root>
      <Field.Root name={`${role.id}-name`} flex="1 1 16rem" required error={errors.name ?? false}>
        <Field.Label>Name</Field.Label>
        <TextInput
          placeholder="Owner"
          value={role.name}
          onChange={(event) => onChange({ name: event.target.value })}
        />
        <Field.Error />
      </Field.Root>
      <Box paddingTop="2.2rem">
        {isSaved ? (
          <ConfirmDialog
            isOpen={isConfirming}
            onOpenChange={setIsConfirming}
            trigger={button}
            title={`Remove ${name}?`}
            confirm="Remove"
            returnFocusTo={returnFocusTo}
            onConfirm={remove}
          >
            <Dialog.Description>
              This takes effect when you save the roles. The role and its assignments stay in Permit
              until you delete them there.
            </Dialog.Description>
          </ConfirmDialog>
        ) : (
          button
        )}
      </Box>
    </Flex>
  );
};
