import {
  creatorRoleError,
  rebacFingerprint,
  rebacSettings,
  typesWithInvalidCreatorRole,
} from '#admin/model/rebac';
import { Accordion, Typography } from '@strapi/design-system';
import { useEffect, useState } from 'react';
import { ActionButton } from '#admin/components/ActionButton';
import { Check } from '@strapi/icons';
import { LoadStatus } from '#admin/components/LoadStatus';
import type { Protection } from '#admin/hooks/useProtectedTypes';
import { RebacType } from '#admin/sections/RebacType';
import type { ActiveConnection, RebacSettings } from '#admin/api/types';
import { Section } from '#admin/components/Section';
import { StatusLine } from '#admin/components/StatusLine';
import { styled } from 'styled-components';
import { useRebacConfig } from '#admin/hooks/useRebac';

/** Without a protected type the list is empty, and only its border would show. */
const TypeList = styled(Accordion.Root)`
  &:empty {
    display: none;
  }
`;

const TITLE = 'ReBAC Configuration';
const DESCRIPTION =
  'Control access to single entries: give users a role on one article instead of on all of them. Permit then filters lists of the type entry by entry, so a page can hold fewer entries than asked for and the response has no total.';

interface RebacSectionProps {
  protection: Protection;
  connection: ActiveConnection;
}

export const RebacSection = ({ protection, connection }: RebacSectionProps) => {
  const collectionTypes = protection.contentTypes.filter(({ kind }) => kind === 'collectionType');
  const rebac = useRebacConfig();
  const [openType, setOpenType] = useState('');
  const [showErrors, setShowErrors] = useState(false);

  const invalidTypes =
    rebac.status === 'ready' ? typesWithInvalidCreatorRole(rebac.value, collectionTypes) : [];
  const hasErrors = invalidTypes.length > 0;
  useEffect(() => {
    if (!hasErrors) setShowErrors(false);
  }, [hasErrors]);

  if (rebac.status !== 'ready') {
    return (
      <Section title={TITLE} description={DESCRIPTION}>
        <LoadStatus
          state={rebac}
          loading="Loading the ReBAC settings."
          onRetry={() => rebac.status === 'error' && rebac.retry()}
        />
      </Section>
    );
  }

  const { value, savedValue, isDirty, isSaving, outcome, edit, save } = rebac;
  const change = (uid: string, settings: Partial<RebacSettings>) =>
    edit((now) => ({ ...now, [uid]: { ...rebacSettings(now, uid), ...settings } }));

  const submit = () => {
    const [firstInvalid] = invalidTypes;
    if (!firstInvalid) {
      void save();
      return;
    }
    setShowErrors(true);
    setOpenType(firstInvalid.uid);
  };

  const isProtected = (uid: string) => !protection.excluded.includes(uid);
  // Edits stay on screen when the protection is turned off meanwhile, or nobody could correct them.
  const isEdited = (uid: string) =>
    rebacFingerprint({ [uid]: rebacSettings(value, uid) }) !==
    rebacFingerprint({ [uid]: rebacSettings(savedValue, uid) });
  const validation = {
    kind: 'danger' as const,
    message: `Not saved. Correct the creator role of ${invalidTypes
      .map(({ displayName }) => displayName)
      .join(', ')}.`,
  };

  return (
    <Section
      title={TITLE}
      description={DESCRIPTION}
      status={
        <StatusLine
          outcome={showErrors && hasErrors ? validation : outcome}
          isDirty={isDirty}
          pending={isSaving && 'Saving the ReBAC settings.'}
        />
      }
      action={
        <ActionButton startIcon={<Check />} isPending={isSaving} onClick={submit}>
          Save ReBAC settings
        </ActionButton>
      }
    >
      {!collectionTypes.some(({ uid }) => isProtected(uid)) && (
        <Typography textColor="neutral600">
          No collection type is protected. Protect one above and save.
        </Typography>
      )}
      <TypeList value={openType} onValueChange={setOpenType}>
        {collectionTypes.map((type) => {
          const settings = rebacSettings(value, type.uid);
          return (
            <RebacType
              key={type.uid}
              type={type}
              connection={connection}
              settings={settings}
              isSaved={rebacSettings(savedValue, type.uid).enabled}
              isListed={isProtected(type.uid) || isEdited(type.uid)}
              isOpen={openType === type.uid}
              creatorRoleError={showErrors ? creatorRoleError(settings) : null}
              onChange={(changes) => change(type.uid, changes)}
            />
          );
        })}
      </TypeList>
    </Section>
  );
};
