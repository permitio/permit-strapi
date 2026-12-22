# Changelog

## [2.0.0] · Unreleased

Permit now decides through Strapi's own authorization. See the [upgrade guide][upgrade] before you
install this version.

- Needs Strapi 5.67 and Node.js 22.18 or later.
- Each content type has its own Permit resource: `api::blog.post` is `blog_post`. Single types and
  the actions of custom routes are included.
- Permit decides about REST, custom routes, populated relations and GraphQL. Creates and updates are
  checked with the submitted values.
- Requests get a 503 when Permit gives no decision.
- Lists that Permit filters have no `total` and no `pageCount`.
- The connection can come from `config/plugins` and environment variables.
- The settings page and its API need the admin permission **Manage Permit settings**.
- The creator of an entry can get an instance role on it.
- Synchronization keeps what you add in Permit and deletes no resources, roles or permissions.
- A user change that Permit did not answer is sent again, also after a restart.

[2.0.0]: https://github.com/permitio/permit-strapi/releases/tag/2.0.0
[upgrade]: https://github.com/permitio/permit-strapi#upgrade-from-1x

## [1.0.1] · 2026-03-14

The first GitHub release provides the Strapi 5 admin plugin, Permit checks for authenticated
REST requests, synchronization of users and roles, attribute mappings and resource instances.

[1.0.1]: https://github.com/permitio/permit-strapi/releases/tag/1.0.1
