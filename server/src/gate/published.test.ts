import { expect, it } from 'vitest';
import type { Entity } from '#server/strapi';
import { article, create, GUIDE, setupGate, update } from '#server/test/gate';
import { ARTICLE, contentType, USER } from '#server/test/host';

const PUBLISHED = '2026-01-01T00:00:00.000Z';
const all = () => true;

const guide = (id: number, documentId: string, more: object = {}): Entity => ({
  id,
  documentId,
  locale: 'en',
  publishedAt: null,
  ...more,
});
const published = { publishedAt: PUBLISHED };
const target = [guide(11, 'target'), guide(12, 'target', published)];
const mapped = { [GUIDE]: ['parent'] };
const run = (data: unknown) => create(data, { uid: GUIDE });

it('is checked as well, because its ID differs', async () => {
  const gate = setupGate({ allow: all, mapped, rows: { [GUIDE]: target } });
  await gate.request(run({ parent: 'target' }));
  expect(gate.attributesOf('create')).toEqual([{ parentId: 11 }, { parentId: 12 }]);
});

it('is empty when the related document is not published', async () => {
  const gate = setupGate({ allow: all, mapped, rows: { [GUIDE]: [guide(11, 'target')] } });
  await gate.request(run({ parent: 'target' }));
  expect(gate.attributesOf('create')).toEqual([{ parentId: 11 }, {}]);
});

it('covers lists, and is left out when it is the same', async () => {
  const TAG = 'api::tag.tag';
  const attributes = {
    tags: { type: 'relation', relation: 'manyToMany', target: TAG },
    owner: { type: 'relation', relation: 'manyToOne', target: USER },
  } as const;
  const gate = setupGate({
    allow: all,
    mapped: { [ARTICLE]: ['tags', 'owner'] },
    types: [
      contentType(ARTICLE, attributes, { options: { draftAndPublish: true } }),
      contentType(TAG, {}, { options: { draftAndPublish: true } }),
    ],
    rows: {
      [TAG]: [article(1, { publishedAt: null }), { ...article(2, published), documentId: 'doc1' }],
      [USER]: [article(5)],
    },
  });
  await gate.request(create({ tags: ['doc1'], owner: 5 }));
  await gate.request(create({ tags: [], owner: 5 }));
  expect(gate.attributesOf('create')).toEqual([
    { tagsIds: [1], ownerId: 5 },
    { tagsIds: [2], ownerId: 5 },
    { tagsIds: [], ownerId: 5 },
  ]);
});

it.each([
  ['to the document itself', 'target', 'en'],
  ['to a row in another locale', 'doc', 'en'],
])('refuses a relation %s, whose published ID is not known', async (_name, id, locale) => {
  const french = guide(13, 'other', { locale: 'fr' });
  const rows = [...target, guide(21, 'doc'), french];
  const gate = setupGate({ allow: all, mapped, rows: { [GUIDE]: rows } });
  const data = { parent: id === 'target' ? 11 : 13 };
  const ctx = await gate.request(update(data, { uid: GUIDE, params: { id }, query: { locale } }));
  expect(ctx.status).toBe(403);
});

it('keeps an existing draft relation in mind when another field changes', async () => {
  const row = guide(21, 'doc', { parent: target[0] });
  const gate = setupGate({ allow: all, mapped, rows: { [GUIDE]: [...target, row] } });
  await gate.request(update({ title: 'x' }, { uid: GUIDE, params: { id: 'doc' } }));
  expect(gate.attributesOf('update')).toEqual([
    { parentId: 11 },
    { parentId: 11 },
    { parentId: 12 },
  ]);
});

it('is not checked for a type without drafts', async () => {
  const attributes = {
    guide: { type: 'relation', relation: 'manyToOne', target: GUIDE },
  } as const;
  const gate = setupGate({
    allow: all,
    mapped: { [ARTICLE]: ['guide'] },
    types: [contentType(ARTICLE, attributes)],
    rows: { [GUIDE]: target },
  });
  await gate.request(create({ guide: 11 }));
  expect(gate.attributesOf('create')).toEqual([{ guideId: 11 }]);
});

it('has the same locale and order as the related drafts', async () => {
  const attributes = {
    guides: { type: 'relation', relation: 'manyToMany', target: GUIDE },
  } as const;
  const gate = setupGate({
    allow: all,
    mapped: { [ARTICLE]: ['guides'] },
    types: [contentType(ARTICLE, attributes, { options: { draftAndPublish: true } })],
    rows: {
      [GUIDE]: [
        guide(14, 'target', { ...published, locale: 'fr' }),
        guide(16, 'second', published),
        ...target,
        guide(15, 'second'),
      ],
    },
  });
  await gate.request(create({ guides: ['target', 'second'] }));
  expect(gate.attributesOf('create')).toEqual([{ guidesIds: [11, 15] }, { guidesIds: [12, 16] }]);
});

it('allows a localized row to relate to a type without locales', async () => {
  const TAG = 'api::tag.tag';
  const drafts = { options: { draftAndPublish: true } };
  const attributes = {
    tag: { type: 'relation', relation: 'manyToOne', target: TAG },
    parent: { type: 'relation', relation: 'manyToOne', target: GUIDE },
    locale: { type: 'string', visible: false },
  } as const;
  const gate = setupGate({
    allow: all,
    mapped: { [GUIDE]: ['tag', 'parent'] },
    types: [contentType(GUIDE, attributes, drafts), contentType(TAG, {}, drafts)],
    rows: {
      [GUIDE]: [guide(21, 'doc')],
      [TAG]: [
        article(1, { publishedAt: null, locale: null }),
        { ...article(2, { ...published, locale: null }), documentId: 'doc1' },
      ],
    },
  });
  const data = { tag: 'doc1', parent: null };
  await gate.request(update(data, { uid: GUIDE, params: { id: 'doc' } }));
  expect(gate.attributesOf('update')).toEqual([{}, { tagId: 1 }, { tagId: 2 }]);
});

it('has a publication time, unlike the draft', async () => {
  const gate = setupGate({ allow: all, mapped: { [GUIDE]: ['title', 'publishedAt'] } });
  await gate.request(run({ title: 'x' }));
  expect(gate.attributesOf('create')).toEqual([
    { title: 'x' },
    { title: 'x', publishedAt: expect.any(String) },
  ]);
});
