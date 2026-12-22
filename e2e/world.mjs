/** Requests to Strapi, and the data, users and tokens of the application. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';

const ORIGIN = 'https://app.example.com';
export const ARTICLE = 'api::article.article';
export const PAGE = 'api::page.page';
export const PROJECT = 'api::work.project';
const COMPANY = 'api::company.company';
const USER = 'plugin::users-permissions.user';

/** Role, region and company. Strapi allows these roles everything, so Permit makes each denial. */
const USERS = {
  sam: ['staff', 'us', 'Globex'],
  rita: ['reader', 'eu', 'Globex'],
  pat: ['partner', 'us', 'Acme'],
  mia: ['member', 'us', 'Globex'],
};

const password = `Aa1!${randomBytes(12).toString('hex')}`;
const tokens = {};
const roles = {};
/** The first row of each document by title, and of each user by name. */
export const rows = {};
let base;
let prefix;

/** Starts or restarts Strapi, with a prefix for the REST API and options for the plugin. */
export async function start(app, permitUrl, newPrefix, options = {}) {
  prefix = newPrefix;
  base = await app.start({
    PERMIT_API_URL: permitUrl,
    E2E_OPTIONS: JSON.stringify(options),
    E2E_PREFIX: prefix,
  });
}

/** Sends one request. The path starts at the root of the server. */
export async function send(who, method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: {
      origin: ORIGIN,
      ...(tokens[who] && { authorization: `Bearer ${tokens[who]}` }),
      ...(body && { 'content-type': 'application/json' }),
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const { status, headers } = response;
  const text = await response.text();
  const isJson = text && headers.get('content-type')?.includes('json');
  return { status, headers, text, body: isJson ? JSON.parse(text) : null };
}

async function must(who, method, path, body) {
  const response = await send(who, method, path, body);
  assert.ok(response.status < 300, `${method} ${path}: ${response.status} ${response.text}`);
  return response.body;
}

/**
 * Sends a request such as `GET /articles/{Berlin}` to the REST API, for the row of that title.
 * Every answer must have the headers of Strapi's own middlewares, also when the plugin made it.
 */
export async function rest(who, request, data) {
  const [method, path] = request.split(' ');
  const filled = path.replaceAll(/\{(?<title>\w+)\}/gu, (_all, title) => rows[title].documentId);
  const response = await send(who, method, prefix + filled, data && { data });
  assert.equal(response.headers.get('access-control-allow-origin'), ORIGIN);
  assert.ok(response.headers.get('x-frame-options'));
  return response;
}

export const graphql = (who, query) => send(who, 'POST', '/graphql', { query });

/** Uses the Content Manager as a super admin. */
export const content = (method, uid, path, body) =>
  must('admin', method, `/content-manager/collection-types/${uid}${path}`, body);

export const settings = (method, path, body) =>
  must('admin', method, `/permit-strapi${path}`, body);

/** Creates a document. An article is published, and then `change` is only in its draft. */
export async function create(uid, data, change) {
  const { data: row } = await content('POST', uid, '', data);
  const path = `/${row.documentId}`;
  if (uid === ARTICLE) await content('POST', uid, `${path}/actions/publish`, {});
  if (change) await content('PUT', uid, uid === PAGE ? `${path}?locale=fr` : path, change);
  rows[data.title] = row;
  return row.documentId;
}

/** The key of a user in Permit. */
export const keyOf = (name) => `strapi-${rows[name].id}`;

const link = (...items) => ({ connect: items.map(({ id }) => ({ id })) });

export async function addUser(username, role, region, company) {
  const email = `${username}@example.com`;
  const login = { username, email, password, provider: 'local', confirmed: true };
  const fields = { region, role: link(roles[role]), company: link(rows[company]) };
  const body = await content('POST', USER, '', { ...login, ...fields });
  rows[username] = body.data ?? body;
}

export const changeUser = (name, role, fields) =>
  content('PUT', USER, `/${rows[name].documentId}`, { ...fields, role: link(roles[role]) });

export const deleteUser = (name) => content('DELETE', USER, `/${rows[name].documentId}`);

async function addAdmins() {
  const person = { firstname: 'Test', password };
  const admin = { ...person, email: 'admin@example.com' };
  tokens.admin = (await must('nobody', 'POST', '/admin/register-admin', admin)).data.token;

  const { data: adminRoles } = await must('admin', 'GET', '/admin/roles');
  const { id } = adminRoles.find(({ code }) => code === 'strapi-author');
  const author = { firstname: 'Author', email: 'author@example.com', roles: [id] };
  const { registrationToken } = (await must('admin', 'POST', '/admin/users', author)).data;
  const registration = { registrationToken, userInfo: person };
  tokens.author = (await must('nobody', 'POST', '/admin/register', registration)).data.token;
}

async function addRoles() {
  const path = '/users-permissions/roles';
  const { permissions } = await must('admin', 'GET', '/users-permissions/permissions');
  for (const [api, { controllers }] of Object.entries(permissions)) {
    for (const action of Object.values(controllers).flatMap((item) => Object.values(item))) {
      action.enabled = api.startsWith('api::');
    }
  }
  for (const [name] of Object.values(USERS)) {
    await must('admin', 'POST', path, { name, description: name, permissions, users: [] });
  }
  for (const role of (await must('admin', 'GET', path)).roles) roles[role.type] = role;
}

async function addContent() {
  await create('api::work.task', { title: 'Paint' });
  await create(COMPANY, { title: 'Acme', link: { task: link(rows.Paint) } });
  await create(COMPANY, { title: 'Globex' });
  for (const [name, user] of Object.entries(USERS)) await addUser(name, ...user);

  const { Acme, Globex, rita, mia } = rows;
  const editors = link(rita, mia);
  await create(ARTICLE, { title: 'Boston', region: 'us', company: link(Globex) });
  const related = { connect: [{ documentId: rows.Boston.documentId }] };
  await create(ARTICLE, { title: 'Berlin', region: 'eu', company: link(Acme), editors, related });
  await create(ARTICLE, { title: 'Lisbon', region: 'us' }, { region: 'eu' });
  await create(ARTICLE, { title: 'Madrid', region: 'eu' }, { region: 'us' });
  await must('admin', 'POST', '/i18n/locales', { code: 'fr', name: 'fr', isDefault: false });
  await create(PAGE, { title: 'About', region: 'eu' }, { title: 'À propos', region: 'us' });
  await create(PAGE, { title: 'Contact', region: 'us' }, { title: 'Contactez', region: 'eu' });
  await create(PROJECT, { title: 'Apollo', company: link(Acme) });
  await create(PROJECT, { title: 'Borealis', company: link(Globex) });
  const homepage = '/content-manager/single-types/api::homepage.homepage';
  await must('admin', 'PUT', homepage, { title: 'Welcome' });
}

/** Fills the empty application, and signs everybody in. */
export async function seed() {
  await addAdmins();
  await addRoles();
  await addContent();
  for (const identifier of Object.keys(USERS)) {
    const { jwt } = await must('nobody', 'POST', `${prefix}/auth/local`, { identifier, password });
    tokens[identifier] = jwt;
  }
}
