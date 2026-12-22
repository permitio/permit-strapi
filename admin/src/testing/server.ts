import type { ContentType, FieldInfo, InstanceRole, RebacConfig } from '#admin/api/types';
import { del, get, post } from '#admin/testing/strapi-admin';
import { httpError } from '#admin/testing/deferred';

export const article: ContentType = {
  uid: 'api::article.article',
  displayName: 'Article',
  apiID: 'article',
  kind: 'collectionType',
  key: 'article',
};
export const blogPost: ContentType = {
  uid: 'api::blog.post',
  displayName: 'Post',
  apiID: 'post',
  kind: 'collectionType',
  key: 'blog_post',
};
export const homepage: ContentType = {
  uid: 'api::homepage.homepage',
  displayName: 'Homepage',
  apiID: 'homepage',
  kind: 'singleType',
  key: 'homepage',
};

const defaults = {
  config: {
    configured: true,
    source: 'store',
    pdpUrl: 'https://cloudpdp.api.permit.io',
    apiKey: '********a1b2',
  } as object,
  contentTypes: [article, blogPost, homepage],
  excludedResources: [] as string[],
  userFields: [{ name: 'region', type: 'string' }] as FieldInfo[],
  userMappings: [] as string[],
  resourceMappings: {} as Record<string, string[]>,
  rebac: {} as RebacConfig,
  roles: {} as Record<string, InstanceRole[]>,
};

/**
 * Answers the plugin's requests from memory, and keeps what is saved like the real server.
 *
 * @returns Errors by request, such as `POST config`, to add to and remove from.
 */
export function startServer(overrides: Partial<typeof defaults> = {}) {
  const state = { ...defaults, ...overrides };
  const failures = new Map<string, Error>();
  const answers = new Map<string, unknown>([
    ['config', state.config],
    ['content-types', { contentTypes: state.contentTypes }],
    ['excluded-resources', { excludedResources: state.excludedResources }],
    ['user-fields', { fields: state.userFields }],
    ['user-attribute-mappings', { mappings: state.userMappings }],
    ['resource-attribute-mappings', { mappings: state.resourceMappings }],
    ['rebac-config', { config: state.rebac }],
  ]);
  for (const { uid } of state.contentTypes) {
    const path = encodeURIComponent(uid);
    answers.set(`content-type-fields/${path}`, { fields: [{ name: 'title', type: 'string' }] });
    answers.set(`instance-roles/${path}`, { roles: state.roles[uid] ?? [] });
  }
  /** Returns the path without the prefix of the plugin. */
  const receive = (method: string, url: string) => {
    const path = url.replace('/permit-strapi/', '');
    const error = failures.get(`${method} ${path.split('/')[0]}`);
    if (error) throw error;
    return path;
  };

  get.mockImplementation(async (url) => {
    const path = receive('GET', url);
    if (!answers.has(path)) throw httpError(404);
    return { data: answers.get(path) };
  });
  post.mockImplementation(async (url, body) => {
    const path = receive('POST', url);
    // A setting is sent in the shape it is read in. The connection and the syncs are not.
    if (path !== 'config' && answers.has(path)) answers.set(path, body);
    return { data: { success: true } };
  });
  del.mockImplementation(async (url) => {
    receive('DELETE', url);
    return { data: { success: true } };
  });
  return failures;
}
