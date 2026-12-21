# Permit.io for Strapi

Add [Permit.io](https://permit.io) authorization to a Strapi 5 REST API. The plugin maps Strapi
users, roles and collection types to Permit and checks requests against your policies. You can
start with roles, then use attributes or relationships to control access to individual documents.

[Check a request](#check-a-request) · [Policies](#configure-policies) ·
[Contribute](CONTRIBUTING.md) · [Security](SECURITY.md)

## Install

Start with Strapi 5.67 or later in the 5.x series, **Users & Permissions**, Node.js 22.18
or later and a Permit environment. The admin plugin uses React 18.3 and Strapi's design
system 2.6. In the Strapi application directory, run

```sh
npm install @permitio/permit-strapi
npm run develop
```

> **Keep Strapi permissions restrictive.** Permit adds a second check for specific authenticated
> REST requests. Some requests pass straight through to Strapi.
> [Review the enforcement limits](#enforcement-limits) before enabling access.

1. Start with a dedicated test environment in the [Permit dashboard](https://app.permit.io).
   The plugin updates resources and role assignments in the environment you connect.
2. In the Strapi admin sidebar, open **permit-strapi**. Enter the environment's API key and
   the URL of the Policy Decision Point (PDP). Use the default Cloud PDP for role-based access.
   Use a [self-hosted PDP][pdp] reachable from the Strapi server for attributes or relationships.
3. Select **Connect to Permit.io**. The plugin saves the connection in Strapi's plugin store and
   syncs collection types. Protect access to the admin panel, database and backups.
4. Restart Strapi to sync existing non-public roles. Use **User Sync → Sync All Users** to import
   existing users. Check the results in Permit before relying on the policy.

## Check a request

For a collection named `Article`, enable `find` in Strapi only for the test role. In Permit,
grant that role `find` on `article`. Set `STRAPI_JWT` in your shell to the test user's Strapi
access token. Keep tokens out of source control and shell history.

```sh
printf 'Authorization: Bearer %s\n' "${STRAPI_JWT:?Set STRAPI_JWT first}" |
  curl -i --header @- http://localhost:1337/api/articles
```

Expect a successful response with a `data` array. Remove the Permit grant, wait for policy
propagation and repeat the request. With role-based access and no mapped resource attributes,
a Permit denial returns HTTP 403. Check the decision in Permit to distinguish it from a Strapi
denial. Grant only the permissions your application needs.

| Request | Permit action |
| --- | --- |
| `GET` or `HEAD /api/articles` | `find` |
| `GET` or `HEAD /api/articles/:documentId` | `findOne` |
| `POST /api/articles` | `create` |
| `PUT` or `PATCH /api/articles/:documentId` | `update` |
| `DELETE /api/articles/:documentId` | `delete` |

The middleware derives these actions from the method and path. Strapi must also expose
the corresponding route. A user with ID `7` maps to the Permit user key `strapi-7`.

## Configure policies

**Roles (RBAC).** Configure permissions for the synced roles in Permit. Strapi lifecycle hooks
sync user and role changes. When syncing a user with a non-public role, the plugin replaces the
user's role assignments in the `default` tenant with their Strapi role. User sync includes the
email address, username, Strapi ID and selected attributes.

**Attributes (ABAC).** Under **ABAC Attribute Mapping**, choose the user and resource fields
your policy needs and save. A populated single relation such as `company` supplies `companyId`.
Use the mapped names in your [Permit policies][docs]. For lists with mapped resource attributes,
Strapi fetches a page first. The plugin checks the returned documents in bulk and removes denied
items. A page can therefore be short or empty. Its filtered count describes that page only.

**Relationships (ReBAC).** Under **ReBAC Configuration**, enable a protected collection type,
save its instance roles and select **Sync Instances** to import existing documents. Lifecycle
hooks sync new and deleted instances. Assign instance roles in Permit. Setting the creator role
alone does not assign it to the document creator.

**Protected Resources.** Collection types start protected. Saving an exclusion skips future
checks for that type and attempts to delete its corresponding Permit resource. Check for shared
policies before making this change.

## Enforcement limits

These limits describe the source on this branch. [Version 1.0.1][v1] can pass a request
through or return an unfiltered list if a Permit check throws. Check which version is
installed before relying on the behavior below.

- The middleware checks recognized `/api/` paths with a Bearer token verified by Strapi's
  Users & Permissions JWT service. Anonymous requests, unverifiable tokens, unmatched routes
  and excluded resources pass on to Strapi. Set permissions there for those cases.
- With the plugin connected, an exception during a Permit check, attribute lookup or bulk
  request returns HTTP 503 on a protected route. The middleware does not return an unfiltered list
  when the bulk check fails. A policy denial is distinct from a failed request.
- Before configuration and after disconnecting, the plugin leaves access control to Strapi.
  Confirm the connection and test a denied request before relying on Permit enforcement.

## Development

From a checkout of this repository, use the Node and pnpm versions pinned in `.nvmrc` and
`package.json`.

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm build
pnpm pack --ignore-scripts --out plugin.tgz
pnpm run verify plugin.tgz
```

See [Contributing](CONTRIBUTING.md) for linting and workflow tests, the
[changelog](CHANGELOG.md) for published versions and the [MIT license](LICENSE).

[pdp]: https://docs.permit.io/how-to/deploy/deploy-to-production
[docs]: https://docs.permit.io/
[v1]: https://github.com/permitio/permit-strapi/tree/1.0.1
