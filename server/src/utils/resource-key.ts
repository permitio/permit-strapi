const CONTENT_TYPE_UID = /^\w+::(?<folder>[^.]+)\.(?<type>[^.]+)$/u;

/**
 * Returns the Permit resource key of a content type.
 *
 * `api::article.article` is `article` and `api::blog.post` is `blog_post`. Strapi only accepts
 * kebab-case names, so the underscore keeps the keys of different content types apart.
 *
 * @throws {Error} When the value is not a content type UID.
 */
export function resourceKey(uid: string): string {
  const { folder, type } = CONTENT_TYPE_UID.exec(uid)?.groups ?? {};
  if (!folder || !type) throw new Error(`Not a content type UID: ${uid}`);
  return folder === type ? type : `${folder}_${type}`;
}
