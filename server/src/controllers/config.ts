import { isPublicAttribute } from '#server/utils/attributes';
import type { ControllerContext, Strapi } from '#server/strapi';

function isResourceMapping(strapi: Strapi, value: unknown): value is Record<string, string[]> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    Object.entries(value).every(
      ([uid, fields]) =>
        uid.startsWith('api::') &&
        Array.isArray(fields) &&
        fields.every((field) => typeof field === 'string' && isPublicAttribute(strapi, uid, field)),
    )
  );
}

const configController = ({ strapi }: { strapi: Strapi }) => ({
  async saveConfig(ctx: ControllerContext) {
    const { apiKey, pdpUrl } = ctx.request.body;

    if (typeof apiKey !== 'string' || !apiKey.trim()) {
      return ctx.badRequest('API key is required');
    }

    if (typeof pdpUrl !== 'string' || !pdpUrl.trim()) {
      return ctx.badRequest('PDP URL is required');
    }

    try {
      const result = await strapi
        .plugin('permit-strapi')
        .service('config')
        .validateAndSave({ apiKey, pdpUrl });

      ctx.body = result;
    } catch {
      strapi.log.error(`[permit-strapi] saveConfig failed. Check Permit access.`);
      return ctx.badRequest('Unable to save configuration. Check the API key and PDP URL.');
    }
  },

  async getExcludedResources(ctx: ControllerContext) {
    const excludedResources = await strapi
      .plugin('permit-strapi')
      .service('config')
      .getExcludedResources();
    ctx.body = { excludedResources };
  },

  async saveExcludedResources(ctx: ControllerContext) {
    const { excludedResources } = ctx.request.body;

    if (
      !Array.isArray(excludedResources) ||
      !excludedResources.every(
        (uid) =>
          typeof uid === 'string' &&
          uid.startsWith('api::') &&
          Object.hasOwn(strapi.contentTypes, uid),
      )
    ) {
      return ctx.badRequest('excludedResources must be an array');
    }

    await strapi.plugin('permit-strapi').service('config').saveExcludedResources(excludedResources);

    ctx.body = { success: true };
  },

  async deleteConfig(ctx: ControllerContext) {
    const store = await strapi.plugin('permit-strapi').service('config').getStore();
    await store.delete({ key: 'config' });
    strapi.permit = null;
    ctx.body = { success: true };
  },

  async getContentTypes(ctx: ControllerContext) {
    const contentTypes = Object.values(strapi.contentTypes)
      .filter((ct) => ct.kind === 'collectionType' && ct.uid.startsWith('api::'))
      .map((ct) => ({
        uid: ct.uid,
        displayName: ct.info?.displayName || ct.uid,
        apiID: ct.info?.singularName || ct.uid,
      }));

    ctx.body = { contentTypes };
  },

  async syncAllUsers(ctx: ControllerContext) {
    try {
      const result = await strapi.plugin('permit-strapi').service('users').syncAllUsers();
      ctx.body = result;
    } catch {
      return ctx.badRequest('Unable to sync. Check the Permit configuration.');
    }
  },

  async getConfig(ctx: ControllerContext) {
    const config = await strapi.plugin('permit-strapi').service('config').getConfig();

    if (!config) {
      ctx.body = { configured: false };
      return;
    }

    const maskedApiKey = `${'*'.repeat(8)}${config.apiKey.slice(-4)}`;

    ctx.body = {
      configured: true,
      pdpUrl: config.pdpUrl,
      apiKey: maskedApiKey,
    };
  },

  async getUserAttributeMappings(ctx: ControllerContext) {
    const mappings = await strapi
      .plugin('permit-strapi')
      .service('config')
      .getUserAttributeMappings();
    ctx.body = { mappings };
  },

  async saveUserAttributeMappings(ctx: ControllerContext) {
    const { mappings } = ctx.request.body;

    if (
      !Array.isArray(mappings) ||
      !mappings.every(
        (field) =>
          typeof field === 'string' &&
          isPublicAttribute(strapi, 'plugin::users-permissions.user', field),
      )
    ) {
      return ctx.badRequest('mappings must be an array of field names');
    }

    const configService = strapi.plugin('permit-strapi').service('config');
    await configService.saveUserAttributeMappings(mappings);

    const excludedResources = await configService.getExcludedResources();
    await configService.syncResourcesToPermit(excludedResources);

    ctx.body = { success: true };
  },

  async getResourceAttributeMappings(ctx: ControllerContext) {
    const mappings = await strapi
      .plugin('permit-strapi')
      .service('config')
      .getResourceAttributeMappings();
    ctx.body = { mappings };
  },

  async saveResourceAttributeMappings(ctx: ControllerContext) {
    const { mappings } = ctx.request.body;

    if (!isResourceMapping(strapi, mappings)) {
      return ctx.badRequest('mappings must be an object of { uid: string[] }');
    }

    const configService = strapi.plugin('permit-strapi').service('config');
    await configService.saveResourceAttributeMappings(mappings);

    const excludedResources = await configService.getExcludedResources();
    await configService.syncResourcesToPermit(excludedResources);

    ctx.body = { success: true };
  },

  async getContentTypeFields(ctx: ControllerContext) {
    const { uid } = ctx.params;

    const ct = strapi.contentTypes[uid];

    if (!ct) {
      return ctx.notFound(`Content type ${uid} not found`);
    }

    const scalarTypes = [
      'string',
      'text',
      'richtext',
      'email',
      'uid',
      'enumeration',
      'integer',
      'biginteger',
      'float',
      'decimal',
      'boolean',
      'date',
      'datetime',
      'time',
      'json',
      'relation',
    ];

    const fields = Object.entries(ct.attributes || {})
      .filter(([, attr]) => !attr.private && scalarTypes.includes(attr.type))
      .map(([name, attr]) => ({
        name,
        type: attr.type,
      }));

    ctx.body = { fields };
  },

  async getUserFields(ctx: ControllerContext) {
    const userCt = strapi.contentTypes['plugin::users-permissions.user'];
    if (!userCt) {
      return ctx.notFound('User content type not found');
    }

    const scalarTypes = [
      'string',
      'text',
      'email',
      'enumeration',
      'integer',
      'biginteger',
      'float',
      'decimal',
      'boolean',
      'date',
      'datetime',
      'time',
      'relation',
    ];

    const fields = Object.entries(userCt.attributes || {})
      .filter(
        ([name, attr]) =>
          scalarTypes.includes(attr.type) &&
          isPublicAttribute(strapi, 'plugin::users-permissions.user', name),
      )
      .map(([name, attr]) => ({
        name,
        type: attr.type,
      }));

    ctx.body = { fields };
  },
});

export default configController;
