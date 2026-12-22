import { describe, expect, it } from 'vitest';
import { article, type Check, GUIDE, HOMEPAGE, setupGate } from '#server/test/gate';
import { ARTICLE, contentType, USER } from '#server/test/host';

const euOnly = ({ attributes }: Check) => attributes?.['region'] === 'eu';
const eu = article(1, { region: 'eu', title: 'EU' });
const us = article(2, { region: 'us', title: 'US' });

const setup = (options: Parameters<typeof setupGate>[0] = {}) =>
  setupGate({
    allow: euOnly,
    mapped: { [ARTICLE]: ['region'], [GUIDE]: ['region'], [HOMEPAGE]: ['region'] },
    rows: { [ARTICLE]: [eu, us] },
    ...options,
  });

describe('lists', () => {
  it('returns the rows that Permit allows, in their order and as they were', async () => {
    const third = article(3, { region: 'eu' });
    const gate = setup({ rows: { [ARTICLE]: [eu, us, third] } });
    const returned = [{ id: 3, documentId: 'doc3', title: 'x' }, article(2), article(1)];
    const ctx = await gate.read(returned);
    expect(ctx.status).toBe(200);
    expect(ctx.body).toEqual({ data: [returned[0], returned[2]], meta: {} });
    expect(gate.checks).toEqual([
      {
        user: 'strapi-1',
        action: 'find',
        type: 'article',
        key: 'doc3',
        attributes: { region: 'eu' },
      },
      {
        user: 'strapi-1',
        action: 'find',
        type: 'article',
        key: 'doc2',
        attributes: { region: 'us' },
      },
      {
        user: 'strapi-1',
        action: 'find',
        type: 'article',
        key: 'doc1',
        attributes: { region: 'eu' },
      },
    ]);
  });

  it('decides on the stored attributes, not on the returned ones', async () => {
    const ctx = await setup().read([{ ...article(2), region: 'eu' }]);
    expect(ctx.body).toEqual({ data: [], meta: {} });
  });

  it('accepts the rows of the v4 response format', async () => {
    const row = { id: 1, documentId: 'doc1', attributes: { title: 'EU' } };
    expect((await setup().read([row])).body).toEqual({ data: [row], meta: {} });
  });

  it('accepts row IDs that are text', async () => {
    const gate = setup({ rows: { [ARTICLE]: [{ ...eu, id: '1' }] } });
    const ctx = await gate.read([{ id: '1', documentId: 'doc1' }]);
    expect(ctx.body).toEqual({ data: [{ id: '1', documentId: 'doc1' }], meta: {} });
  });

  it('sends mapped relations', async () => {
    const owned = article(1, { owner: { id: 7 }, editors: [{ id: 8 }] });
    const gate = setup({
      mapped: { [ARTICLE]: ['owner', 'editors'] },
      rows: { [ARTICLE]: [owned], [USER]: [] },
    });
    await gate.read([article(1)]);
    expect(gate.attributesOf('find')).toEqual([{ ownerId: 7, editorsIds: [8] }]);
  });

  describe('loading rows', () => {
    const types = [
      contentType(ARTICLE, {
        region: { type: 'string' },
        body: { type: 'richtext' },
        link: { type: 'component' },
        zone: { type: 'dynamiczone' },
        cover: { type: 'media' },
        owner: { type: 'relation', relation: 'manyToOne', target: USER },
        editors: { type: 'relation', relation: 'manyToMany', target: USER },
        subject: { type: 'relation', relation: 'morphToOne' },
      }),
    ];
    const row = article(1, { region: 'eu', owner: { id: 7 }, subject: { id: 9 } });

    it('only loads what Permit receives', async () => {
      const mapped = { [ARTICLE]: ['region', 'link', 'zone', 'cover', 'owner'] };
      const gate = setup({ types, mapped, rows: { [ARTICLE]: [row] } });
      await gate.read([article(1)]);
      expect(gate.query(ARTICLE).findMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: { $in: [1] } },
        select: ['id', 'documentId', 'region'],
        populate: { owner: { select: ['id'] } },
      });
      expect(gate.attributesOf('find')).toEqual([{ region: 'eu', ownerId: 7 }]);
    });

    it('loads whole rows for a polymorphic relation, which Strapi cannot select', async () => {
      const mapped = { [ARTICLE]: ['region', 'subject'] };
      const gate = setup({ types, mapped, rows: { [ARTICLE]: [row] } });
      await gate.read([article(1)]);
      expect(gate.query(ARTICLE).findMany).toHaveBeenCalledExactlyOnceWith({
        where: { id: { $in: [1] } },
        populate: ['region', 'subject'],
      });
      expect(gate.attributesOf('find')).toEqual([{ region: 'eu', subjectId: 9 }]);
    });
  });

  it.each([
    [
      { page: 1, pageSize: 25, pageCount: 9, total: 200 },
      { page: 1, pageSize: 25 },
    ],
    [
      { start: 0, limit: 25, total: 200 },
      { start: 0, limit: 25 },
    ],
  ])('removes the totals from %o', async (pagination, expected) => {
    const ctx = await setup().request({
      controller: (context) => {
        context.body = { data: [article(1)], meta: { pagination, other: 1 } };
      },
    });
    expect(ctx.body).toEqual({
      data: [article(1)],
      meta: { pagination: expected, other: 1 },
    });
  });

  it.each([undefined, null, 'text', { pagination: null }])('keeps the meta %o', async (meta) => {
    const ctx = await setup().request({
      controller: (context) => {
        context.body = { data: [], meta };
      },
    });
    expect(ctx.body).toEqual({ data: [], meta });
  });

  it('does not ask Permit about an empty list', async () => {
    const gate = setup();
    expect((await gate.read([])).body).toEqual({ data: [], meta: {} });
    expect(gate.permit.bulkCheck).not.toHaveBeenCalled();
  });

  it('decides on long lists in parts of 500', async () => {
    const rows = Array.from({ length: 1201 }, (_, index) =>
      article(index + 1, { region: index % 2 ? 'us' : 'eu' }),
    );
    const gate = setup({ rows: { [ARTICLE]: rows } });
    const ctx = await gate.read(rows.map(({ id }) => article(Number(id))));
    expect((ctx.body as { data: unknown[] }).data).toHaveLength(601);
    expect(gate.permit.bulkCheck.mock.calls.map(([checks]) => checks.length)).toEqual([
      500, 500, 201,
    ]);
    expect(gate.query(ARTICLE).findMany).toHaveBeenCalledTimes(3);
  });

  it('splits the check of long texts, which the PDP would refuse, and keeps the order', async () => {
    const long = 'é'.repeat(300_000);
    const rows = ['eu', 'us', 'eu', 'us', 'eu'].map((region, index) =>
      article(index + 1, { region, title: long }),
    );
    const mapped = { [ARTICLE]: ['region', 'title'] };
    const gate = setup({ mapped, rows: { [ARTICLE]: rows } });
    const ctx = await gate.read(rows.map(({ id }) => article(Number(id))));
    expect(ctx.body).toEqual({ data: [article(1), article(3), article(5)], meta: {} });
    expect(gate.permit.bulkCheck.mock.calls.map(([checks]) => checks.length)).toEqual([2, 2, 1]);
  });

  it('decides on a row that is too long for the limit on its own', async () => {
    const rows = [article(1, { region: 'eu', title: 'a'.repeat(1_600_000) }), us];
    const mapped = { [ARTICLE]: ['region', 'title'] };
    const gate = setup({ mapped, rows: { [ARTICLE]: rows } });
    expect((await gate.read([article(1), article(2)])).body).toEqual({
      data: [article(1)],
      meta: {},
    });
    expect(gate.permit.bulkCheck.mock.calls.map(([checks]) => checks.length)).toEqual([1, 1]);
  });

  it('decides by instance when relationships are enabled, without mapped fields', async () => {
    const gate = setup({
      allow: ({ key }) => key === 'doc2',
      mapped: {},
      stored: { rebacConfig: { [ARTICLE]: { enabled: true, creatorRole: '' } } },
    });
    const ctx = await gate.read([article(1), article(2)]);
    expect(ctx.body).toEqual({ data: [article(2)], meta: {} });
    expect(gate.checks[0]).toEqual({
      user: 'strapi-1',
      action: 'find',
      type: 'article',
      key: 'doc1',
    });
  });

  it('decides by type when relationships are disabled', async () => {
    const gate = setup({
      mapped: {},
      stored: { rebacConfig: { [ARTICLE]: { enabled: false, creatorRole: '' } } },
    });
    expect((await gate.read([article(1)])).status).toBe(403);
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'find', type: 'article' }]);
  });
});

describe('single rows', () => {
  it('returns an allowed row', async () => {
    const ctx = await setup().read(article(1), { action: 'findOne' });
    expect([ctx.status, ctx.body]).toEqual([200, { data: article(1), meta: {} }]);
  });

  it('answers 403 instead of a denied row', async () => {
    const ctx = await setup().read(article(2), { action: 'findOne' });
    expect(ctx.status).toBe(403);
    expect(ctx.body).toMatchObject({ data: null, error: { name: 'ForbiddenError' } });
  });

  it('decides on the version that is returned', async () => {
    const draft = { ...article(3, { region: 'eu' }), documentId: 'doc2' };
    const gate = setup({ rows: { [ARTICLE]: [us, draft] } });
    const one = { action: 'findOne', params: { id: 'doc2' } };
    expect((await gate.read({ id: 3, documentId: 'doc2' }, one)).status).toBe(200);
    expect((await gate.read({ id: 2, documentId: 'doc2' }, one)).status).toBe(403);
  });

  it('covers a single type', async () => {
    const gate = setup({ rows: { [HOMEPAGE]: [us] } });
    expect((await gate.read(article(2), { uid: HOMEPAGE })).status).toBe(403);
  });

  it('checks the document before the controller when no field is mapped', async () => {
    const gate = setup({ mapped: {}, allow: ({ key }) => key === 'doc1' });
    const one = (id: string) => gate.request({ action: 'findOne', params: { id } });
    expect((await one('doc1')).status).toBe(200);
    expect((await one('doc2')).status).toBe(403);
    expect(gate.controller).toHaveBeenCalledOnce();
    expect(gate.checks).toEqual([
      { user: 'strapi-1', action: 'findOne', type: 'article', key: 'doc1' },
      { user: 'strapi-1', action: 'findOne', type: 'article', key: 'doc2' },
    ]);
  });
});

describe('responses without rows', () => {
  it.each([
    [200, { data: null, meta: {} }],
    [200, undefined],
    [300, { error: 'choose' }],
    [404, { error: 'missing' }],
    [302, 'moved'],
  ])('keeps a %i with %o', async (status, body) => {
    const gate = setup();
    const ctx = await gate.request({
      controller: (context) => {
        context.status = status;
        context.body = body;
      },
    });
    expect([ctx.status, ctx.body]).toEqual([status, body]);
    expect(gate.checks).toEqual([]);
  });
});

describe('failing closed', () => {
  it.each([
    ['a list as the body', [article(1)]],
    ['text', 'secret'],
    ['another key', { data: [article(1)], included: ['secret'] }],
    ['no data', { results: [article(1)] }],
    ['only meta', { meta: { secret: true } }],
    ['text as data', { data: 'secret' }],
    ['a row without an ID', { data: [{ documentId: 'doc1' }] }],
    ['a row with an empty ID', { data: [{ id: '', documentId: 'doc1' }] }],
    ['a row with an odd ID', { data: [{ id: { $gt: 0 }, documentId: 'doc1' }] }],
    ['a row without a document ID', { data: [{ id: 1 }] }],
    ['a row with an empty document ID', { data: [{ id: 1, documentId: '' }] }],
    ['a row that is null', { data: [null] }],
    ['a row that is not stored', { data: [article(9)] }],
    ['a row of another document', { data: [{ id: 1, documentId: 'doc2' }] }],
  ])('answers with a 503 for %s', async (name, body) => {
    const gate = setup({ allow: () => true });
    const ctx = await gate.request({
      controller: (context) => {
        context.body = body;
      },
    });
    expect(ctx.status).toBe(503);
    expect(JSON.stringify(ctx.body)).not.toMatch(/secret|doc1/u);
    const isLookedUp = name === 'a row that is not stored' || name === 'a row of another document';
    expect(gate.query(ARTICLE).findMany).toHaveBeenCalledTimes(isLookedUp ? 1 : 0);
    expect(gate.log.error).toHaveBeenCalledOnce();
  });

  it('answers with a 503 when Permit answers for fewer rows', async () => {
    const gate = setup();
    gate.permit.bulkCheck.mockResolvedValue([true]);
    expect((await gate.read([article(1), article(2)])).status).toBe(503);
  });

  it('answers with a 503 when Permit fails', async () => {
    const gate = setup();
    gate.permit.bulkCheck.mockRejectedValue(new Error('down'));
    const ctx = await gate.read([article(1)]);
    expect(ctx.status).toBe(503);
    expect(ctx.body).toMatchObject({ data: null });
  });

  it('only takes true for a permission', async () => {
    const gate = setup();
    gate.permit.bulkCheck.mockResolvedValue(['true', 1] as unknown as boolean[]);
    expect((await gate.read([article(1), article(2)])).body).toEqual({ data: [], meta: {} });
  });

  it('answers with a 503 when a mapped field cannot be read', async () => {
    const gate = setup({ rows: { [ARTICLE]: [article(1, { region: 5 })] }, allow: () => true });
    expect((await gate.read([article(1)])).status).toBe(503);
  });
});
