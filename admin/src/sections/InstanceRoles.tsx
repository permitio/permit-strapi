import { Box, Button, Flex, Typography } from '@strapi/design-system';
import { roleErrors, type RoleRow } from '#admin/model/rebac';
import { useRef, useState } from 'react';
import type { ContentType } from '#admin/api/types';
import type { Editable } from '#admin/hooks/useEditable';
import { InstanceRoleRow } from '#admin/sections/InstanceRoleRow';
import { LoadStatus } from '#admin/components/LoadStatus';
import { Plus } from '@strapi/icons';
import { SaveRow } from '#admin/components/SaveRow';
import { newRoleRow } from '#admin/hooks/useRebac';
import { useFocusInvalid } from '#admin/hooks/useFocusInvalid';

const RoleEditor = ({ roles }: { roles: Extract<Editable<RoleRow[]>, { status: 'ready' }> }) => {
  const { value, savedValue, edit, save } = roles;
  const [showErrors, setShowErrors] = useState(false);
  const { container, focusInvalid } = useFocusInvalid<HTMLDivElement>();
  const addButton = useRef<HTMLButtonElement>(null);
  const errors = roleErrors(value);

  const submit = () => {
    const isInvalid = Object.keys(errors).length > 0;
    setShowErrors(isInvalid);
    if (isInvalid) focusInvalid();
    else void save();
  };

  return (
    <Flex ref={container} direction="column" alignItems="stretch" gap={4}>
      {value.length > 0 && (
        <Flex tag="ul" direction="column" alignItems="stretch" gap={3}>
          {value.map((role, index) => (
            <InstanceRoleRow
              key={role.id}
              role={role}
              position={index + 1}
              isSaved={savedValue.some(({ id }) => id === role.id)}
              errors={(showErrors && errors[role.id]) || {}}
              onChange={(changes) =>
                edit((rows) =>
                  rows.map((row) => (row.id === role.id ? { ...row, ...changes } : row)),
                )
              }
              onRemove={() => edit((rows) => rows.filter(({ id }) => id !== role.id))}
              focusAfterRemove={addButton}
            />
          ))}
        </Flex>
      )}
      <Box>
        <Button
          ref={addButton}
          variant="tertiary"
          startIcon={<Plus />}
          onClick={() => edit((rows) => [...rows, newRoleRow()])}
        >
          Add role
        </Button>
      </Box>
      <SaveRow
        label="Save roles"
        pending="Saving the instance roles."
        setting={roles}
        onSave={submit}
      />
    </Flex>
  );
};

interface InstanceRolesProps {
  type: ContentType;
  roles: Editable<RoleRow[]>;
}

export const InstanceRoles = ({ type, roles }: InstanceRolesProps) => (
  <Flex direction="column" alignItems="stretch" gap={4}>
    <Flex direction="column" alignItems="flex-start" gap={1}>
      <Typography tag="h4" fontWeight="bold" textColor="neutral800">
        Instance roles
      </Typography>
      <Typography variant="pi" textColor="neutral600">
        Roles that a user can have on one entry of {type.displayName}, such as owner, editor or
        viewer. Choose what each role allows in Permit. Removing a role here, or changing its key,
        doesn't delete the old role in Permit.
      </Typography>
    </Flex>
    {roles.status === 'ready' ? (
      <RoleEditor roles={roles} />
    ) : (
      <LoadStatus
        state={roles}
        loading="Loading the instance roles."
        onRetry={() => roles.status === 'error' && roles.retry()}
      />
    )}
  </Flex>
);
