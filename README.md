# Permit.io for Strapi

> [!IMPORTANT]
> **This repository has moved to [permitio/integrations](https://github.com/permitio/integrations/tree/main/permit-strapi).** It is archived and gets no
> more updates. The package is still called `@permitio/permit-strapi`, and new versions are released from the
> `permit-strapi` folder there. Open issues and pull requests in
> [permitio/integrations](https://github.com/permitio/integrations).

Decide in [Permit.io](https://www.permit.io) what the signed-in users of your Strapi 5 API can do
with your content: by role (RBAC), by attributes of the user and the entry (ABAC), or by a role on a
single entry (ReBAC).

- Strapi checks its own permissions first, then Permit decides. Both must allow the request.
- The plugin creates a resource in Permit for each content type and a role for each Users &
  Permissions role except Public, and keeps users, roles and entries in sync.
- When Permit gives no decision, the request is refused with a 503.

## Requirements

- Strapi 5.67 or a later 5.x version, with the Users & Permissions plugin
- Node.js 22.18 or later
- An environment in [Permit](https://app.permit.io). Use one for testing first.

## Install

In the folder of your Strapi application:

```sh
npm install @permitio/permit-strapi
npm run build
```

With pnpm, run `pnpm add @permitio/permit-strapi` and `pnpm run build`. Then start Strapi. The admin
panel now has a **Permit.io** page. Until you connect it, Strapi alone decides about every request.

## Connect

You need two values:

- **The API key of one Permit environment.**
  [Where to find it](https://docs.permit.io/overview/get-api-key/)
- **The URL of a policy decision point (PDP)**, the service that answers the checks. Permit's Cloud
  PDP, `https://cloudpdp.api.permit.io`, supports roles and relationships. Rules on attributes need
  [a PDP that you run](https://docs.permit.io/overview/run-pdp/). The Strapi server must reach it.

**Use one Permit environment per Strapi database.** Never connect two sites, or a copy of a site, to
the same one. The section on copies and imports says why.

**Connecting protects all content types at once.** Signed-in users are denied until you grant them
permissions in Permit, so connect a test application first.

### On the settings page

Open **Permit.io** in the admin panel, enter both values and select **Connect to Permit.io**. The
plugin tests them and then saves them. It stores the API key unencrypted in the Strapi database, so
`strapi export`, `strapi transfer` and `strapi configuration:dump` include it.

### With environment variables

We recommend this for production, because the API key stays out of the database and out of exports.
Add this entry to the object that the function in `config/plugins.ts` or `config/plugins.js`
returns:

```js
'permit-strapi': {
  enabled: true,
  config: {
    apiKey: env('PERMIT_API_KEY'),
    pdpUrl: env('PERMIT_PDP_URL'),
  },
},
```

1. Set both variables, for example in `.env`.
2. In a TypeScript project, run `npm run build`. Strapi reads the compiled file, so without a build it
   ignores the new entry and decides alone.
3. If you have connected on the settings page before, select **Disconnect** there, because that
   deletes the stored key. After the restart the button is gone, and the key would stay in the
   database.
4. Restart Strapi right away. After **Disconnect**, it decides alone until then.
5. Open the **Permit.io** page. It shows the connection and says that it comes from `config/plugins`.

If one variable is missing or empty, Strapi does not start. Without both, the plugin uses the
connection from the settings page.

The PDP URL must be the final address, because redirects are not followed. It cannot contain a user
name, a password or a query.

If you host Permit yourself, also set `PERMIT_API_URL` to the address of its API.

## Set up access

The settings page shows the Permit key of each content type under **Protected Resources**. It is the
name of the type, with the name of its API folder in front when the two differ:
`api::article.article` is `article`, and `api::blog.post` is `blog_post`. The actions are `find`,
`findOne`, `create`, `update` and `delete`, and the actions of your own routes. A single type has
`find`, `update` and `delete`.

### By role (RBAC)

1. In Strapi, open **Settings > Users & Permissions plugin > Roles** and allow what a role may do at
   most, such as `find` on Article for Authenticated.
2. In the Policy Editor of Permit, grant the same role `find` on `article`.
3. On the settings page, select **Sync All Users** once, for the users you already have.
4. Send a request as one of these users. Permit now decides about it:

```sh
curl -i -H "Authorization: Bearer $USER_JWT" http://localhost:1337/api/articles
```

Remove the grant in Permit, and a moment later the same request returns a 403.

### By attributes (ABAC)

Example: users can read the articles of their own region. User and Article both have a text field
`region`, and you run your own PDP.

1. Under **ABAC Attribute Mapping**, select `region` in the user attributes and in the resource
   attributes of Article, and save both.
2. In Permit, create a resource set of `article` with the condition `resource.region` equals
   `user.region`.
   [How to build conditions](https://docs.permit.io/how-to/build-policies/abac/building-abac-policy/)
3. In the Policy Editor, grant the role `find` and `findOne` on this resource set. Do not grant them
   on `article` itself, because that allows all articles.

A relation is sent as an ID: `company` becomes `companyId`, or `companyIds` if there can be several.
Private fields, passwords, media, components and dynamic zones cannot be selected. Write conditions
that say what is allowed, such as `equals`: `array_subset` also matches when a field is empty.

### By a role on an entry (ReBAC)

Example: whoever creates an article becomes its owner, and only owners can change it.

1. Under **ReBAC Configuration**, open Article and turn ReBAC on. Turn on **Assign a role to the
   creator**, enter the key `owner`, and select **Save ReBAC settings**.
2. Under **Instance roles**, add a role with the key `owner` and select **Save roles**.
3. Select **Sync Instances** once, for the entries you already have.
4. In Permit, grant the role `owner` of `article` what owners can do, such as `find`, `findOne` and
   `update`. Grant `create` on `article` to a normal role, because a new entry has no owner yet.
5. To give a user a role on an existing entry, assign it in the
   [Permit directory](https://docs.permit.io/how-to/build-policies/rebac/building-rebac-policies/).
   The instance has the document ID as its key. The user has the key `strapi-<user id>`.

Only entries created through the REST API get a creator role.

## What Permit decides, and what it does not

> **GraphQL and populated relations return all entries of a content type or none.** Permit is asked
> about the type as a whole, without the ID and the fields of an entry. A user who may `find` only
> some articles, through a resource set or an instance role, gets an error in GraphQL, and
> `populate` leaves the articles out. A user who may `find` on `article` itself gets all of them.
>
> Do not use the condition `array_subset` for such types. It also matches when a field is missing,
> so GraphQL and `populate` would return every entry.

| Request of a signed-in user | What Permit is asked about |
| --- | --- |
| REST route of a content type | The action on the entry, with its document ID and the selected fields |
| Your own route of a content type | The same if its only parameter is `:id` or `:documentId`, or if the document ID comes right after the plural name of the type, as in `/authors/:author/articles/:id`. Otherwise the action on the type |
| GraphQL query or mutation, and a route with several scopes | The action on the type |
| Relation in `populate`, in a filter or in submitted data | `find` on the related type |

When you have selected fields of a type, an update must be allowed for the entry as it is and as it
will be. If a submitted relation also changes a selected relation of another type, the user needs
`update` on that type too, also in GraphQL and when the type of the entry itself is turned off. For
GraphQL mutations that you write yourself, Permit is not asked about related types.

**Strapi alone decides** about:

- visitors who are not signed in, API tokens and other ways to authenticate
- the Content Manager and the rest of the admin panel
- users (`/api/users`), uploads and the routes of other plugins
- routes with `auth: false` or an empty scope, and controllers without a content type
- content types that you turn off under **Protected Resources**

Keep Strapi's own permissions strict for these, above all those of the Public role.

**Good to know:**

- With selected fields or ReBAC, lists are filtered after Strapi has read a page. A page can be
  short or empty although more entries follow, and the response has no `total` and no `pageCount`.
  To get full pages, add filters that match your rule, such as `filters[region][$eq]=eu`.
- Filters and sorting run before Permit, so a result can hint at a value that the user cannot read.
  Mark such fields as private in Strapi.
- A 404 instead of a 403 can show that an entry does not exist.
- Permit is not asked about values that your own policies, middlewares, controllers or lifecycle
  hooks set later.
- If a relation can belong to only one entry, setting it takes it away from the entry that had it.
  Deleting an entry empties the relations to it. Permit is not asked about those other entries.
- A user who can change an entry with a relation to users, such as the members of a team, can change
  the selected attributes of these users, and their own. Allow it only for people who may do that.
- The response to a create or an update shows the entry, also to a user who may not read it.
- Updates of one entry wait for each other, so each is decided on the result of the one before. This
  does not work across several Strapi instances. There, two updates at the same moment can together
  store values that Permit would refuse.
- The ID of a relation to a type with drafts changes each time its target is published. Do not use
  it in a rule.
- With selected fields, your own `find` and `findOne` controllers run before Permit decides. With
  ReBAC, `find` does too. They must return `{ data, meta }` like Strapi's, or the response is a 503.
  Give a route that writes its response itself, such as a streamed export, an action of its own,
  such as `export`. Permit then decides before the controller runs.
- In a selected field, users can only submit values that are stored exactly as sent: no fractions in
  integers, at most two places in decimals, dates as `YYYY-MM-DD` and times with seconds. Others get
  a 403, and so does a write to several locales at once.
- A content type and a role cannot have the same key in Permit, such as `author`. The plugin logs
  which of the two it could not create.
- If you set document IDs yourself, use only letters, digits, hyphens and underscores. Permit
  accepts no others.
- Each request waits for at least one check, and for one more per populated content type. Run the
  PDP close to Strapi.
- Everything is in the `default` tenant of Permit.

## Let other admins change the settings

Super admins have access. For another role, open **Settings > Administration Panel > Roles** and the
role. In the **Plugins** tab, under **Permit strapi**, select **Manage Permit settings**.

Give it only to people you trust with all access. They can turn protection off, or connect Strapi to
another Permit environment, which then decides about every request and receives the synced user
data.

## Synchronization

| In Strapi | In Permit |
| --- | --- |
| Strapi starts, or you save a setting | Adds missing resources, actions, attributes and roles |
| User created or changed | Sets the email address, the user name, the selected fields and the role |
| User deleted | Deletes the user |
| Role created or renamed | Creates or renames the role |
| Role deleted | Takes the role from the synced users, and keeps the role and its permissions |
| Entry created or deleted, with ReBAC on | Creates or deletes the instance |

- What you add in Permit stays: the plugin never removes resources, actions, attributes, roles or
  permissions. Delete there what you no longer need.
- Two things always follow Strapi: who has a role that exists in Strapi, and user attributes with
  the name of a field of the Strapi user, such as `username` or `companyId`.
- A user whose change or deletion Permit did not answer is synced again every minute, also after a
  restart. Roles are synced again when Strapi starts, when a role changes and when you save a
  setting.
- Entries are not sent again. After an outage, use **Sync Instances**, and delete the instances in
  Permit that you deleted in Strapi.
- The selected fields are read from Strapi for each check, so a change of them counts at once. A
  changed role, or a field of a user that is now empty, counts as soon as Permit and the PDP have it,
  usually after a second or so.
- Bulk database calls such as `updateMany` and direct SQL are not noticed. Neither is a role or a
  relation of a user that you change from the other entry, such as the members of a team. Use **Sync
  All Users** after them.

### Copies and imports

> **Connect a site to a new, empty Permit environment after `strapi import` or `strapi transfer`.**
> Both give users new IDs, and the key of a user in Permit is `strapi-<user id>`. In an environment
> that already has users of another database, a user can receive the roles of someone else.

1. Before you start the imported site, set the connection to the new environment in
   `config/plugins`. In a TypeScript project, also run `npm run build`. Without the build, Strapi
   uses the connection that the import copied, and changes the users of the original site in Permit.
2. Start Strapi, and set up the permissions in the new environment.
3. Select **Sync All Users** and **Sync Instances**, and assign the instance roles again.

An export contains the API key if you entered it on the settings page. Keep such a file secret, or
connect with environment variables instead.

## Troubleshooting

| Problem | What to do |
| --- | --- |
| 403 for a signed-in user | Look for the check in the [Audit Log](https://docs.permit.io/how-to/use-audit-logs/types-and-filtering/) of Permit. If it was denied, grant the action or use **Sync All Users**. If there is none, Strapi's own permissions refused the request |
| 503 "Authorization unavailable" | Read the reason in the Strapi log. Check that the PDP runs, and that it uses the environment of the API key |
| 400 "Invalid key" for a relation | The user needs `find` on the related type, in Strapi and in Permit |
| Rules on attributes never match | Use your own PDP. The Cloud PDP does not support them |
| A change in Permit has no effect | Wait a moment. The PDP gets it shortly after |
| No **Permit.io** in the menu | Run `npm run build` and restart Strapi. Your admin role also needs the permission above |
| Strapi does not start: "Set both apiKey and pdpUrl, or neither" | Set the missing environment variable |
| A role is missing in Permit | Read the reason in the Strapi log. Its type may only have the letters a to z, digits, hyphens and underscores, and cannot be the key of a resource |
| A user has no email address in Permit | Permit does not accept the address. Access works without it |

To log every synchronization, set `PERMIT_STRAPI_DEBUG=true`.

## Upgrade from 1.x

Your settings keep working. Upgrade a test application first, because you may have to grant more in
Permit.

1. Update to Strapi 5.67 and Node.js 22.18 or later.
2. Run `npm install @permitio/permit-strapi@2` and `npm run build`, and start Strapi.
3. Select **Sync All Users** on the settings page right after the upgrade. This brings the
   attributes of every user in Permit in line with your current mappings.
4. Move the permissions of renamed resources, as described below.

### Renamed resources

In 1.x, all types in one API folder shared a resource with the name of the folder. Now each type has
its own. Nothing changes for `api::article.article`. But `api::blog.post` was `blog` and is now
`blog_post`. The plugin creates the new resource when Strapi starts, and a warning in the log names
the old and the new key. Signed-in users get a 403, or an empty list with ReBAC or selected fields,
until you move the permissions in Permit:

1. In the Policy Editor, grant on `blog_post` what each role has on `blog`. Create the resource sets
   of `blog` again for `blog_post`.
2. If you use ReBAC, grant the instance roles of `blog_post` their permissions. Select **Sync
   Instances**, and assign the instance roles to the users again.
3. Delete `blog` when you no longer need it. Keep it if there is a type `api::blog.blog`.

To avoid the gap, create `blog_post` with its actions and permissions in Permit before you upgrade.
The plugin keeps what it finds and adds what is missing.

### Other changes

| In 2.0 | What to do |
| --- | --- |
| Permit also decides about GraphQL, populated relations and your own routes | Grant these actions |
| Single types have a resource in Permit | Grant their actions, or turn their protection off |
| Creates and updates are checked with the submitted values | Test your rules on attributes with them |
| A request without a decision from Permit gets a 503 | Monitor your PDP |
| Filtered lists have no `total` and no `pageCount`, and lists of types with ReBAC are filtered too | Do not count pages in your client |
| The settings page needs the permission **Manage Permit settings** | Grant it to the admin roles that need it |
| The creator role is off until you turn it on | Turn on **Assign a role to the creator** for each type that needs it |
| A selected relation to several entries is sent as `<field>Ids`, a list of IDs | Update the rules that use it |
| Private fields are not sent, and big integers are sent as numbers | Update the rules that use them |
| Deleting a role or turning protection off deletes nothing in Permit | Delete it there yourself |

## Links

- [Changelog](https://github.com/permitio/permit-strapi/blob/main/CHANGELOG.md)
- [Contributing](https://github.com/permitio/permit-strapi/blob/main/CONTRIBUTING.md)
- [Report a security issue](https://github.com/permitio/permit-strapi/blob/main/SECURITY.md)
- [Report a bug](https://github.com/permitio/permit-strapi/issues)
- [Permit documentation](https://docs.permit.io/)
- [MIT license](https://github.com/permitio/permit-strapi/blob/main/LICENSE)
