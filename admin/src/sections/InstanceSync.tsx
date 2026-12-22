import { Flex, Typography } from '@strapi/design-system';
import { ActionButton } from '#admin/components/ActionButton';
import { ArrowsCounterClockwise } from '@strapi/icons';
import type { ContentType } from '#admin/api/types';
import { StatusLine } from '#admin/components/StatusLine';
import type { useInstanceSync } from '#admin/hooks/useSync';

interface InstanceSyncProps {
  type: ContentType;
  sync: ReturnType<typeof useInstanceSync>;
  /** False while ReBAC is on for this type on screen only. */
  isReady: boolean;
}

export const InstanceSync = ({ type, sync, isReady }: InstanceSyncProps) => (
  <Flex justifyContent="space-between" alignItems="flex-start" gap={6} wrap="wrap">
    <Flex direction="column" alignItems="stretch" gap={1} flex="1 1 24rem">
      <Typography tag="h4" fontWeight="bold" textColor="neutral800">
        Sync existing entries
      </Typography>
      <Typography variant="pi" textColor="neutral600">
        Create a resource instance in Permit for each existing entry of {type.displayName}. New and
        deleted entries are synced automatically while the type is protected and ReBAC is on.
      </Typography>
      <StatusLine
        outcome={sync.outcome}
        pending={
          (sync.isPending && 'Syncing the entries. Stay on this page to see the result.') ||
          (!isReady && 'Save the ReBAC settings first.')
        }
      />
    </Flex>
    <ActionButton
      shrink={0}
      variant="secondary"
      startIcon={<ArrowsCounterClockwise />}
      isPending={sync.isPending}
      isDisabled={!isReady}
      onClick={() => void sync.run()}
    >
      Sync Instances
    </ActionButton>
  </Flex>
);
