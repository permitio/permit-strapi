import { Checkbox, Flex, Typography } from '@strapi/design-system';
import type { FieldInfo } from '#admin/api/types';

interface FieldCheckboxesProps {
  /** Names the group for screen readers. */
  label: string;
  fields: FieldInfo[];
  selected: string[];
  onChange: (name: string, isSelected: boolean) => void;
}

export const FieldCheckboxes = ({ label, fields, selected, onChange }: FieldCheckboxesProps) => (
  <Flex role="group" aria-label={label} gap={5} wrap="wrap">
    {fields.map(({ name, type }) => (
      <Checkbox
        key={name}
        checked={selected.includes(name)}
        onCheckedChange={(checked) => onChange(name, checked === true)}
      >
        {name}{' '}
        <Typography variant="pi" textColor="neutral600">
          ({type})
        </Typography>
      </Checkbox>
    ))}
  </Flex>
);
