import { Accordion, Badge, Box, Divider, Flex } from '@strapi/design-system';
import type { ActiveConnection, ContentType, RebacSettings } from '#admin/api/types';
import { CreatorRole } from '#admin/sections/CreatorRole';
import { InstanceRoles } from '#admin/sections/InstanceRoles';
import { InstanceSync } from '#admin/sections/InstanceSync';
import { LabeledSwitch } from '#admin/components/LabeledSwitch';
import { TypeSummary } from '#admin/components/TypeSummary';
import { useInstanceRoles } from '#admin/hooks/useRebac';
import { useInstanceSync } from '#admin/hooks/useSync';

interface RebacTypeProps {
  type: ContentType;
  connection: ActiveConnection;
  settings: RebacSettings;
  /** Whether ReBAC is on in the saved settings, not only on screen. */
  isSaved: boolean;
  /** Whether the type is protected or has unsaved ReBAC settings. */
  isListed: boolean;
  isOpen: boolean;
  creatorRoleError: string | null;
  onChange: (changes: Partial<RebacSettings>) => void;
}

/**
 * The ReBAC settings of one collection type.
 *
 * The roles and the sync are held here, outside the panel: closing the panel removes its content
 * from the page, and unsaved roles and a running sync must survive that.
 */
export const RebacType = ({
  type,
  connection,
  settings,
  isSaved,
  isListed,
  isOpen,
  creatorRoleError,
  onChange,
}: RebacTypeProps) => {
  const roles = useInstanceRoles(type.uid, isOpen && settings.enabled);
  const sync = useInstanceSync(type.uid, connection);
  const hasEditedRoles = roles.status === 'ready' && roles.isDirty;

  if (!isListed && !hasEditedRoles) return null;
  return (
    <Accordion.Item value={type.uid}>
      <Accordion.Header>
        <Accordion.Trigger>{type.displayName}</Accordion.Trigger>
        <Accordion.Actions>
          <Badge
            variant={settings.enabled ? 'success' : 'neutral'}
            shrink={0}
            style={{ whiteSpace: 'nowrap' }}
          >
            {settings.enabled ? 'ReBAC on' : 'ReBAC off'}
          </Badge>
        </Accordion.Actions>
      </Accordion.Header>
      <Accordion.Content>
        <Box padding={5}>
          <Flex direction="column" alignItems="stretch" gap={5}>
            <LabeledSwitch
              label={`ReBAC for ${type.displayName}`}
              description={<TypeSummary type={type} />}
              onLabel="On"
              offLabel="Off"
              checked={settings.enabled}
              onChange={(enabled) => onChange({ enabled })}
            />
            {settings.enabled && (
              <>
                <Divider />
                <CreatorRole
                  type={type}
                  settings={settings}
                  error={creatorRoleError}
                  savedRoles={roles.status === 'ready' ? roles.savedValue : null}
                  onChange={onChange}
                />
                <Divider />
                <InstanceRoles type={type} roles={roles} />
                <Divider />
                <InstanceSync type={type} sync={sync} isReady={isSaved} />
              </>
            )}
          </Flex>
        </Box>
      </Accordion.Content>
    </Accordion.Item>
  );
};
