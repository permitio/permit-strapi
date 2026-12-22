import { Box, Divider, Flex, Typography } from '@strapi/design-system';
import { styled } from 'styled-components';
import { useId } from 'react';

interface SectionProps {
  title: string;
  description: React.ReactNode;
  action?: React.ReactNode;
  /** Shown under the description, usually a `StatusLine`. */
  status?: React.ReactNode;
  children?: React.ReactNode;
}

/** Keeps what gets the focus out from under Strapi's header, which stays on top when scrolling. */
const Card = styled(Box)`
  & :is(a, button, input) {
    scroll-margin-top: 10rem;
  }
`;

/** A card with a heading. Every part of the settings page is one of these. */
export const Section = ({ title, description, action, status, children }: SectionProps) => {
  const id = useId();
  return (
    <Card
      tag="section"
      aria-labelledby={id}
      tabIndex={-1}
      background="neutral0"
      shadow="tableShadow"
      hasRadius
      padding={6}
    >
      <Flex justifyContent="space-between" alignItems="flex-start" gap={6} wrap="wrap">
        <Flex direction="column" alignItems="stretch" gap={2} flex="1 1 24rem" maxWidth="80rem">
          <Typography id={id} variant="delta" tag="h2">
            {title}
          </Typography>
          <Typography tag="div" textColor="neutral600">
            {description}
          </Typography>
          {status}
        </Flex>
        {action}
      </Flex>
      {children && (
        <>
          <Box paddingTop={4} paddingBottom={4}>
            <Divider />
          </Box>
          {children}
        </>
      )}
    </Card>
  );
};
