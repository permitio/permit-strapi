/** The one admin permission of this plugin. The server registers it and checks it on every route. */
export const SETTINGS_PERMISSIONS = [{ action: 'plugin::permit-strapi.settings', subject: null }];
