import type { ContentType } from '#admin/api/types';

const kinds = { collectionType: 'Collection type', singleType: 'Single type' };

/** The kind of a content type and the key of its resource in Permit. */
export const TypeSummary = ({ type }: { type: ContentType }) => (
  <>
    {kinds[type.kind]} · Permit key: <code>{type.key}</code>
  </>
);
