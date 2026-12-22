import { Flex, Typography } from '@strapi/design-system';
import type { Editable } from '#admin/hooks/useEditable';
import { FieldCheckboxes } from '#admin/components/FieldCheckboxes';
import { LoadStatus } from '#admin/components/LoadStatus';
import { SaveRow } from '#admin/components/SaveRow';
import type { UserAttributes as Attributes } from '#admin/hooks/useUserAttributes';
import { withName } from '#admin/model/mappings';

export const UserAttributes = ({ attributes }: { attributes: Editable<Attributes> }) => {
  if (attributes.status !== 'ready') {
    return (
      <LoadStatus
        state={attributes}
        loading="Loading the user attributes."
        onRetry={() => attributes.status === 'error' && attributes.retry()}
      />
    );
  }
  const { value, edit, save } = attributes;
  if (value.fields.length === 0) {
    return (
      <Typography textColor="neutral600">
        The User content type has no fields that can be sent.
      </Typography>
    );
  }
  return (
    <Flex direction="column" alignItems="stretch" gap={5}>
      <FieldCheckboxes
        label="User attributes"
        fields={value.fields}
        selected={value.mapped}
        onChange={(name, isSelected) =>
          edit((now) => ({ ...now, mapped: withName(now.mapped, name, isSelected) }))
        }
      />
      <SaveRow
        label="Save User Attributes"
        pending="Saving the user attributes."
        setting={attributes}
        onSave={() => void save()}
      />
    </Flex>
  );
};
