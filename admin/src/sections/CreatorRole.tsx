import type { ContentType, InstanceRole, RebacSettings } from '#admin/api/types';
import { Field, Flex, TextInput, Typography } from '@strapi/design-system';
import { LabeledSwitch } from '#admin/components/LabeledSwitch';

interface CreatorRoleProps {
  type: ContentType;
  settings: RebacSettings;
  error: string | null;
  /** The saved instance roles, or null until they are loaded. */
  savedRoles: InstanceRole[] | null;
  onChange: (changes: Partial<RebacSettings>) => void;
}

export const CreatorRole = ({ type, settings, error, savedRoles, onChange }: CreatorRoleProps) => {
  const key = settings.creatorRole.trim();
  const isUnknown =
    savedRoles !== null && key !== '' && !savedRoles.some((role) => role.key === key);
  return (
    <Flex direction="column" alignItems="stretch" gap={4}>
      <LabeledSwitch
        label="Assign a role to the creator"
        description={`When a signed-in user creates an entry of ${type.displayName} through the REST API, give that user a role on it.`}
        onLabel="On"
        offLabel="Off"
        checked={settings.assignCreatorRole ?? false}
        onChange={(assignCreatorRole) => onChange({ assignCreatorRole })}
      />
      {settings.assignCreatorRole && (
        <Flex direction="column" alignItems="stretch" gap={2} maxWidth="40rem">
          <Field.Root
            name={`creator-role-${type.uid}`}
            required
            error={error ?? false}
            hint="The key of one of the instance roles below."
          >
            <Field.Label>Creator role key</Field.Label>
            <TextInput
              placeholder="owner"
              value={settings.creatorRole}
              onChange={(event) => onChange({ creatorRole: event.target.value })}
            />
            <Field.Hint />
            <Field.Error />
          </Field.Root>
          {isUnknown && !error && (
            <Typography variant="pi" textColor="neutral800">
              There is no saved instance role “{key}”. Add and save it below, unless Permit already
              has it.
            </Typography>
          )}
        </Flex>
      )}
    </Flex>
  );
};
