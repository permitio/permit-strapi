import type { IPermitClient, IResource, IUser } from 'permitio';
import type { Entity, RequestContext, Strapi } from '#server/strapi';
import { extractAttributes } from '#server/utils/attributes';

function deriveAction(method: string, hasId: boolean) {
  if (method === 'GET' || method === 'HEAD') return hasId ? 'findOne' : 'find';
  if (method === 'POST') return 'create';
  if (method === 'PUT' || method === 'PATCH') return 'update';
  if (method === 'DELETE') return 'delete';
  return null;
}

function unavailable(ctx: RequestContext, strapi: Strapi) {
  strapi.log.error(
    '[permit-strapi] Authorization unavailable. Check the PDP and attribute mappings.',
  );
  ctx.status = 503;
  ctx.body = {
    data: null,
    error: { status: 503, name: 'ServiceUnavailableError', message: 'Authorization unavailable' },
  };
}

interface ListResponse {
  data: { documentId: string }[];
  meta?: { pagination?: { total: number } };
}

function isListResponse(body: unknown): body is ListResponse {
  return (
    typeof body === 'object' &&
    body !== null &&
    'data' in body &&
    Array.isArray(body.data) &&
    body.data.every((entry) => typeof entry?.documentId === 'string' && entry.documentId)
  );
}

interface ListCheck {
  strapi: Strapi;
  permit: IPermitClient;
  uid: string;
  type: string;
  user: IUser | string;
  fields: string[];
}

async function filterList(ctx: RequestContext, check: ListCheck) {
  const { strapi, permit, uid, type, user, fields } = check;
  if (ctx.status !== 200) return;
  const { body } = ctx;
  if (!isListResponse(body)) return unavailable(ctx, strapi);
  if (body.data.length === 0) return;

  const records = await strapi.db.query(uid).findMany({
    where: { documentId: { $in: body.data.map((entry) => entry.documentId) } },
    populate: fields,
  });
  const byDocument = new Map<string, Entity>();
  for (const record of records) {
    // Draft and published rows share a document ID. Match the first row, like findOne.
    if (record.documentId && !byDocument.has(record.documentId)) {
      byDocument.set(record.documentId, record);
    }
  }

  const checks = body.data.map(({ documentId }) => {
    const full = byDocument.get(documentId);
    if (!full) throw new Error('Missing document for authorization');
    return {
      user,
      action: 'find',
      resource: { type, key: documentId, attributes: extractAttributes(full, fields) },
    };
  });
  const results = await permit.bulkCheck(checks);
  if (results.length !== checks.length) return unavailable(ctx, strapi);
  const allowed = body.data.filter((_, index) => results[index] === true);
  if (body.meta?.pagination) body.meta.pagination.total = allowed.length;
  ctx.body = { ...body, data: allowed };
}

async function resolveUser(strapi: Strapi, id: string | number, fields: string[]) {
  const key = `strapi-${id}`;
  if (fields.length === 0) return key;
  const entity = await strapi.db.query('plugin::users-permissions.user').findOne({
    where: { id },
    populate: fields,
  });
  if (!entity) throw new Error('Missing user for authorization');
  return { key, attributes: { ...extractAttributes(entity, fields), strapiId: id } };
}

/**
 * Enforce actions on configured content types for Users & Permissions bearer requests.
 * An unavailable decision must never expose the controller's unfiltered response.
 */
const permitAuthMiddleware =
  ({ strapi }: { strapi: Strapi }) =>
  async (ctx: RequestContext, next: () => Promise<void>) => {
    const { permit } = strapi;
    const { url, headers, method } = ctx.request;
    const token = headers.authorization?.match(/^Bearer\s+(?<token>\S+)$/iu)?.groups?.['token'];
    if (!permit || !token || !url.startsWith('/api/')) return next();

    const path = url.split('?')[0] ?? '';
    const [, slug, documentId] = path.split('/').filter(Boolean);
    const action = deriveAction(method, Boolean(documentId));
    if (!slug || !action) return next();

    const contentType = Object.values(strapi.contentTypes).find(
      (entry) =>
        entry.uid.startsWith('api::') &&
        (entry.info.pluralName === slug || entry.info.singularName === slug),
    );
    if (!contentType) return next();
    const { uid } = contentType;
    const type = uid.split('::')[1]?.split('.')[0];
    if (!type) return unavailable(ctx, strapi);

    // The global middleware runs before Strapi populates ctx.state.user.
    let id: number | string;
    try {
      ({ id } = await strapi.plugin('users-permissions').service('jwt').verify(token));
    } catch {
      // Bearer credentials may be a Strapi API token rather than a user JWT.
      return next();
    }

    let listCheck: ListCheck | undefined;
    try {
      const config = strapi.plugin('permit-strapi').service('config');
      if ((await config.getExcludedResources()).includes(uid)) return next();
      const user = await resolveUser(strapi, id, await config.getUserAttributeMappings());
      const fields = (await config.getResourceAttributeMappings())[uid] ?? [];
      if (action === 'find' && fields.length > 0) {
        listCheck = { strapi, permit, uid, type, user, fields };
      } else {
        const resource: IResource | string = documentId ? { type, key: documentId } : type;
        if (typeof resource === 'object' && fields.length > 0) {
          const record = await strapi.db.query(uid).findOne({
            where: { documentId },
            populate: fields,
          });
          if (!record) return unavailable(ctx, strapi);
          resource.attributes = extractAttributes(record, fields);
        }
        if ((await permit.check(user, action, resource)) !== true) {
          ctx.status = 403;
          ctx.body = {
            data: null,
            error: {
              status: 403,
              name: 'ForbiddenError',
              message: 'You are not authorized to perform this action',
              details: {},
            },
          };
          return;
        }
      }
    } catch {
      return unavailable(ctx, strapi);
    }

    // Propagate controller errors normally and never replay a failed request.
    await next();
    if (listCheck) {
      try {
        await filterList(ctx, listCheck);
      } catch {
        unavailable(ctx, strapi);
      }
    }
  };

export default permitAuthMiddleware;
