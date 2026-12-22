import { describe, expect, it } from 'vitest';
import type { Entity } from '#server/strapi';
import {
  article,
  type Check,
  create,
  type GateOptions,
  remove,
  setupGate,
  update,
} from '#server/test/gate';
import { ARTICLE, contentType, USER } from '#server/test/host';

const PUBLISHED = '2026-01-01T00:00:00.000Z';
const euOnly = ({ attributes }: Check) => attributes?.['region'] === 'eu';
const all = () => true;

describe('without mapped fields', () => {
  it.each([
    ['update', { id: 'doc1' }, 'doc1'],
    ['delete', { id: 'doc1' }, 'doc1'],
    ['archive', { documentId: 'doc1' }, 'doc1'],
    ['create', {}, undefined],
    ['archiveAll', {}, undefined],
  ])('checks %s with the document ID when there is one', async (action, params, key) => {
    const gate = setupGate({ allow: all });
    await gate.request({ action, params });
    expect(gate.checks).toEqual([
      { user: 'strapi-1', action, type: 'article', ...(key && { key }) },
    ]);
  });

  it.each([
    ['/authors/:id/articles/:documentId', { id: 'doc1', documentId: 'doc2' }, 'doc2'],
    ['/authors/:id/articles/:slug', { id: 'doc1', slug: 'doc2' }, 'doc2'],
    [String.raw`/:lang/articles/:id(\w+)`, { lang: 'doc1', id: 'doc2' }, 'doc2'],
    ['/articles/:id/comments/:documentId', { id: 'doc2', documentId: 'doc1' }, 'doc2'],
    ['/authors/:id/:slug', { id: 'doc1', slug: 'doc2' }, undefined],
    ['/articles/:id', { 0: 'articles/doc2', id: 'doc2' }, 'doc2'],
  ])('finds the document ID in the path %s', async (path, params, key) => {
    const gate = setupGate({ allow: all });
    await gate.request({ action: 'findOne', path, params });
    expect(gate.checks).toEqual([
      { user: 'strapi-1', action: 'findOne', type: 'article', ...(key && { key }) },
    ]);
  });

  it('checks a create by type, although its route has an ID', async () => {
    const gate = setupGate({ allow: ({ key }) => key === 'doc1' });
    expect((await gate.request(create({}, { params: { id: 'doc1' } }))).status).toBe(403);
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'create', type: 'article' }]);
  });

  it('denies the document that Permit denies', async () => {
    const gate = setupGate({ allow: ({ key }) => key !== 'doc1' });
    expect((await gate.request(update({}))).status).toBe(403);
    expect(gate.controller).not.toHaveBeenCalled();
  });

  it('checks an action without route parameters by type', async () => {
    const gate = setupGate();
    const ctx = await gate.request({ action: 'archive', params: undefined as never });
    expect(ctx.status).toBe(403);
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'archive', type: 'article' }]);
  });
});

describe('reads without mapped fields', () => {
  const stored = { rebacConfig: { [ARTICLE]: { enabled: true, creatorRole: '' } } };

  it('checks one document before the controller, also with relationships', async () => {
    const gate = setupGate({ allow: ({ key }) => key === 'doc2', stored });
    const ctx = await gate.request({ action: 'findOne', params: { id: 'doc1' } });
    expect(ctx.status).toBe(403);
    expect(gate.controller).not.toHaveBeenCalled();
  });

  it('checks a list by type, although its route has an ID', async () => {
    const gate = setupGate({ allow: all });
    await gate.request({ action: 'find', params: { id: 'author1' } });
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'find', type: 'article' }]);
  });
});

describe('create with mapped fields', () => {
  const types = [
    contentType(ARTICLE, {
      region: { type: 'string', default: 'eu' },
      tier: { type: 'string', default: () => 'basic' },
      note: { type: 'string', writable: false },
      extra: { type: 'json', default: '{}' },
      owner: { type: 'relation', relation: 'manyToOne', target: USER },
      editors: { type: 'relation', relation: 'manyToMany', target: USER },
      createdAt: { type: 'datetime' },
      updatedAt: { type: 'datetime' },
      publishedAt: { type: 'datetime' },
      documentId: { type: 'string' },
      id: { type: 'integer' },
    }),
  ];
  const mapped = {
    [ARTICLE]: ['region', 'tier', 'note', 'owner', 'editors', 'documentId', 'id'],
  };
  const rows = { [USER]: [{ id: 1, documentId: 'ann' }] };
  const setup = (options: GateOptions = {}) =>
    setupGate({ allow: all, mapped, types, rows, ...options });

  it('sends the submitted values and the defaults, without a key', async () => {
    const gate = setup();
    await gate.request(create({ region: 'us', owner: 'ann', title: 'not mapped' }));
    expect(gate.checks).toEqual([
      {
        user: 'strapi-1',
        action: 'create',
        type: 'article',
        attributes: { region: 'us', tier: 'basic', ownerId: 1, editorsIds: [] },
      },
    ]);
  });

  it('leaves out a default that null replaces', async () => {
    const gate = setup();
    await gate.request(create({ region: null }));
    expect(gate.attributesOf('create')).toEqual([{ tier: 'basic', editorsIds: [] }]);
  });

  it('ignores values that Strapi does not take from a request', async () => {
    const gate = setup();
    const dates = { createdAt: PUBLISHED, updatedAt: PUBLISHED, publishedAt: PUBLISHED };
    const data = { note: 'forged', id: 5, documentId: 'forged', ...dates };
    await gate.request(create(data));
    expect(gate.attributesOf('create')).toEqual([{ region: 'eu', tier: 'basic', editorsIds: [] }]);
  });

  it.each([undefined, 'text', []])('uses the defaults for the body %o', async (body) => {
    const gate = setup();
    const run = create(undefined);
    await gate.request({ ...run, request: { url: '', method: 'POST', headers: {}, body } });
    expect(gate.attributesOf('create')).toEqual([{ region: 'eu', tier: 'basic', editorsIds: [] }]);
  });

  it('denies what the policy denies', async () => {
    const gate = setup({ allow: euOnly });
    expect((await gate.request(create({ region: 'us' }))).status).toBe(403);
    expect((await gate.request(create({ region: 'eu' }))).status).toBe(200);
    expect(gate.controller).toHaveBeenCalledOnce();
  });

  it.each([{ region: 5 }, { owner: 99 }, { editors: { set: null } }])(
    'refuses %o, whose stored form is not certain',
    async (data) => {
      const gate = setup();
      expect((await gate.request(create(data))).status).toBe(403);
      expect(gate.checks).toEqual([]);
      expect(gate.log.error).not.toHaveBeenCalled();
    },
  );

  it('refuses a default whose stored form is not certain, unless a value replaces it', async () => {
    const gate = setup({ mapped: { [ARTICLE]: ['extra'] } });
    expect((await gate.request(create({}))).status).toBe(403);
    expect((await gate.request(create({ extra: { a: 1 } }))).status).toBe(200);
  });

  it.each([[[]], ['text'], [5]])('answers 400 for the data %o', async (data) => {
    const gate = setup();
    expect((await gate.request(create(data))).status).toBe(400);
    expect(gate.controller).not.toHaveBeenCalled();
  });

  it('answers with a 503 when a related row cannot be read', async () => {
    const gate = setup();
    gate.query(USER).findOne.mockRejectedValue(new Error('database down'));
    expect((await gate.request(create({ owner: 1 }))).status).toBe(503);
  });
});

describe('stored documents with mapped fields', () => {
  const mapped = { [ARTICLE]: ['region'] };
  const setup = (rows: Entity[], options: GateOptions = {}) =>
    setupGate({ allow: euOnly, mapped, rows: { [ARTICLE]: rows }, ...options });

  it('checks an update on the stored row and on the row as it will be', async () => {
    const gate = setup([article(1, { region: 'eu' })], { allow: all });
    await gate.request(update({ region: 'us' }));
    expect(gate.checks.map(({ key, attributes }) => [key, attributes])).toEqual([
      ['doc1', { region: 'eu' }],
      ['doc1', { region: 'us' }],
    ]);
  });

  it.each([
    ['out of the policy', 'eu', { region: 'us' }, 403],
    ['into the policy', 'us', { region: 'eu' }, 403],
    ['within the policy', 'eu', { region: 'eu' }, 200],
    ['without the field', 'eu', { title: 'x' }, 200],
    ['without the field, when denied', 'us', { title: 'x' }, 403],
  ])('decides on an update %s', async (_name, region, data, status) => {
    const gate = setup([article(1, { region })]);
    expect((await gate.request(update(data))).status).toBe(status);
    expect(gate.controller).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
  });

  it.each(['delete', 'publish'])('checks %s on the stored rows only', async (action) => {
    const gate = setup([article(1, { region: 'eu' })]);
    expect((await gate.request(remove({ action, data: { region: 'us' } }))).status).toBe(200);
    expect(gate.attributesOf(action)).toEqual([{ region: 'eu' }]);
  });

  it('checks the future draft of a type with drafts, or else a new one', async () => {
    const drafts = { options: { draftAndPublish: true } };
    const types = [contentType(ARTICLE, { region: { type: 'string' } }, drafts)];
    const published = {
      ...article(2, { region: 'live', publishedAt: PUBLISHED, locale: null }),
      documentId: 'doc1',
    };
    const draft = article(1, { region: 'draft', publishedAt: null, locale: null });
    const both = setup([draft, published], { allow: all, types });
    await both.request(update({ title: 'x' }));
    const one = setup([published], { allow: all, types });
    await one.request(update({ title: 'x' }));
    const regions = [both, one].map((gate) =>
      gate.attributesOf('update').map((attributes) => attributes?.['region']),
    );
    expect(regions).toEqual([
      ['draft', 'live', 'draft'],
      ['live', undefined],
    ]);
  });

  it.each([
    ['the draft', 'us', 'eu'],
    ['the published version', 'eu', 'us'],
  ])('denies when %s is denied', async (_name, draft, published) => {
    const rows = [
      article(1, { region: draft, publishedAt: null }),
      { ...article(2, { region: published, publishedAt: PUBLISHED }), documentId: 'doc1' },
    ];
    const gate = setup(rows);
    expect((await gate.request(remove())).status).toBe(403);
    expect((await gate.request(update({ title: 'x' }))).status).toBe(403);
    expect(gate.controller).not.toHaveBeenCalled();
  });

  it.each([update({ title: 'x' }), remove()])('answers 404 for a missing document', async (run) => {
    const gate = setup([article(2, { region: 'eu' })]);
    expect((await gate.request(run)).status).toBe(404);
    expect(gate.checks).toEqual([]);
    expect(gate.controller).not.toHaveBeenCalled();
    expect(gate.log.error).not.toHaveBeenCalled();
  });

  it('checks the stored rows of the document in the path, not of its parent', async () => {
    const gate = setup([article(1, { region: 'eu' }), article(2, { region: 'us' })]);
    const path = '/authors/:id/articles/:documentId';
    const params = { id: 'doc1', documentId: 'doc2' };
    expect((await gate.request(update({ title: 'x' }, { path, params }))).status).toBe(403);
    expect(gate.controller).not.toHaveBeenCalled();
  });

  it('does not find a document by another spelling of its ID, as MySQL does', async () => {
    const gate = setup([], { allow: all });
    gate.query(ARTICLE).findMany.mockResolvedValue([article(1, { region: 'eu' })]);
    for (const [id, status] of [
      ['DOC1', 404],
      ['doc1', 200],
    ] as const) {
      expect((await gate.request(remove({ params: { id } }))).status).toBe(status);
    }
  });

  it('checks an action without a document ID by type', async () => {
    const gate = setup([]);
    expect((await gate.request(remove({ action: 'archiveAll', params: {} }))).status).toBe(403);
    expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'archiveAll', type: 'article' }]);
  });

  it('checks every row of a document with more than 500', async () => {
    const rows = Array.from({ length: 501 }, (_, index) => ({
      ...article(index + 1, { region: index === 500 ? 'us' : 'eu' }),
      documentId: 'doc1',
    }));
    const gate = setup(rows);
    expect((await gate.request(remove())).status).toBe(403);
    expect(gate.permit.bulkCheck.mock.calls.map(([checks]) => checks.length)).toEqual([500, 1]);
  });

  it('answers with a 503 when Permit answers for fewer rows', async () => {
    const gate = setup([article(1, { region: 'eu' })]);
    gate.permit.bulkCheck.mockResolvedValue([]);
    expect((await gate.request(remove())).status).toBe(503);
  });
});
