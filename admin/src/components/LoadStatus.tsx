import { Button, Flex, Loader, Typography } from '@strapi/design-system';
import { ArrowClockwise } from '@strapi/icons';

interface LoadStatusProps {
  state: { status: 'loading' } | { status: 'error'; message: string };
  /** What is loading, for screen readers. */
  loading: string;
  onRetry: () => void;
}

/** Stands in for content that is still loading or could not be loaded. */
export const LoadStatus = ({ state, loading, onRetry }: LoadStatusProps) =>
  state.status === 'loading' ? (
    <Loader small>{loading}</Loader>
  ) : (
    <Flex role="alert" gap={4} wrap="wrap">
      <Typography textColor="danger600">{state.message}</Typography>
      <Button
        variant="tertiary"
        size="S"
        startIcon={<ArrowClockwise />}
        onClick={(event) => {
          // This button goes away while loading, and the focus must not go with it.
          event.currentTarget.closest('section')?.focus();
          onRetry();
        }}
      >
        Try again
      </Button>
    </Flex>
  );
