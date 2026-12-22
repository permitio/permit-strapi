import { Field, Flex, Link, TextInput } from '@strapi/design-system';
import { CLOUD_PDP_URL } from '#admin/model/pdp';
import type { ConnectionForm } from '#admin/hooks/useConnectionForm';

const PDP_CAPABILITIES = 'https://docs.permit.io/concepts/pdp/cloud-pdp-capabilities';

export const ConnectionFields = ({ form }: { form: ConnectionForm }) => (
  <Flex direction="column" alignItems="stretch" gap={5}>
    <Field.Root
      name="apiKey"
      required
      error={form.errors.apiKey ?? false}
      hint="The API key of one Permit environment, not of a project or an organization."
    >
      <Field.Label>API key</Field.Label>
      <TextInput
        type="password"
        autoComplete="new-password"
        placeholder="permit_key_..."
        value={form.apiKey}
        onChange={(event) => form.setApiKey(event.target.value)}
      />
      <Field.Hint />
      <Field.Error />
    </Field.Root>
    <Flex direction="column" alignItems="flex-start" gap={2}>
      <Field.Root
        name="pdpUrl"
        width="100%"
        error={form.errors.pdpUrl ?? false}
        hint="The policy decision point (PDP) that answers the checks. Permit's Cloud PDP supports roles (RBAC) and relationships (ReBAC). Attributes (ABAC) need a PDP that you run yourself."
      >
        <Field.Label>PDP URL</Field.Label>
        <TextInput
          type="url"
          placeholder={CLOUD_PDP_URL}
          value={form.pdpUrl}
          onChange={(event) => form.setPdpUrl(event.target.value)}
        />
        <Field.Hint />
        <Field.Error />
      </Field.Root>
      <Link href={PDP_CAPABILITIES} isExternal>
        Compare the Cloud PDP with your own
      </Link>
    </Flex>
  </Flex>
);
