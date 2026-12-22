import { Box, Flex } from '@strapi/design-system';
import { ActionButton } from '#admin/components/ActionButton';
import { Check } from '@strapi/icons';
import type { Outcome } from '#admin/api/messages';
import { StatusLine } from '#admin/components/StatusLine';

interface SaveRowProps {
  label: string;
  pending: string;
  setting: { isDirty: boolean; isSaving: boolean; outcome: Outcome | null };
  onSave: () => void;
}

/** The save button of a setting inside a section, with its status next to it. */
export const SaveRow = ({ label, pending, setting, onSave }: SaveRowProps) => (
  <Flex gap={4} wrap="wrap">
    <Box shrink={0}>
      <ActionButton
        variant="secondary"
        startIcon={<Check />}
        isPending={setting.isSaving}
        onClick={onSave}
      >
        {label}
      </ActionButton>
    </Box>
    <StatusLine
      outcome={setting.outcome}
      isDirty={setting.isDirty}
      pending={setting.isSaving && pending}
    />
  </Flex>
);
