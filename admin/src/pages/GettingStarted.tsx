import { Box, Flex, Link, Typography } from '@strapi/design-system';
import { Layouts, Page } from '@strapi/strapi/admin';
import { ActionButton } from '#admin/components/ActionButton';
import { CLOUD_PDP_URL } from '#admin/model/pdp';
import { Check } from '@strapi/icons';
import type { ConnectAction } from '#admin/hooks/useConnection';
import { ConnectionFields } from '#admin/components/ConnectionFields';
import { Section } from '#admin/components/Section';
import { StatusLine } from '#admin/components/StatusLine';
import { useConnectionForm } from '#admin/hooks/useConnectionForm';
import { useFocusInvalid } from '#admin/hooks/useFocusInvalid';
import { useReportUnsaved } from '#admin/hooks/useUnsavedChanges';

interface Step {
  title: string;
  text: string;
  link?: { href: string; label: string };
}

const steps: Step[] = [
  {
    title: 'Choose a Permit environment',
    text: 'Sign in to Permit or create an account. Start with an environment for testing: the plugin adds resources, roles and users to the one you connect.',
    link: { href: 'https://app.permit.io', label: 'Open Permit' },
  },
  {
    title: 'Connect it',
    text: "Copy the environment's API key and enter it below. The plugin then creates a resource in Permit for each content type and a role for each Strapi role except Public.",
    link: {
      href: 'https://docs.permit.io/overview/get-api-key',
      label: 'Where to find the API key',
    },
  },
  {
    title: 'Grant permissions in Permit',
    text: 'Content types are protected until you turn that off. Signed-in users are denied until you grant their role permissions in Permit. Then use Sync All Users for the users you already have.',
    link: {
      href: 'https://docs.permit.io/how-to/build-policies/rbac/building-rbac-policy',
      label: 'How to build a policy',
    },
  },
];

const StepList = () => (
  <Flex tag="ol" direction="column" alignItems="stretch" gap={5}>
    {steps.map(({ title, text, link }, index) => (
      <Flex key={title} tag="li" gap={4} alignItems="flex-start">
        <Flex
          aria-hidden
          justifyContent="center"
          shrink={0}
          width="2.8rem"
          height="2.8rem"
          borderRadius="50%"
          background="primary100"
        >
          <Typography fontWeight="bold" textColor="primary600">
            {index + 1}
          </Typography>
        </Flex>
        <Flex direction="column" alignItems="flex-start" gap={1}>
          <Typography tag="h3" fontWeight="bold" textColor="neutral800">
            {title}
          </Typography>
          <Typography tag="p" textColor="neutral600">
            {text}
          </Typography>
          {link && (
            <Link href={link.href} isExternal>
              {link.label}
            </Link>
          )}
        </Flex>
      </Flex>
    ))}
  </Flex>
);

/** Shown until the plugin is connected to Permit. */
const GettingStarted = ({ connect }: { connect: ConnectAction }) => {
  const form = useConnectionForm(CLOUD_PDP_URL);
  const { container, focusInvalid } = useFocusInvalid<HTMLFormElement>();
  useReportUnsaved(form.isDirty);

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    const input = form.validate();
    if (input) void connect.run(input);
    else focusInvalid();
  };

  return (
    <Page.Main>
      <Layouts.Header
        id="main-content-title"
        title="Permit.io"
        subtitle="Decide in Permit what your signed-in API users can do with your content."
      />
      <Layouts.Content>
        <Flex direction="column" alignItems="stretch" gap={6} maxWidth="80rem">
          <Section
            title="Get started"
            description="Until you connect, Strapi alone decides who can access your content."
          >
            <StepList />
          </Section>
          <Section
            title="Connect to Permit"
            description="The plugin checks the key and the PDP before it saves them."
          >
            <form ref={container} onSubmit={submit} noValidate>
              <ConnectionFields form={form} />
              <Flex
                justifyContent="space-between"
                alignItems="flex-start"
                gap={4}
                paddingTop={6}
                wrap="wrap"
              >
                <Box flex="1 1 24rem">
                  <StatusLine
                    outcome={connect.outcome}
                    pending={connect.isPending && 'Connecting and syncing content types and roles.'}
                  />
                </Box>
                <ActionButton
                  type="submit"
                  size="L"
                  startIcon={<Check />}
                  isPending={connect.isPending}
                >
                  Connect to Permit.io
                </ActionButton>
              </Flex>
            </form>
          </Section>
        </Flex>
      </Layouts.Content>
    </Page.Main>
  );
};

export { GettingStarted };
