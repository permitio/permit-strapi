import { SETTINGS_ACTION } from '#server/permissions';

/** Every admin route goes through here, so none can miss the permission. */
const route = (method: 'GET' | 'POST' | 'DELETE', path: string, handler: string) => ({
  method,
  path,
  handler,
  config: {
    policies: [
      'admin::isAuthenticatedAdmin',
      { name: 'admin::hasPermissions', config: { actions: [SETTINGS_ACTION] } },
    ],
  },
});

export default () => ({
  type: 'admin',
  routes: [
    route('GET', '/config', 'connection.getConfig'),
    route('POST', '/config', 'connection.saveConfig'),
    route('DELETE', '/config', 'connection.deleteConfig'),

    route('GET', '/content-types', 'contentTypes.getContentTypes'),
    route('GET', '/excluded-resources', 'contentTypes.getExcludedResources'),
    route('POST', '/excluded-resources', 'contentTypes.saveExcludedResources'),

    route('GET', '/content-type-fields/:uid', 'attributes.getContentTypeFields'),
    route('GET', '/user-fields', 'attributes.getUserFields'),
    route('GET', '/user-attribute-mappings', 'attributes.getUserAttributeMappings'),
    route('POST', '/user-attribute-mappings', 'attributes.saveUserAttributeMappings'),
    route('GET', '/resource-attribute-mappings', 'attributes.getResourceAttributeMappings'),
    route('POST', '/resource-attribute-mappings', 'attributes.saveResourceAttributeMappings'),

    route('GET', '/rebac-config', 'rebac.getRebacConfig'),
    route('POST', '/rebac-config', 'rebac.saveRebacConfig'),
    route('GET', '/instance-roles/:uid', 'rebac.getInstanceRoles'),
    route('POST', '/instance-roles/:uid', 'rebac.saveInstanceRoles'),

    route('POST', '/sync-users', 'sync.syncAllUsers'),
    route('POST', '/sync-instances/:uid', 'sync.syncInstances'),
  ],
});
