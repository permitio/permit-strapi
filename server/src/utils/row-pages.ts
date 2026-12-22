import type { Entity, FindManyParams, Query } from '#server/strapi';

const PAGE_SIZE = 500;

/** Yields all rows in pages by ID, so rows that come and go meanwhile never shift a page. */
export async function* rowPages<Row extends Entity>(
  query: Query<Row>,
  params: Pick<FindManyParams, 'populate' | 'select'>,
): AsyncGenerator<Row[]> {
  let last: number | string = 0;
  for (;;) {
    const page = await query.findMany({
      ...params,
      where: { id: { $gt: last } },
      orderBy: { id: 'asc' },
      limit: PAGE_SIZE,
    });
    const end = page.at(-1);
    if (!end) return;
    yield page;
    last = end.id;
  }
}
