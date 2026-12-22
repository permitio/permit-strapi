import { describe, expect, it } from 'vitest';
import { callRoute } from '#server/test/controller';
import { createEnvironment } from '#server/test/environment';
import { ARTICLE, contentType, createHost, type HostOptions } from '#server/test/host';

const HOMEPAGE = 'api::homepage.homepage';
const GONE = 'api::gone.gone';
const PLUGIN_TYPE = 'plugin::users-permissions.role';

function setup(stored: HostOptions['stored'] = {}) {
  const permit = createEnvironment();
  const contentTypes = [
    contentType(
      HOMEPAGE,
      { title: { type: 'string' }, hero: { type: 'media' } },
      { kind: 'singleType' },
    ),
  ];
  return { permit, host: createHost({ permit, contentTypes, stored }) };
}

const ok = { status: 200, body: { success: true } };
/** The settings page shows the text of a 400 as it is. */
const outdated = { status: 400, body: expect.stringContaining('Reload the page') };

describe('content types', () => {
  it('lists the types of the application with their Permit keys', async () => {
    const { host } = setup();
    const { body } = await callRoute(host, 'GET /content-types');
    expect(body).toEqual({
      contentTypes: [
        {
          uid: ARTICLE,
          displayName: 'article',
          apiID: 'article',
          kind: 'collectionType',
          key: 'article',
        },
        {
          uid: HOMEPAGE,
          displayName: 'homepage',
          apiID: 'homepage',
          kind: 'singleType',
          key: 'homepage',
        },
      ],
    });
  });

  it('changes nothing in Permit for an excluded type, and syncs it when protected again', async () => {
    const { permit, host } = setup();
    const exclude = { excludedResources: [ARTICLE, HOMEPAGE] };
    await expect(callRoute(host, 'POST /excluded-resources', exclude)).resolves.toEqual(ok);
    expect(permit.countWrites()).toBe(0);
    const { body } = await callRoute(host, 'GET /excluded-resources');
    expect(body).toEqual(exclude);
    await callRoute(host, 'POST /excluded-resources', { excludedResources: [HOMEPAGE] });
    expect([...permit.state.resources.keys()]).toEqual(['article']);
  });

  it.each([
    [undefined],
    ['article'],
    [[GONE]],
    [[PLUGIN_TYPE]],
    [['constructor']],
    [[ARTICLE, ARTICLE]],
    [[7]],
  ])('refuses the exclusion list %j', async (excludedResources) => {
    const { host } = setup();
    const answer = await callRoute(host, 'POST /excluded-resources', { excludedResources });
    expect(answer).toEqual(outdated);
    expect(host.stored.size).toBe(0);
  });
});

describe('fields', () => {
  it('offers only the fields that can be sent', async () => {
    const { host } = setup();
    await expect(callRoute(host, `GET /content-type-fields/${ARTICLE}`)).resolves.toEqual({
      status: 200,
      body: {
        fields: [
          { name: 'title', type: 'string' },
          { name: 'region', type: 'string' },
          { name: 'owner', type: 'relation' },
          { name: 'editors', type: 'relation' },
        ],
      },
    });
    const { body } = await callRoute(host, `GET /content-type-fields/${HOMEPAGE}`);
    expect(body).toEqual({ fields: [{ name: 'title', type: 'string' }] });
    const user = await callRoute(host, 'GET /user-fields');
    expect(user.body).toEqual({
      fields: [
        { name: 'username', type: 'string' },
        { name: 'email', type: 'email' },
        { name: 'region', type: 'string' },
        { name: 'role', type: 'relation' },
      ],
    });
  });

  it.each([GONE, PLUGIN_TYPE])('does not know the fields of %s', async (uid) => {
    const { host } = setup();
    const answer = await callRoute(host, `GET /content-type-fields/${uid}`);
    expect(answer.status).toBe(404);
  });

  it('says when there is no user type', async () => {
    const { host } = setup();
    delete host.strapi.contentTypes['plugin::users-permissions.user'];
    await expect(callRoute(host, 'GET /user-fields')).resolves.toMatchObject({ status: 404 });
  });

  it('saves the mappings and adds the attributes in Permit', async () => {
    const { permit, host } = setup();
    const user = { mappings: ['region'] };
    const resource = { mappings: { [ARTICLE]: ['title', 'editors'] } };
    await expect(callRoute(host, 'POST /user-attribute-mappings', user)).resolves.toEqual(ok);
    await expect(callRoute(host, 'POST /resource-attribute-mappings', resource)).resolves.toEqual(
      ok,
    );
    expect([...permit.state.userAttributes.keys()]).toEqual(['region']);
    expect(permit.state.resources.get('article')?.attributes).toEqual({
      title: { type: 'string' },
      editorsIds: { type: 'array' },
    });
    const saved = await callRoute(host, 'GET /user-attribute-mappings');
    expect(saved.body).toEqual(user);
  });

  it.each([[undefined], ['region'], [['password']], [['unknown']], [['region', 'region']], [[7]]])(
    'refuses the user mappings %j',
    async (mappings) => {
      const { host } = setup();
      const answer = await callRoute(host, 'POST /user-attribute-mappings', { mappings });
      expect(answer).toEqual(outdated);
      expect(host.stored.size).toBe(0);
    },
  );

  it.each([
    [null],
    [[]],
    [{ [ARTICLE]: ['secret'] }],
    [{ [ARTICLE]: 'title' }],
    [{ [ARTICLE]: ['title', 'title'] }],
    [{ [HOMEPAGE]: ['hero'] }],
    [{ [GONE]: [] }],
    [{ [PLUGIN_TYPE]: ['name'] }],
  ])('refuses the resource mappings %j', async (mappings) => {
    const { host } = setup();
    const answer = await callRoute(host, 'POST /resource-attribute-mappings', { mappings });
    expect(answer).toEqual(outdated);
    expect(host.stored.size).toBe(0);
  });
});

describe('ReBAC', () => {
  it('saves the settings', async () => {
    const { host } = setup();
    const config = {
      [ARTICLE]: { enabled: true, creatorRole: 'owner', assignCreatorRole: true },
    };
    await expect(callRoute(host, 'POST /rebac-config', { config })).resolves.toEqual(ok);
    const { body } = await callRoute(host, 'GET /rebac-config');
    expect(body).toEqual({ config });
  });

  it.each([
    ['is not assigned', { enabled: true, creatorRole: '', assignCreatorRole: false }],
    ['was never asked for', { enabled: true, creatorRole: '' }],
    ['belongs to ReBAC that is off', { enabled: false, creatorRole: '', assignCreatorRole: true }],
  ])('accepts an empty creator role that %s', async (_name, settings) => {
    const { host } = setup();
    const config = { [ARTICLE]: settings };
    await expect(callRoute(host, 'POST /rebac-config', { config })).resolves.toEqual(ok);
    await expect(callRoute(host, 'GET /rebac-config')).resolves.toMatchObject({ body: { config } });
  });

  it.each([
    [undefined],
    [[]],
    [{ [HOMEPAGE]: { enabled: true, creatorRole: 'owner' } }],
    [{ [GONE]: { enabled: true, creatorRole: 'owner' } }],
  ])('asks to reload the page for the settings %j', async (config) => {
    const { host } = setup();
    await expect(callRoute(host, 'POST /rebac-config', { config })).resolves.toEqual(outdated);
    expect(host.stored.size).toBe(0);
  });

  it.each([
    [{ [ARTICLE]: null }],
    [{ [ARTICLE]: { enabled: 'true', creatorRole: 'owner' } }],
    [{ [ARTICLE]: { enabled: true } }],
    [{ [ARTICLE]: { enabled: true, creatorRole: 'owner', assignCreatorRole: 'yes' } }],
    [{ [ARTICLE]: { enabled: true, creatorRole: '', assignCreatorRole: true } }],
    [{ [ARTICLE]: { enabled: true, creatorRole: 'the owner', assignCreatorRole: true } }],
  ])('refuses the settings %j', async (config) => {
    const { host } = setup();
    await expect(callRoute(host, 'POST /rebac-config', { config })).resolves.toEqual({
      status: 400,
      body: expect.stringContaining('Correct the creator role of article.'),
    });
    expect(host.stored.size).toBe(0);
  });

  it('saves instance roles and adds them in Permit', async () => {
    const { permit, host } = setup();
    const roles = [{ key: 'owner', name: ' Owner ' }];
    const path = `POST /instance-roles/${ARTICLE}` as const;
    await expect(callRoute(host, path, { roles })).resolves.toEqual(ok);
    expect(permit.state.resources.get('article')?.roles).toEqual({ owner: { name: 'Owner' } });
    const { body } = await callRoute(host, `GET /instance-roles/${ARTICLE}`);
    expect(body).toEqual({ roles: [{ key: 'owner', name: 'Owner' }] });
    await callRoute(host, path, { roles: [] });
    expect(permit.state.resources.get('article')?.roles).toEqual({ owner: { name: 'Owner' } });
  });

  it.each([
    [undefined],
    [['owner']],
    [[{ name: 'Owner' }]],
    [[{ key: 'the owner', name: 'Owner' }]],
    [[{ key: 'owner', name: ' ' }]],
    [
      [
        { key: 'owner', name: 'Owner' },
        { key: 'owner', name: 'Other' },
      ],
    ],
  ])('refuses the instance roles %j', async (roles) => {
    const { host } = setup();
    const answer = await callRoute(host, `POST /instance-roles/${ARTICLE}`, { roles });
    expect(answer).toEqual({ status: 400, body: expect.stringContaining('Give each role') });
    expect(host.stored.size).toBe(0);
  });

  it.each([HOMEPAGE, GONE])('has no instance roles for %s', async (uid) => {
    const { host } = setup();
    const read = await callRoute(host, `GET /instance-roles/${uid}`);
    const saved = await callRoute(host, `POST /instance-roles/${uid}`, { roles: [] });
    expect([read.status, saved.status]).toEqual([404, 404]);
  });
});

it('returns old settings so that they can be saved again', async () => {
  const { host } = setup({
    excludedResources: [GONE, HOMEPAGE],
    userAttributeMappings: ['password', 'region', 'unknown', 'avatar'],
    resourceAttributeMappings: { [ARTICLE]: ['title', 'secret'], [GONE]: ['title'] },
    rebacConfig: {
      [ARTICLE]: { enabled: true, creatorRole: 'The Owner' },
      [HOMEPAGE]: { enabled: true, creatorRole: 'owner' },
      [GONE]: { enabled: true, creatorRole: 'owner' },
    },
  });
  const user = host.strapi.contentTypes['plugin::users-permissions.user'];
  Object.assign(user?.attributes ?? {}, { avatar: { type: 'media' } });
  const expected = {
    '/excluded-resources': { excludedResources: [HOMEPAGE] },
    '/user-attribute-mappings': { mappings: ['region'] },
    '/resource-attribute-mappings': { mappings: { [ARTICLE]: ['title'] } },
    '/rebac-config': { config: { [ARTICLE]: { enabled: true, creatorRole: 'The Owner' } } },
  };
  for (const [path, body] of Object.entries(expected)) {
    await expect(callRoute(host, `GET ${path as '/'}`)).resolves.toEqual({ status: 200, body });
    await expect(callRoute(host, `POST ${path as '/'}`, body)).resolves.toEqual(ok);
  }
});
