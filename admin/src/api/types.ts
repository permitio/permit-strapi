export type Connection =
  | { configured: false }
  | {
      configured: true;
      /** `config` when `config/plugins` sets the connection. It can't be changed here then. */
      source: 'config' | 'store';
      pdpUrl: string;
      /** Masked by the server except for the last four characters. */
      apiKey: string;
    };

export type ActiveConnection = Extract<Connection, { configured: true }>;

export interface ConnectionInput {
  apiKey: string;
  pdpUrl: string;
}

export interface ContentType {
  uid: string;
  displayName: string;
  apiID: string;
  kind: 'collectionType' | 'singleType';
  /** The key of this type's resource in Permit. */
  key: string;
}

export interface FieldInfo {
  name: string;
  type: string;
}

/** Field names by content type UID. */
export type ResourceMappings = Record<string, string[]>;

export interface RebacSettings {
  enabled: boolean;
  creatorRole: string;
  /** Missing in settings stored by 1.x, which means off. */
  assignCreatorRole?: boolean;
}

/** ReBAC settings by content type UID. */
export type RebacConfig = Record<string, RebacSettings>;

export interface InstanceRole {
  key: string;
  name: string;
}

export interface SyncResult {
  synced: number;
  failed: number;
  total: number;
}
