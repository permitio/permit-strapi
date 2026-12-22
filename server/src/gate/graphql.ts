import type { AuthConfig, AuthInfo, FieldMiddleware, Strapi } from '#server/strapi';
import { forbidden } from '#server/gate/errors';

/** The UID of the type behind a relation field of a component, or undefined for other fields. */
function componentRelation(strapi: Strapi, typeName: string, fieldName: string) {
  const component = Object.values(strapi.components).find(({ globalId }) => globalId === typeName);
  // A field of several documents also has a `_connection` field, which a relation can be named like.
  return [fieldName, fieldName.replace(/_connection$/u, '')]
    .map((name) => component?.attributes[name])
    .find((attribute) => attribute?.type === 'relation')?.target;
}

interface GraphqlChecks {
  /** Rejects unless Permit allows the scope. */
  authorize(auth: AuthInfo | undefined, config: AuthConfig): Promise<void>;
  /** Rejects unless the user may change what the data changes outside its own document. */
  authorizeData(auth: AuthInfo | undefined, uid: string, data: unknown): Promise<void>;
}

/** Runs a check before the resolver of a field. */
function guard(
  check: (auth: AuthInfo | undefined, args: Record<string, unknown>) => Promise<void>,
): FieldMiddleware {
  return async (parent, args, context, info, next) => {
    try {
      await check(context.state.auth, args);
    } catch {
      // As Strapi answers for other relations. A missing decision is on record by now.
      throw forbidden();
    }
    return next(parent, args, context, info);
  };
}

/**
 * Adds the checks to GraphQL fields that `verify` does not make.
 *
 * - Relations of a component: Permit decides on them as on the relations of a content type.
 * - The data of a mutation: `verify` only gets the scope, so it cannot see what else the data
 *   changes.
 */
export function guardGraphql(strapi: Strapi, checks: GraphqlChecks): void {
  const guardRelation = (target: string) =>
    guard((auth) => checks.authorize(auth, { scope: `${target}.find` }));
  const guardData = (uid: string) =>
    guard((auth, args) => checks.authorizeData(auth, uid, args['data']));

  // A Nexus plugin adds to what the app configures for a field. `resolversConfig` would replace it.
  strapi
    .plugin('graphql')
    ?.service('extension')
    .use(({ nexus }) => ({
      plugins: [
        nexus.plugin({
          name: 'permit-strapi',
          onCreateFieldResolver({ parentTypeConfig, fieldConfig }) {
            const { name, extensions } = fieldConfig;
            if (parentTypeConfig.name === 'Mutation') {
              const uid = extensions?.strapi?.contentType?.uid;
              return uid?.startsWith('api::') ? guardData(uid) : undefined;
            }
            const target = componentRelation(strapi, parentTypeConfig.name, name);
            return target === undefined ? undefined : guardRelation(target);
          },
        }),
      ],
    }));
}
