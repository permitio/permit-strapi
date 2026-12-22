/** Files of the Strapi application that the scenarios run against. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { randomBytes } from 'node:crypto';

const USER = 'plugin::users-permissions.user';
const localized = { i18n: { localized: true } };
const string = { type: 'string' };
const localizedString = { ...string, pluginOptions: localized };
const relation = (kind, target, rest) => ({ type: 'relation', relation: kind, target, ...rest });

/** Types by UID, without `api::`. Each differs in something that authorization depends on. */
const TYPES = {
  'article.article': {
    options: { draftAndPublish: true },
    attributes: {
      title: string,
      region: { ...string, default: 'eu' },
      company: relation('manyToOne', 'api::company.company', { inversedBy: 'articles' }),
      editors: relation('manyToMany', USER),
      related: relation('oneToOne', 'api::article.article'),
    },
  },
  'page.page': {
    pluginOptions: localized,
    attributes: { title: localizedString, region: localizedString },
  },
  'company.company': {
    plural: 'companies',
    attributes: {
      title: string,
      link: { type: 'component', component: 'shared.link' },
      parts: { type: 'dynamiczone', components: ['shared.link'] },
      articles: relation('oneToMany', 'api::article.article', { mappedBy: 'company' }),
      projects: relation('oneToMany', 'api::work.project', { mappedBy: 'company' }),
    },
  },
  'work.project': {
    attributes: {
      title: string,
      company: relation('manyToOne', 'api::company.company', { inversedBy: 'projects' }),
    },
  },
  'work.task': { attributes: { title: string } },
  'homepage.homepage': { kind: 'singleType', attributes: { title: string } },
};

const FACTORIES = {
  controllers: 'createCoreController',
  routes: 'createCoreRouter',
  services: 'createCoreService',
};

const secret = JSON.stringify(randomBytes(24).toString('hex'));

const FILES = {
  'src/api/article/controllers/article.js': `const { factories } = require('@strapi/strapi');
module.exports = factories.createCoreController('api::article.article', () => ({
  async featured(ctx) { return this.find(ctx); },
}));`,
  'src/api/article/routes/custom.js': `module.exports = { routes: [
  { method: 'GET', path: '/featured-articles', handler: 'article.featured' },
  { method: 'GET', path: '/two-scopes', handler: 'article.featured', config: { auth: {
    scope: ['api::company.company.find', 'api::article.article.find'] } } },
] };`,
  'src/extensions/users-permissions/strapi-server.js': `module.exports = (plugin) => {
  Object.assign(plugin.contentTypes.user.schema.attributes, {
    region: { type: 'string' },
    company: { type: 'relation', relation: 'manyToOne', target: 'api::company.company' },
  });
  return plugin;
};`,
  'src/components/shared/link.json': {
    collectionName: 'components_shared_links',
    info: { displayName: 'Link' },
    attributes: { task: relation('oneToOne', 'api::work.task') },
  },
  'config/database.js': `module.exports = () => ({ connection: { client: 'sqlite',
  connection: { filename: '.tmp/data.db' }, useNullAsDefault: true } });`,
  'config/server.js': `module.exports = () => ({ host: '127.0.0.1', port: Number(process.env.PORT),
  app: { keys: [${secret}] } });`,
  'config/admin.js': `module.exports = () => ({ autoOpen: false, serveAdminPanel: false,
  auth: { secret: ${secret} }, apiToken: { salt: ${secret} },
  secrets: { encryptionKey: ${secret} }, transfer: { token: { salt: ${secret} } } });`,
  'config/api.js': 'module.exports = { rest: { prefix: process.env.E2E_PREFIX } };',
  'config/middlewares.js': `module.exports = [
  'strapi::logger', 'strapi::errors', 'strapi::security', 'strapi::cors', 'strapi::poweredBy',
  { name: 'strapi::compression', config: { threshold: 0 } },
  'strapi::query', 'strapi::body', 'strapi::session', 'strapi::favicon', 'strapi::public',
];`,
  'config/plugins.js': `const config = JSON.parse(process.env.E2E_OPTIONS);
module.exports = () => ({
  'users-permissions': { config: { jwtSecret: ${secret} } },
  graphql: { config: { landingPage: false } },
  'permit-strapi': { enabled: true, config },
});`,
  'public/uploads/.gitkeep': '',
  'favicon.png': '',
  '.tmp/.gitkeep': '',
};

/** Writes the application, with exact versions of its dependencies. */
export function writeApp(directory, dependencies) {
  function put(path, content) {
    const file = join(directory, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  }

  for (const [uid, { plural, ...type }] of Object.entries(TYPES)) {
    const [folder, name] = uid.split('.');
    const pluralName = plural ?? `${name}s`;
    put(`src/api/${folder}/content-types/${name}/schema.json`, {
      kind: 'collectionType',
      collectionName: pluralName,
      info: { singularName: name, pluralName, displayName: name },
      options: {},
      ...type,
    });
    for (const [part, factory] of Object.entries(FACTORIES)) {
      const code = `module.exports = require('@strapi/strapi').factories.${factory}('api::${uid}');`;
      put(`src/api/${folder}/${part}/${name}.js`, code);
    }
  }
  for (const [path, content] of Object.entries(FILES)) put(path, content);
  put('package.json', { name: 'e2e', version: '0.0.0', private: true, dependencies });
  // As in Strapi's own project template, its packages may be new. Only SQLite has to be built.
  put('pnpm-workspace.yaml', {
    packages: ['.'],
    minimumReleaseAge: 10_080,
    minimumReleaseAgeExclude: ['@strapi/*', 'permitio'],
    strictDepBuilds: false,
    allowBuilds: { 'better-sqlite3': true },
  });
}
