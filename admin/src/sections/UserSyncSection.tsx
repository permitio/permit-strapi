import { ActionButton } from '#admin/components/ActionButton';
import type { ActiveConnection } from '#admin/api/types';
import { ArrowsCounterClockwise } from '@strapi/icons';
import { Section } from '#admin/components/Section';
import { StatusLine } from '#admin/components/StatusLine';
import { useUserSync } from '#admin/hooks/useSync';

export const UserSyncSection = ({ connection }: { connection: ActiveConnection }) => {
  const { run, isPending, outcome } = useUserSync(connection);
  return (
    <Section
      title="User Sync"
      description="Send all existing Strapi users to Permit, with their username, email address, role and mapped attributes. Users who are added or changed later are sent automatically."
      status={
        <StatusLine
          outcome={outcome}
          pending={isPending && 'Syncing the users. Stay on this page to see the result.'}
        />
      }
      action={
        <ActionButton
          variant="secondary"
          startIcon={<ArrowsCounterClockwise />}
          isPending={isPending}
          onClick={() => void run()}
        >
          Sync All Users
        </ActionButton>
      }
    />
  );
};
