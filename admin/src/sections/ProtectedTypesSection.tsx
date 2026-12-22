import { Box, Dialog, Divider, Typography } from '@strapi/design-system';
import { newlyExcluded, type Protection, setProtected } from '#admin/hooks/useProtectedTypes';
import { useRef, useState } from 'react';
import { ActionButton } from '#admin/components/ActionButton';
import { Check } from '@strapi/icons';
import { ConfirmDialog } from '#admin/components/ConfirmDialog';
import type { Editable } from '#admin/hooks/useEditable';
import { LabeledSwitch } from '#admin/components/LabeledSwitch';
import { LoadStatus } from '#admin/components/LoadStatus';
import { Section } from '#admin/components/Section';
import { StatusLine } from '#admin/components/StatusLine';
import { TypeSummary } from '#admin/components/TypeSummary';

const TITLE = 'Protected Resources';
const DESCRIPTION =
  "Permit checks requests for protected content types. For the others, only Strapi's own permissions apply. Turning protection off keeps the type's resource and policies in Permit.";

export const ProtectedTypesSection = ({ protection }: { protection: Editable<Protection> }) => {
  const [isConfirming, setIsConfirming] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);

  if (protection.status !== 'ready') {
    return (
      <Section title={TITLE} description={DESCRIPTION}>
        <LoadStatus
          state={protection}
          loading="Loading the content types."
          onRetry={() => protection.status === 'error' && protection.retry()}
        />
      </Section>
    );
  }

  const { value, savedValue, isDirty, isSaving, outcome, edit, save } = protection;
  const losingProtection = newlyExcluded(value, savedValue);

  return (
    <Section
      title={TITLE}
      description={DESCRIPTION}
      status={
        <StatusLine
          outcome={outcome}
          isDirty={isDirty}
          pending={isSaving && 'Saving the protected resources.'}
        />
      }
      action={
        value.contentTypes.length > 0 && (
          <ActionButton
            ref={saveButton}
            startIcon={<Check />}
            isPending={isSaving}
            onClick={() => (losingProtection.length > 0 ? setIsConfirming(true) : void save())}
          >
            Save protected resources
          </ActionButton>
        )
      }
    >
      {value.contentTypes.length === 0 ? (
        <Typography textColor="neutral600">
          There are no content types yet. Create one in the Content-Type Builder.
        </Typography>
      ) : (
        <ul>
          {value.contentTypes.map((type, index) => (
            <li key={type.uid}>
              {index > 0 && <Divider />}
              <Box paddingTop={4} paddingBottom={4}>
                <LabeledSwitch
                  label={type.displayName}
                  description={<TypeSummary type={type} />}
                  onLabel="Protected"
                  offLabel="Not protected"
                  checked={!value.excluded.includes(type.uid)}
                  onChange={(checked) => edit((now) => setProtected(now, type.uid, checked))}
                />
              </Box>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        isOpen={isConfirming}
        onOpenChange={setIsConfirming}
        title="Stop checking these types?"
        confirm="Turn protection off"
        returnFocusTo={saveButton}
        onConfirm={() => {
          setIsConfirming(false);
          void save();
        }}
      >
        <Dialog.Description>
          Permit will no longer check requests for{' '}
          <strong>{losingProtection.map(({ displayName }) => displayName).join(', ')}</strong>. Only
          Strapi's own permissions will apply.
        </Dialog.Description>
      </ConfirmDialog>
    </Section>
  );
};
