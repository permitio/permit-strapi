import { Accordion, Alert, Box, Flex, Link, Typography } from '@strapi/design-system';
import type { Protection } from '#admin/hooks/useProtectedTypes';
import { ResourceAttributes } from '#admin/sections/ResourceAttributes';
import { Section } from '#admin/components/Section';
import { UserAttributes } from '#admin/sections/UserAttributes';
import { isCloudPdp } from '#admin/model/pdp';
import { useResourceAttributes } from '#admin/hooks/useResourceAttributes';
import { useUserAttributes } from '#admin/hooks/useUserAttributes';

const CloudPdpWarning = () => (
  <Alert variant="warning" title="The Cloud PDP doesn't use these attributes.">
    Attribute-based policies (ABAC) need a PDP that you run yourself. Enter its URL under
    Connection.{' '}
    <Link href="https://docs.permit.io/overview/run-pdp" isExternal>
      How to run your own PDP
    </Link>
  </Alert>
);

interface AttributesSectionProps {
  protection: Protection;
  pdpUrl: string;
}

export const AttributesSection = ({ protection, pdpUrl }: AttributesSectionProps) => {
  const user = useUserAttributes();
  const resources = useResourceAttributes();
  const hasMappings =
    (user.status === 'ready' && user.value.mapped.length > 0) ||
    (resources.status === 'ready' &&
      Object.values(resources.value).some((fields) => fields.length > 0));

  return (
    <Section
      title="ABAC Attribute Mapping"
      description={
        <>
          Choose the fields that Permit gets as attributes, for policies such as “editors can update
          articles of their own region”. A relation is sent as the numeric ID of the related entry:{' '}
          <code>company</code> becomes <code>companyId</code>, or <code>companyIds</code> if there
          can be several. With draft and publish, an entry's published version gets a new ID each
          time.
        </>
      }
    >
      <Flex direction="column" alignItems="stretch" gap={4}>
        {hasMappings && isCloudPdp(pdpUrl) && <CloudPdpWarning />}
        <Accordion.Root>
          <Accordion.Item value="user">
            <Accordion.Header>
              <Accordion.Trigger>User Attributes</Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content>
              <Box padding={4}>
                <UserAttributes attributes={user} />
              </Box>
            </Accordion.Content>
          </Accordion.Item>
          <Accordion.Item value="resources">
            <Accordion.Header>
              <Accordion.Trigger>Resource Attributes</Accordion.Trigger>
            </Accordion.Header>
            <Accordion.Content>
              <Box padding={4}>
                <ResourceAttributes mappings={resources} protection={protection} />
              </Box>
            </Accordion.Content>
          </Accordion.Item>
        </Accordion.Root>
        <Typography variant="pi" textColor="neutral600">
          Permit filters lists of a type with mapped fields entry by entry. A page can then hold
          fewer entries than asked for, and the response has no total.
        </Typography>
      </Flex>
    </Section>
  );
};
