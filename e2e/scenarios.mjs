/**
 * What only a running Strapi can show: that its routes, relations, versions, locales, GraphQL,
 * hooks and admin permissions work as the plugin expects. The unit tests in `server/src` cover the
 * rules themselves. Scenarios run in order against one application, which is restarted once.
 */
import { checksSince, has, must, pdp, requests, rolesOf, settle } from './permit.mjs';
import {
  addUser,
  ARTICLE,
  changeUser,
  content,
  create,
  deleteUser,
  graphql,
  keyOf,
  PAGE,
  PROJECT,
  rest,
  rows,
  seed,
  send,
  settings,
  start,
} from './world.mjs';
import { applyPolicy } from './policy.mjs';
import assert from 'node:assert/strict';

/**
 * User, request, and the expected status or the titles in a list. Then the submitted data.
 * `rita` may use rows with the region `eu`, `pat` articles of Acme, and `mia` the project Apollo.
 */
const REQUESTS = [
  ['rita', 'GET /companies', ['Acme', 'Globex']],
  ['sam', 'GET /tasks', ['Paint']],
  ['rita', 'GET /tasks', 403],

  ['mia', 'GET /projects', ['Apollo']],
  ['mia', 'GET /projects/{Apollo}', 200],
  ['mia', 'GET /projects/{Borealis}', 403],
  ['mia', 'PUT /projects/{Apollo}', 200, { title: 'Apollo' }],
  ['mia', 'DELETE /projects/{Apollo}', 403],

  ['rita', 'GET /articles?fields[0]=title', ['Berlin', 'Madrid']],
  ['rita', 'GET /articles/{Berlin}', 200],
  ['rita', 'GET /articles/{Boston}', 403],
  ['rita', 'POST /articles', 403, { title: 'New', region: 'us' }],

  // A relation can be submitted as an ID or as a change.
  ['pat', 'PUT /articles/{Berlin}', 403, ({ Globex }) => ({ company: Globex.documentId })],
  ['pat', 'PUT /articles/{Berlin}', 200, ({ Acme }) => ({ company: Acme.documentId })],
  ['pat', 'PUT /articles/{Berlin}', 403, ({ Globex }) => ({ company: { connect: [Globex.id] } })],
  ['pat', 'PUT /articles/{Berlin}', 200, ({ Acme }) => ({ company: { connect: [Acme.id] } })],

  // Lisbon is published in `us` and has a draft in `eu`. Madrid is the other way around.
  ['rita', 'GET /articles?status=draft', ['Berlin', 'Lisbon']],
  ['rita', 'GET /articles/{Lisbon}', 403],
  ['rita', 'GET /articles/{Madrid}', 200],
  ['rita', 'GET /articles/{Madrid}?status=draft', 403],
  ['rita', 'PUT /articles/{Lisbon}', 403, { title: 'Changed' }],
  ['rita', 'DELETE /articles/{Lisbon}', 403],
  ['rita', 'DELETE /articles/{Madrid}', 403],

  // About has the region `eu`, and `us` in French. Contact is the other way around.
  ['rita', 'GET /pages', ['About']],
  ['rita', 'GET /pages?locale=fr', ['Contactez']],
  ['rita', 'GET /pages/{About}?locale=fr', 403],
  ['rita', 'PUT /pages/{About}?locale=en', 200, { title: 'About' }],
  ['rita', 'PUT /pages/{About}?locale=fr', 403, { title: 'Changed' }],
  ['rita', 'DELETE /pages/{About}?locale=*', 403],

  ['rita', 'PUT /homepage', 403, { title: 'Changed' }],
  ['sam', 'PUT /homepage', 200, { title: 'Welcome' }],

  ['rita', 'GET /featured-articles', 403],
  ['sam', 'GET /featured-articles', 200],
  ['rita', 'GET /two-scopes', 403],
  ['sam', 'GET /two-scopes', 200],

  // Strapi refuses to filter on a relation to a type that the user may not read.
  ['rita', 'GET /companies?filters[projects][title][$startsWith]=Ap', 400],
  ['sam', 'GET /companies?filters[projects][title][$startsWith]=Ap', ['Acme']],
];

/**
 * A REST or GraphQL request, and a title that `sam` gets from it. `rita` gets the last text
 * instead, as someone who may not read the type with that title, or only some rows of it.
 */
const RELATED = [
  ['GET /companies?populate=projects', 'Apollo', 'Acme'],
  ['GET /companies?populate=articles', 'Berlin', 'Acme'],
  ['GET /articles?filters[title]=Berlin&populate=related', 'Boston', 'Berlin'],
  ['{ tasks { title } }', 'Paint', 'Forbidden access'],
  ['{ companies { title projects { title } } }', 'Apollo', 'Forbidden access'],
  ['{ articles { title } }', 'Berlin', 'Forbidden access'],
  ['{ companies { title link { task { title } } } }', 'Paint', 'Forbidden'],
];

const titles = ({ body }) => body.data.map(({ title }) => title).toSorted();

const statusOf = async (...request) => (await rest(...request)).status;

const synced = (total) => ({ synced: total, failed: 0, total });

function assignOwner(name, instance) {
  const role = { user: keyOf(name), role: 'owner', tenant: 'default' };
  return must('POST', '/role_assignments', { ...role, resource_instance: instance });
}

function updateCompany(who, data) {
  const args = `documentId: "${rows.Globex.documentId}", data: { ${data} }`;
  return graphql(who, `mutation { updateCompany(${args}) { title articles { title } } }`);
}

const setup = (connection) => ({
  'connecting refuses a wrong API key, and never shows a valid one': async () => {
    const wrong = { ...connection, apiKey: 'wrong' };
    assert.equal((await send('admin', 'POST', '/permit-strapi/config', wrong)).status, 400);
    assert.deepEqual(await settings('GET', '/config'), { configured: false });
    await settings('POST', '/config', connection);
    const { apiKey } = await settings('GET', '/config');
    assert.equal(apiKey, `********${connection.apiKey.slice(-4)}`);
  },

  'the settings are saved, and the policy can use them': async () => {
    await settings('POST', '/user-attribute-mappings', { mappings: ['region', 'company'] });
    const mappings = { [ARTICLE]: ['region', 'company', 'editors'], [PAGE]: ['region'] };
    await settings('POST', '/resource-attribute-mappings', { mappings });
    const config = {};
    for (const uid of [ARTICLE, PAGE, PROJECT]) {
      config[uid] = { enabled: true, creatorRole: 'owner', assignCreatorRole: uid === PROJECT };
      const roles = [{ key: 'owner', name: 'Owner' }];
      await settings('POST', `/instance-roles/${uid}`, { roles });
    }
    await settings('POST', '/rebac-config', { config });
    await applyPolicy(must);
  },

  'syncs count users and documents, and keep instance roles': async () => {
    assert.deepEqual(await settings('POST', '/sync-users'), synced(4));
    await assignOwner('mia', `work_project:${rows.Apollo.documentId}`);
    assert.deepEqual(await settings('POST', '/sync-users'), synced(4));
    assert.deepEqual(await settings('POST', `/sync-instances/${PROJECT}`), synced(2));
    assert.deepEqual(await settings('POST', `/sync-instances/${ARTICLE}`), synced(4));
    assert.deepEqual(await settings('POST', `/sync-instances/${PAGE}`), synced(2));
  },

  'the PDP has the last part of each kind of policy': () =>
    settle([
      [keyOf('sam'), 'update', { type: 'homepage' }],
      [keyOf('mia'), 'update', { type: 'company' }],
      [keyOf('rita'), 'delete', { type: 'page', attributes: { region: 'eu' } }],
      [keyOf('pat'), 'delete', { type: 'article', attributes: { companyId: rows.Acme.id } }],
      [keyOf('mia'), 'update', { type: 'work_project', key: rows.Apollo.documentId }],
    ]),
});

const decides = ([who, request, expected, data]) => [
  `${who}: ${request}: ${expected}`,
  async () => {
    const from = requests.length;
    const response = await rest(who, request, typeof data === 'function' ? data(rows) : data);
    const isList = Array.isArray(expected);
    assert.equal(response.status, isList ? 200 : expected, response.text);
    if (isList) assert.deepEqual(titles(response), expected);
    assert.ok(checksSince(from).length > 0, 'Permit was not asked');
  },
];

const leavesOut = ([request, title, instead]) => [
  `${request}: ${title}, or ${instead}`,
  async () => {
    const ask = request.startsWith('GET') ? rest : graphql;
    assert.ok((await ask('sam', request)).text.includes(title));
    const { text } = await ask('rita', request);
    assert.ok(text.includes(instead) && !text.includes(title), text);
  },
];

const SCENARIOS = {
  'a check has the stored attributes, and only IDs of related rows': async () => {
    const { sam, rita, mia, Acme, Globex, Berlin } = rows;
    const from = requests.length;
    await rest('sam', 'GET /articles/{Berlin}?fields[0]=title');
    const [{ user, resource }] = checksSince(from);
    const attributes = { region: 'us', companyId: Globex.id, strapiId: sam.id };
    assert.deepEqual(user, { key: keyOf('sam'), attributes });
    assert.equal(resource.key, Berlin.documentId);
    const expected = { region: 'eu', companyId: Acme.id, editorsIds: [rita.id, mia.id] };
    assert.deepEqual(resource.attributes, expected);
  },

  'an article is created with a default, and changed and deleted by its region': async () => {
    const { status, body } = await rest('rita', 'POST /articles', { title: 'New' });
    assert.equal(status, 201);
    rows.New = body.data;
    assert.equal(await statusOf('rita', 'PUT /articles/{New}', { region: 'us' }), 403);
    assert.equal(await statusOf('rita', 'PUT /articles/{New}', { title: 'Newer' }), 200);
    assert.equal(await statusOf('rita', 'DELETE /articles/{New}'), 204);
    assert.equal(await statusOf('rita', 'PUT /articles/{New}', { title: 'Newer' }), 404);
  },

  'without the PDP, requests answer 503 and change nothing': async () => {
    pdp.isDown = true;
    const responses = [
      await rest('sam', 'GET /tasks'),
      await rest('sam', 'GET /articles'),
      await rest('sam', 'GET /companies?populate=projects'),
      await rest('sam', 'POST /tasks', { title: 'New' }),
    ];
    const answer = await graphql('sam', '{ tasks { title } }');
    pdp.isDown = false;
    assert.equal(answer.status, 503);
    for (const response of responses) {
      assert.equal(response.status, 503, response.text);
      assert.doesNotMatch(response.text, /Acme|Berlin|Apollo|Paint/u);
    }
    assert.deepEqual(titles(await rest('sam', 'GET /tasks')), ['Paint']);
  },

  'a new document has a creator, and an instance until GraphQL deletes it': async () => {
    rows.New = (await rest('sam', 'POST /projects', { title: 'New' })).body.data;
    const { documentId } = rows.New;
    const instance = `work_project:${documentId}`;
    assert.deepEqual(await rolesOf({ resource_instance: instance }), ['owner']);

    const mutation = `mutation { deleteProject(documentId: "${documentId}") { documentId } }`;
    assert.match((await graphql('rita', mutation)).text, /Forbidden/u);
    assert.equal(await statusOf('sam', 'GET /projects/{New}'), 200);
    await graphql('sam', mutation);
    assert.equal(await has(`/resource_instances/${instance}`), false);
  },

  'a GraphQL mutation needs update on a type that its data changes': async () => {
    const data = `articles: ["${rows.Berlin.documentId}"]`;
    assert.match((await updateCompany('mia', data)).text, /Forbidden/u);
    assert.match((await updateCompany('sam', data)).text, /"title":"Berlin"/u);
  },

  'a GraphQL mutation with __pivot stores nothing': async () => {
    const pivot = '__pivot: {}';
    const task = `{ connect: [{ id: ${rows.Paint.id}, ${pivot} }] }`;
    const data = `title: "New", parts: [{ __typename: "ComponentSharedLink", task: ${task} }]`;
    assert.match((await updateCompany('sam', data)).text, /Forbidden/u);
    assert.deepEqual(titles(await rest('sam', 'GET /companies')), ['Acme', 'Globex']);
    assert.match((await updateCompany('sam', data.replace(pivot, ''))).text, /"title":"New"/u);
  },

  'instance roles stay until the last version or translation is deleted': async () => {
    for (const [uid, type, method, steps] of [
      [ARTICLE, 'article', 'POST', ['/discard', '/publish', '/unpublish']],
      [PAGE, 'page', 'DELETE', ['?locale=fr']],
    ]) {
      const id = await create(uid, { title: 'New' }, { title: 'Changed' });
      const instance = `${type}:${id}`;
      assert.equal(await has(`/resource_instances/${instance}`), true);
      await assignOwner('mia', instance);
      for (const step of steps) {
        await content(method, uid, `/${id}${method === 'POST' ? '/actions' : ''}${step}`, {});
        assert.deepEqual(await rolesOf({ resource_instance: instance }), ['owner'], step);
      }
      await content('DELETE', uid, `/${id}`);
      assert.equal(await has(`/resource_instances/${instance}`), false);
    }
  },

  'Permit follows a user, and keeps what was added there': async () => {
    await addUser('uma', 'staff', 'eu', 'Acme');
    const user = keyOf('uma');
    assert.deepEqual(await rolesOf({ user }), ['staff']);
    const { attributes } = await must('GET', `/users/${user}`);
    const added = { attributes: { ...attributes, clearance: 'high' } };
    await must('PATCH', `/users/${user}`, added);
    await must('POST', '/roles', { key: 'billing', name: 'Billing' });
    const billing = { user, role: 'billing', tenant: 'default' };
    await must('POST', '/role_assignments', billing);

    await changeUser('uma', 'reader', { region: null });
    assert.deepEqual(await rolesOf({ user }), ['billing', 'reader']);
    const kept = { clearance: 'high', companyId: rows.Acme.id, strapiId: rows.uma.id };
    assert.deepEqual((await must('GET', `/users/${user}`)).attributes, kept);
    await changeUser('uma', 'public');
    assert.deepEqual(await rolesOf({ user }), ['billing']);
    await deleteUser('uma');
    assert.equal(await has(`/users/${user}`), false);
  },

  'the settings need an admin with the permission': async () => {
    const statuses = { nobody: 401, sam: 401, author: 403, admin: 200 };
    for (const [who, status] of Object.entries(statuses)) {
      assert.equal((await send(who, 'GET', '/permit-strapi/config')).status, status, who);
    }
    assert.equal((await send('author', 'DELETE', '/permit-strapi/config')).status, 403);
  },

  'excluding a type or disconnecting leaves it to Strapi at once': async () => {
    await settings('POST', '/excluded-resources', { excludedResources: ['api::work.task'] });
    assert.equal(await statusOf('rita', 'GET /tasks'), 200);
    await settings('POST', '/excluded-resources', { excludedResources: [] });
    assert.equal(await statusOf('rita', 'GET /tasks'), 403);
    await settings('DELETE', '/config');
    assert.equal(await statusOf('rita', 'GET /tasks'), 200);
  },
};

const restarted = (app) => ({
  'the start creates a resource that is missing in Permit': async () => {
    assert.equal(await has('/resources/work_task'), true);
  },

  'config/plugins, the stored settings and another prefix are used': async () => {
    assert.equal((await settings('GET', '/config')).source, 'config');
    assert.equal(await statusOf('rita', 'GET /tasks'), 403);
    const response = await rest('rita', 'GET /articles');
    assert.deepEqual(titles(response), ['Berlin', 'Madrid']);
    assert.deepEqual(response.body.meta.pagination, { page: 1, pageSize: 25 });
    assert.ok(response.headers.get('content-encoding'));
  },

  'Permit got no credentials, and only the PDP failures are logged': () => {
    assert.doesNotMatch(JSON.stringify(requests), /\$2[aby]\$|password|token/iu);
    const errors = app.log().match(/error.*\[permit-strapi\].*/gu) ?? [];
    const others = errors.filter((line) => !line.includes('Authorization unavailable'));
    // One for each request without the PDP.
    assert.deepEqual([errors.length, others], [5, []]);
  },
});

/** Runs the scenarios and prints one line for each. Returns the number that failed. */
export async function runScenarios(app, connection, signal) {
  let failed = 0;
  async function runAll(scenarios) {
    for (const [name, check] of scenarios) {
      try {
        await check();
        process.stdout.write(`PASS ${name}\n`);
      } catch (error) {
        signal.throwIfAborted();
        failed += 1;
        process.stdout.write(`FAIL ${name}\n     ${error.message.replaceAll('\n', '\n     ')}\n`);
      }
    }
  }

  await start(app, connection.pdpUrl, '/api');
  await seed();
  await runAll(Object.entries(setup(connection)));
  // Without the policy, the other scenarios would only repeat the failure.
  if (failed > 0) return failed;
  await runAll(REQUESTS.map((row) => decides(row)));
  await runAll(RELATED.map((row) => leavesOut(row)));
  await runAll(Object.entries(SCENARIOS));

  await must('DELETE', '/resources/work_task');
  await start(app, connection.pdpUrl, '/v1', connection);
  await runAll(Object.entries(restarted(app)));
  return failed;
}
