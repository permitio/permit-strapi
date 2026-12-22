import type {
  Connection,
  ConnectionInput,
  ContentType,
  FieldInfo,
  InstanceRole,
  RebacConfig,
  ResourceMappings,
  SyncResult,
} from '#admin/api/types';
import { PLUGIN_ID } from '#admin/pluginId';

/** The part of Strapi's fetch client this plugin uses. */
export interface FetchClient {
  get<T>(url: string): Promise<{ data: T }>;
  post<T>(url: string, body: unknown): Promise<{ data: T }>;
  del(url: string): Promise<unknown>;
}

const path = (route: string, uid?: string) =>
  `/${PLUGIN_ID}/${route}${uid === undefined ? '' : `/${encodeURIComponent(uid)}`}`;

/** Typed access to the plugin's admin routes. This is the only place that knows their URLs. */
export function createPermitApi({ get, post, del }: FetchClient) {
  return {
    async getConnection() {
      return (await get<Connection>(path('config'))).data;
    },
    async connect(input: ConnectionInput) {
      await post(path('config'), input);
    },
    async disconnect() {
      await del(path('config'));
    },

    async getContentTypes() {
      const { data } = await get<{ contentTypes: ContentType[] }>(path('content-types'));
      return data.contentTypes;
    },
    async getExcludedTypes() {
      const { data } = await get<{ excludedResources: string[] }>(path('excluded-resources'));
      return data.excludedResources;
    },
    async saveExcludedTypes(excludedResources: string[]) {
      await post(path('excluded-resources'), { excludedResources });
    },

    async getUserFields() {
      return (await get<{ fields: FieldInfo[] }>(path('user-fields'))).data.fields;
    },
    async getUserMappings() {
      return (await get<{ mappings: string[] }>(path('user-attribute-mappings'))).data.mappings;
    },
    async saveUserMappings(mappings: string[]) {
      await post(path('user-attribute-mappings'), { mappings });
    },

    async getContentTypeFields(uid: string) {
      return (await get<{ fields: FieldInfo[] }>(path('content-type-fields', uid))).data.fields;
    },
    async getResourceMappings() {
      const url = path('resource-attribute-mappings');
      return (await get<{ mappings: ResourceMappings }>(url)).data.mappings;
    },
    async saveResourceMappings(mappings: ResourceMappings) {
      await post(path('resource-attribute-mappings'), { mappings });
    },

    async getRebacConfig() {
      return (await get<{ config: RebacConfig }>(path('rebac-config'))).data.config;
    },
    async saveRebacConfig(config: RebacConfig) {
      await post(path('rebac-config'), { config });
    },
    async getInstanceRoles(uid: string) {
      return (await get<{ roles: InstanceRole[] }>(path('instance-roles', uid))).data.roles;
    },
    async saveInstanceRoles(uid: string, roles: InstanceRole[]) {
      await post(path('instance-roles', uid), { roles });
    },

    async syncUsers() {
      return (await post<SyncResult>(path('sync-users'), {})).data;
    },
    async syncInstances(uid: string) {
      return (await post<SyncResult>(path('sync-instances', uid), {})).data;
    },
  };
}

export type PermitApi = ReturnType<typeof createPermitApi>;
