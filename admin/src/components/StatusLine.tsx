import { CheckCircle, Information, WarningCircle } from '@strapi/icons';
import { Flex, Typography } from '@strapi/design-system';
import type { Outcome } from '#admin/api/messages';

interface StatusLineProps {
  outcome: Outcome | null;
  isDirty?: boolean;
  /** Shown while a request runs. */
  pending?: string | false;
}

const icons = {
  success: <CheckCircle fill="success600" aria-hidden />,
  warning: <WarningCircle fill="warning600" aria-hidden />,
  danger: <WarningCircle fill="danger600" aria-hidden />,
  info: <Information fill="neutral600" aria-hidden />,
};

function currentStatus({ outcome, isDirty, pending }: StatusLineProps) {
  if (pending) return { kind: 'info' as const, message: pending };
  if (outcome) return outcome;
  return isDirty ? { kind: 'info' as const, message: 'Unsaved changes' } : null;
}

/**
 * Says how the last request ended, or that there is something to save.
 *
 * The live region is always in the page. Screen readers only announce changes inside a region
 * that was there before.
 */
export const StatusLine = (props: StatusLineProps) => {
  const status = currentStatus(props);
  return (
    <Flex role="status" gap={2} alignItems="flex-start">
      {status && (
        <>
          <Flex shrink={0} paddingTop="2px">
            {icons[status.kind]}
          </Flex>
          <Typography textColor="neutral800">{status.message}</Typography>
        </>
      )}
    </Flex>
  );
};
