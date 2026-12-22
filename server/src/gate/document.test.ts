import { expect, it } from 'vitest';
import { ARTICLE, contentType } from '#server/test/host';
import type { Entity } from '#server/strapi';
import {
  create,
  type GateOptions,
  GUIDE,
  remove,
  type RequestOptions,
  setupGate,
  update,
} from '#server/test/gate';

const PUBLISHED = '2026-01-01T00:00:00.000Z';
const all = () => true;

const guide = (id: number, locale: string, region: string, more: object = {}): Entity => ({
  id,
  documentId: 'doc1',
  locale,
  region,
  tier: 'one',
  publishedAt: null,
  ...more,
});
const published = { publishedAt: PUBLISHED };
const setup = (rows: Entity[], options: GateOptions = {}) =>
  setupGate({
    allow: all,
    mapped: { [GUIDE]: ['region', 'tier', 'locale'] },
    rows: { [GUIDE]: rows },
    ...options,
  });
const inLocale = (locale?: unknown): RequestOptions => ({
  uid: GUIDE,
  query: locale === undefined ? {} : { locale },
});
const draftIn = (locale: string): RequestOptions => ({
  uid: GUIDE,
  query: { locale, status: 'draft' },
});
const summary = (attributes: Record<string, unknown> = {}) =>
  `${attributes['locale']} ${attributes['region']} ${attributes['tier']}`;
const seen = (gate: ReturnType<typeof setup>, action: string) =>
  gate.attributesOf(action).map((attributes) => summary(attributes));

it.each([
  [undefined, ['en eu one']],
  ['', ['en eu one']],
  ['en', ['en eu one']],
  ['fr', ['fr us one']],
  ['*', ['en eu one', 'fr us one']],
  ['de', ['en eu one', 'fr us one']],
  [
    ['en', 'fr'],
    ['en eu one', 'fr us one'],
  ],
  [{ $ne: 'en' }, ['en eu one', 'fr us one']],
])('checks a deletion with the locale %o on %o', async (locale, expected) => {
  const gate = setup([guide(1, 'en', 'eu'), guide(2, 'fr', 'us')]);
  await gate.request(remove(inLocale(locale)));
  expect(seen(gate, 'delete')).toEqual(expected);
});

it.each(['*', ['en', 'fr'], { $ne: 'en' }])('refuses to write the locale %o', async (locale) => {
  const gate = setup([guide(1, 'en', 'eu')]);
  for (const write of [update, create]) {
    const run = write({ title: 'x' }, inLocale(locale));
    expect((await gate.request(run)).status).toBe(403);
  }
});

it('refuses a locale that the database finds in another spelling', async () => {
  const gate = setup([guide(1, 'en', 'eu')]);
  // MySQL compares without regard to capitals and accents.
  gate.query(GUIDE).count.mockResolvedValue(1);
  for (const [locale, status] of [
    ['EN', 403],
    ['en', 200],
  ] as const) {
    const run = update({ tier: 'two' }, inLocale(locale));
    expect((await gate.request(run)).status).toBe(status);
  }
});

it('creates in the requested locale, whatever the data says', async () => {
  const gate = setup([]);
  await gate.request(create({ region: 'eu', locale: 'de' }, inLocale('fr')));
  await gate.request(create({ region: 'eu', locale: 'de' }, inLocale()));
  expect(gate.attributesOf('create')).toEqual([
    { region: 'eu', locale: 'fr' },
    { region: 'eu', locale: 'en' },
  ]);
});

it('only checks one locale for a change of localized fields', async () => {
  const gate = setup([
    guide(1, 'en', 'eu', { updatedAt: 'later', hidden: 'later' }),
    guide(2, 'en', 'eu', { ...published, updatedAt: 'before', hidden: 'before' }),
    guide(3, 'fr', 'us'),
  ]);
  const data = { region: 'uk', slug: 'x', parent: null, hidden: 'x', locale: 'fr' };
  await gate.request(update(data, inLocale('en')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'en eu one', 'en uk one']);
});

it('checks every locale for a change of a shared field', async () => {
  const gate = setup([guide(1, 'en', 'eu'), guide(2, 'fr', 'us')]);
  await gate.request(update({ tier: 'two' }, inLocale('en')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'fr us one', 'en eu two']);
  await gate.request(update({ tier: 'two' }, draftIn('en')));
  expect(seen(gate, 'update').slice(3)).toEqual([
    'en eu one',
    'fr us one',
    'en eu two',
    'fr us two',
  ]);
});

it('only checks one locale when a deletion finds an edited draft', async () => {
  const gate = setup([
    guide(1, 'en', 'eu', { tier: 'edited' }),
    guide(2, 'en', 'eu', published),
    guide(3, 'fr', 'us', published),
  ]);
  await gate.request(remove(inLocale('en')));
  expect(seen(gate, 'delete')).toEqual(['en eu edited', 'en eu one']);
});

it('accepts an update without data', async () => {
  const gate = setup([guide(1, 'en', 'eu')]);
  const ctx = await gate.request(update(undefined, inLocale('en')));
  expect(ctx.status).toBe(200);
  expect(seen(gate, 'update')).toEqual(['en eu one', 'en eu one']);
});

it('checks a localized type without drafts', async () => {
  const attributes = {
    region: { type: 'string', pluginOptions: { i18n: { localized: true } } },
    tier: { type: 'string', default: 'basic' },
    locale: { type: 'string', visible: false },
  } as const;
  const options = {
    types: [contentType(ARTICLE, attributes)],
    localized: [ARTICLE],
    mapped: { [ARTICLE]: ['region', 'tier', 'locale'] },
    rows: { [ARTICLE]: [guide(1, 'en', 'eu', published), guide(2, 'fr', 'us', published)] },
  };
  const existing = setup([], options);
  await existing.request(update({ region: 'uk' }, { query: { locale: 'en' } }));
  expect(seen(existing, 'update')).toEqual(['en eu one', 'en uk one']);
  const added = setup([], options);
  await added.request(update({ region: 'uk' }, { query: { locale: 'de' } }));
  const future = seen(added, 'update').slice(2);
  expect(new Set(future)).toEqual(new Set(['de uk one']));
});

it('checks every locale when publishing brings a shared field to them', async () => {
  const gate = setup([
    guide(1, 'en', 'eu', { tier: 'edited' }),
    guide(2, 'en', 'eu', published),
    guide(3, 'fr', 'us', published),
  ]);
  await gate.request(update({ title: 'x' }, inLocale('en')));
  expect(seen(gate, 'update')).toEqual([
    'en eu edited',
    'en eu one',
    'fr us one',
    'en eu edited',
    'fr us edited',
  ]);
});

it('checks the shared fields that the first publication of a locale takes over', async () => {
  const gate = setup([
    guide(1, 'en', 'eu', { ...published, tier: 'live' }),
    guide(2, 'fr', 'us', { tier: 'draft' }),
  ]);
  await gate.request(update({ title: 'x' }, inLocale('fr')));
  expect(seen(gate, 'update')).toEqual(['fr us draft', 'fr us draft', 'fr us live']);
});

it('checks a new locale with the shared fields of the existing drafts', async () => {
  const live = guide(2, 'en', 'eu', { ...published, tier: 'live' });
  const gate = setup([guide(1, 'en', 'eu'), live]);
  await gate.request(update({ region: 'us' }, inLocale('de')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'en eu live', 'de us one', 'de us live']);
  expect(gate.checks.at(-1)?.key).toBe('doc1');
});

it('fills a shared field that is submitted as null in a new locale', async () => {
  const gate = setup([guide(1, 'en', 'eu')]);
  await gate.request(update({ region: 'us', tier: null }, inLocale('de')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'de us one']);
});

it('starts from the submitted values when there is no draft', async () => {
  const gate = setup([guide(2, 'en', 'eu', published), guide(3, 'fr', 'us', published)]);
  await gate.request(update({ region: 'uk' }, inLocale('en')));
  expect(seen(gate, 'update')).toEqual([
    'en eu one',
    'fr us one',
    'en uk undefined',
    'fr us undefined',
  ]);
  await gate.request(update({ region: 'uk' }, draftIn('de')));
  expect(seen(gate, 'update').slice(4)).toEqual(['en eu one', 'fr us one', 'de uk undefined']);
});

it('syncs a submitted shared field from a new draft to the other drafts', async () => {
  const gate = setup([guide(1, 'en', 'eu'), guide(2, 'fr', 'us')]);
  await gate.request(update({ region: 'uk', tier: 'two' }, draftIn('de')));
  expect(seen(gate, 'update').slice(2)).toEqual(['de uk two', 'en eu two', 'fr us two']);
});

it('only copies the shared fields that change', async () => {
  const mapped = { [GUIDE]: ['region', 'tier', 'badge', 'locale'] };
  const rows = [guide(1, 'en', 'eu', { tier: 'two' }), guide(2, 'fr', 'us', { badge: 'old' })];
  const gate = setup(rows, { mapped });
  await gate.request(update({ badge: 'new', tier: 'two' }, draftIn('en')));
  expect(gate.attributesOf('update').at(-1)).toEqual({
    region: 'us',
    tier: 'one',
    badge: 'new',
    locale: 'fr',
  });
});

it('checks other locales for a shared field without a mapping, if it changes', async () => {
  const rows = [guide(1, 'en', 'eu', { badge: 'old' }), guide(2, 'fr', 'us', { badge: 'old' })];
  const gate = setup(rows);
  await gate.request(update({ badge: 'old', tier: 'one' }, draftIn('en')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'en eu one']);
  await gate.request(update({ badge: 'new' }, draftIn('en')));
  expect(seen(gate, 'update').slice(2)).toEqual([
    'en eu one',
    'fr us one',
    'en eu one',
    'fr us one',
  ]);
});

it('takes the shared fields of another locale without a default one', async () => {
  const gate = setup([guide(1, 'fr', 'us', { tier: 'first' })]);
  await gate.request(update({ region: 'uk' }, inLocale('de')));
  expect(seen(gate, 'update')).toEqual(['fr us first', 'de uk first']);
});

it('lets a submitted shared field win in a new locale', async () => {
  const gate = setup([guide(1, 'en', 'eu')]);
  await gate.request(update({ region: 'us', tier: 'two' }, inLocale('de')));
  expect(seen(gate, 'update')).toEqual(['en eu one', 'de us two']);
});
