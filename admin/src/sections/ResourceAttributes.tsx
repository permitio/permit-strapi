import type { ContentType, ResourceMappings } from '#admin/api/types';
import { Flex, Typography } from '@strapi/design-system';
import { namesFingerprint, withName } from '#admin/model/mappings';
import type { Editable } from '#admin/hooks/useEditable';
import { FieldCheckboxes } from '#admin/components/FieldCheckboxes';
import { LoadStatus } from '#admin/components/LoadStatus';
import type { Protection } from '#admin/hooks/useProtectedTypes';
import { SaveRow } from '#admin/components/SaveRow';
import { useContentTypeFields } from '#admin/hooks/useResourceAttributes';

interface TypeFieldsProps {
  type: ContentType;
  selected: string[];
  onChange: (name: string, isSelected: boolean) => void;
}

const TypeFields = ({ type, selected, onChange }: TypeFieldsProps) => {
  const { state, reload } = useContentTypeFields(type.uid);
  return (
    <Flex direction="column" alignItems="stretch" gap={2}>
      <Typography tag="h4" fontWeight="bold" textColor="neutral800">
        {type.displayName}
      </Typography>
      {state.status !== 'ready' && (
        <LoadStatus
          state={state}
          loading={`Loading the fields of ${type.displayName}.`}
          onRetry={() => void reload()}
        />
      )}
      {state.status === 'ready' && state.data.length === 0 && (
        <Typography textColor="neutral600">This type has no fields that can be sent.</Typography>
      )}
      {state.status === 'ready' && state.data.length > 0 && (
        <FieldCheckboxes
          label={`Attributes of ${type.displayName}`}
          fields={state.data}
          selected={selected}
          onChange={onChange}
        />
      )}
    </Flex>
  );
};

interface ResourceAttributesProps {
  mappings: Editable<ResourceMappings>;
  protection: Protection;
}

export const ResourceAttributes = ({ mappings, protection }: ResourceAttributesProps) => {
  if (mappings.status !== 'ready') {
    return (
      <LoadStatus
        state={mappings}
        loading="Loading the resource attributes."
        onRetry={() => mappings.status === 'error' && mappings.retry()}
      />
    );
  }
  const { value, savedValue, edit, save } = mappings;
  const isEdited = (uid: string) =>
    namesFingerprint(value[uid] ?? []) !== namesFingerprint(savedValue[uid] ?? []);
  // A type with unsaved edits stays on screen even when its protection was turned off meanwhile.
  const types = protection.contentTypes.filter(
    ({ uid }) => !protection.excluded.includes(uid) || isEdited(uid),
  );
  if (types.length === 0) {
    return (
      <Typography textColor="neutral600">
        No content type is protected. Protect one above and save.
      </Typography>
    );
  }
  return (
    <Flex direction="column" alignItems="stretch" gap={5}>
      {types.map((type) => (
        <TypeFields
          key={type.uid}
          type={type}
          selected={value[type.uid] ?? []}
          onChange={(name, isSelected) =>
            edit((now) => ({
              ...now,
              [type.uid]: withName(now[type.uid] ?? [], name, isSelected),
            }))
          }
        />
      ))}
      <SaveRow
        label="Save Resource Attributes"
        pending="Saving the resource attributes."
        setting={mappings}
        onSave={() => void save()}
      />
    </Flex>
  );
};
