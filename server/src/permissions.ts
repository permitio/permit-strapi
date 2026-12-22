import type { PermissionAction } from '#server/strapi';

/** The admin permission for the plugin page and every admin route. Super admins always have it. */
export const SETTINGS_PERMISSION: PermissionAction = {
  section: 'plugins',
  pluginName: 'permit-strapi',
  displayName: 'Manage Permit settings',
  uid: 'settings',
};

export const SETTINGS_ACTION = `plugin::${SETTINGS_PERMISSION.pluginName}.${SETTINGS_PERMISSION.uid}`;
