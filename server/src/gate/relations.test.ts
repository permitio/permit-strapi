import { describe, expect, it } from 'vitest';
import { resolveRelation, typesChangedThroughRelations } from '#server/gate/relations';
import { UnclearValueError } from '#server/gate/values';
import type { Attribute, Entity } from '#server/strapi';
import { GUIDE } from '#server/test/gate';
import { ARTICLE, contentType, createHost, USER } from '#server/test/host';

const PAGE = 'api::page.page';
const TAG = 'api::tag.tag';
const PUBLISHED = '2026-01-01T00:00:00.000Z';

const row = (id: number, documentId: string, more: Record<string, unknown> = {}): Entity => ({
  id,
  documentId,
  publishedAt: null,
  ...more,
});

const published = { publishedAt: PUBLISHED };
const drafts = { options: { draftAndPublish: true } };
const host = createHost({
  contentTypes: [
    contentType(PAGE, {}),
    contentType(TAG, {}, drafts),
    contentType(GUIDE, {}, drafts),
  ],
  localized: [GUIDE, PAGE],
  rows: {
    [USER]: [row(1, 'ann', published), row(2, 'bob', published), row(3, 'cy', published)],
    [TAG]: [row(1, 'red'), row(2, 'red', { publishedAt: PUBLISHED })],
    [GUIDE]: [
      row(1, 'intro', { locale: 'en' }),
      row(2, 'intro', { locale: 'en', publishedAt: PUBLISHED }),
      row(3, 'intro', { locale: 'fr' }),
    ],
  },
});

const relation = (kind: NonNullable<Attribute['relation']>, target = USER): Attribute => ({
  type: 'relation',
  relation: kind,
  target,
});
const toOne = relation('manyToOne');
const toMany = relation('manyToMany');

interface Change {
  attribute?: Attribute;
  source?: string;
  locale?: string;
  current?: unknown;
}

/** Applies a submitted value and returns the IDs that are stored afterwards. */
async function change(value: unknown, options: Change = {}) {
  const { attribute = toOne, source = ARTICLE, locale, current = null } = options;
  const type = host.strapi.contentType(source) ?? contentType(source);
  const apply = await resolveRelation(
    { strapi: host.strapi, contentType: type, locale },
    attribute,
    value,
  );
  const stored = apply(current);
  return Array.isArray(stored) ? stored.map(({ id }) => id) : ((stored as Entity)?.id ?? null);
}

describe('a relation to one row', () => {
  it.each([
    [1, 1],
    ['2', 2],
    ['ann', 1],
    [{ id: 2 }, 2],
    [{ id: '2' }, 2],
    [{ documentId: 'bob' }, 2],
    [[1], 1],
    [[1, 2], 2],
    [{ set: 1 }, 1],
    [{ set: [1, 2] }, 2],
    [{ connect: [2] }, 2],
    [{ connect: { id: 2 }, disconnect: [3] }, 2],
    [{ disconnect: [2] }, 3],
    [{ disconnect: [3] }, null],
    [null, null],
    [[], null],
    [{ set: [] }, null],
    [{}, 3],
    [{ connect: [] }, 3],
  ])('changes 3 to what %o means', async (value, stored) => {
    await expect(change(value, { current: row(3, 'cy') })).resolves.toBe(stored);
  });

  it('has nothing to disconnect from an empty relation', async () => {
    await expect(change({ disconnect: [1] })).resolves.toBeNull();
  });
});

describe('a relation to many rows', () => {
  it.each([
    [
      [1, 'bob'],
      [1, 2],
    ],
    [[1, 1], [1]],
    [1, [1]],
    [{ set: ['ann'] }, [1]],
    [{ connect: [1] }, [3, 1]],
    [{ connect: [3] }, [3]],
    [{ connect: [1], disconnect: [3] }, [1]],
    [{ disconnect: [{ documentId: 'cy' }] }, []],
    [null, []],
    [[], []],
    [{}, [3]],
  ])('changes [3] to what %o means', async (value, stored) => {
    const options = { attribute: toMany, current: [row(3, 'cy')] };
    await expect(change(value, options)).resolves.toEqual(stored);
  });

  it('starts from an empty list', async () => {
    await expect(change({ connect: [1] }, { attribute: toMany })).resolves.toEqual([1]);
  });
});

describe('versions and locales of the related row', () => {
  const tag = relation('manyToOne', TAG);
  const tags = relation('manyToMany', TAG);
  const guide = relation('manyToOne', GUIDE);

  it.each([['red'], [1], [2]])('links a draft to the draft of %o', async (value) => {
    await expect(change(value, { attribute: tag, source: TAG })).resolves.toBe(1);
  });

  it.each([toOne, relation('oneToOne')])('links a draft to a type without drafts', async (user) => {
    await expect(change('ann', { attribute: user, source: TAG })).resolves.toBe(1);
    const withStatus = { documentId: 'bob', status: 'draft' };
    await expect(change(withStatus, { attribute: user })).resolves.toBe(2);
  });

  it('refuses a missing row for a draft too', async () => {
    const options = { attribute: tag, source: TAG };
    await expect(change(99, options)).rejects.toThrow(UnclearValueError);
  });

  it('links a type without drafts to both versions', async () => {
    await expect(change(['red'], { attribute: tags })).resolves.toEqual([1, 2]);
    const oneToMany = relation('oneToMany', TAG);
    await expect(change(['red'], { attribute: oneToMany })).resolves.toEqual([1, 2]);
    await expect(change([2], { attribute: tags })).resolves.toEqual([2]);
  });

  it('uses the locale of the row that is written', async () => {
    const options = { attribute: guide, source: GUIDE };
    await expect(change('intro', { ...options, locale: 'fr' })).resolves.toBe(3);
    await expect(change('intro', { ...options, locale: 'en' })).resolves.toBe(1);
    await expect(change('intro', { ...options, locale: 'de' })).rejects.toThrow(UnclearValueError);
  });

  it('uses the submitted or the default locale for a type without locales', async () => {
    const options = { attribute: guide, source: TAG };
    await expect(change('intro', options)).resolves.toBe(1);
    await expect(change({ documentId: 'intro', locale: 'fr' }, options)).resolves.toBe(3);
  });

  it('keeps the locale of a row ID', async () => {
    const options = { attribute: guide, source: GUIDE, locale: 'en' };
    await expect(change(3, options)).resolves.toBe(3);
    await expect(change(2, options)).resolves.toBe(1);
  });
});

describe('values that are refused', () => {
  it.each([
    ['a missing row', 99],
    ['a missing document', 'nobody'],
    ['a fraction', '1.5'],
    ['a boolean', true],
    ['a nested list', [[1]]],
    ['an operator as the ID', { id: { $gt: 0 } }],
    ['an operator as the document ID', { documentId: { $ne: 'x' } }],
    ['an ID that is not a number', { id: 'ann' }],
    ['an ID that is missing', { id: null }],
    ['an ID that is true', { id: true }],
    ['an ID with a space', { id: ' 1' }],
    ['a list as the ID', { id: [1] }],
    ['an operator that finds one row', { documentId: { $eq: 'ann' } }],
    ['an empty set', { set: null }],
    ['a set and a connect', { set: [1], connect: [2] }],
    ['a set and a disconnect', { set: [1], disconnect: [1] }],
    ['the same row in connect and disconnect', { connect: [1], disconnect: [1] }],
    ['two rows for one', { connect: [1, 2] }],
  ])('does not guess what %s means', async (_name, value) => {
    await expect(change(value)).rejects.toThrow(UnclearValueError);
  });

  it.each([2_147_483_648, '99999999999', 1.5])(
    'does not look up %o, which no column holds',
    async (id) => {
      const { findOne } = host.query(USER);
      findOne.mockClear();
      await expect(change(id)).rejects.toThrow(UnclearValueError);
      expect(findOne).not.toHaveBeenCalled();
    },
  );

  it('refuses several versions for a relation to one row', async () => {
    const attribute = relation('manyToOne', TAG);
    await expect(change('red', { attribute })).rejects.toThrow(UnclearValueError);
  });

  it('refuses a version of the related row, whose meaning depends on the types', async () => {
    const attribute = relation('manyToMany', TAG);
    const value = [{ documentId: 'red', status: 'draft' }];
    await expect(change(value, { attribute })).rejects.toThrow(UnclearValueError);
    await expect(change(value, { attribute, source: TAG })).resolves.toEqual([1]);
  });

  it('refuses a locale that is not text', async () => {
    const options = { attribute: relation('manyToOne', GUIDE), source: TAG };
    const value = { documentId: 'intro', locale: { $ne: 'en' } };
    await expect(change(value, options)).rejects.toThrow(UnclearValueError);
  });

  it.each([
    ['a polymorphic relation', { type: 'relation', relation: 'morphToOne' }],
    ['a relation to an unknown type', relation('manyToOne', 'api::gone.gone')],
    ['a relation without a kind', { type: 'relation', target: USER }],
    ['a relation in a column', { ...toOne, useJoinTable: false }],
  ])('refuses %s', async (_name, attribute) => {
    await expect(change(1, { attribute: attribute as Attribute })).rejects.toThrow(
      UnclearValueError,
    );
  });
});

describe('typesChangedThroughRelations', () => {
  const AUTHOR = 'api::author.author';
  const authorType = contentType(AUTHOR, {
    name: { type: 'string' },
    articles: { type: 'relation', relation: 'oneToMany', target: ARTICLE, mappedBy: 'author' },
    drafts: { type: 'relation', relation: 'oneToMany', target: ARTICLE },
    notes: { type: 'relation', relation: 'morphMany', target: ARTICLE, morphBy: 'subject' },
  });
  const articleType = contentType(ARTICLE, {
    title: { type: 'string' },
    author: { type: 'relation', relation: 'manyToOne', target: AUTHOR, inversedBy: 'articles' },
    editor: { type: 'relation', relation: 'manyToOne', target: AUTHOR, inversedBy: 'drafts' },
    subject: { type: 'relation', relation: 'morphToOne' },
  });
  const { strapi } = createHost({ contentTypes: [authorType, articleType] });
  const types = (uid: string, data: object, mapped: Record<string, string[]>) =>
    typesChangedThroughRelations(strapi, uid, data as Record<string, unknown>, mapped);

  it.each([
    ['the side that names it', { articles: [] }, ['author'], [ARTICLE]],
    ['the side that is named', { drafts: [] }, ['editor'], [ARTICLE]],
    ['a polymorphic relation', { notes: [] }, ['subject'], [ARTICLE]],
    ['two relations', { articles: [], drafts: [] }, ['author', 'editor'], [ARTICLE]],
    ['another mapped field', { articles: [] }, ['title', 'editor'], []],
    ['a scalar', { name: 'x' }, ['author'], []],
    ['an unknown or inherited key', { gone: 1, constructor: 1 }, ['author'], []],
  ])('finds the type that %s changes', (_name, data, mapped, expected) => {
    expect(types(AUTHOR, data, { [ARTICLE]: mapped })).toEqual(expected);
  });

  it('ignores types without mapped fields, and types that do not exist', () => {
    expect(types(AUTHOR, { articles: [] }, {})).toEqual([]);
    expect(types('api::gone.gone', { articles: [] }, { [ARTICLE]: ['author'] })).toEqual([]);
  });

  it('works from the owning side too', () => {
    expect(types(ARTICLE, { author: 1 }, { [AUTHOR]: ['articles'] })).toEqual([AUTHOR]);
  });
});
