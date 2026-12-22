import { describe, expect, it } from 'vitest';
import type { Attribute } from '#server/strapi';
import { ARTICLE, contentType, createHost, USER } from '#server/test/host';
import { attributeSchema, extractAttributes } from '#server/utils/attributes';

const userRow = { id: 7, email: 'x@example.test', password: 'hash', resetPasswordToken: 'token' };

function setup(attributes: Record<string, Attribute> = {}) {
  const { strapi } = createHost({ contentTypes: [contentType('api::page.page', attributes)] });
  const fields = Object.keys(attributes);
  return {
    strapi,
    extract: (row: Record<string, unknown>) =>
      extractAttributes(strapi, 'api::page.page', row, fields),
    schema: () => attributeSchema(strapi, 'api::page.page', fields),
  };
}

describe('attributes sent to Permit', () => {
  it.each(['oneToOne', 'manyToOne', 'morphToOne', 'morphOne'] as const)(
    'sends only the ID of a %s relation',
    (relation) => {
      const { extract, schema } = setup({ owner: { type: 'relation', relation, target: USER } });
      expect(extract({ owner: userRow })).toEqual({ ownerId: 7 });
      expect(schema()).toEqual({ ownerId: { type: 'number', description: 'ownerId (relation)' } });
    },
  );

  it.each(['oneToMany', 'manyToMany', 'morphToMany', 'morphMany'] as const)(
    'sends only the IDs of a %s relation',
    (relation) => {
      const { extract, schema } = setup({ editors: { type: 'relation', relation, target: USER } });
      expect(extract({ editors: [userRow, { id: 8 }] })).toEqual({ editorsIds: [7, 8] });
      expect(extract({ editors: [] })).toEqual({ editorsIds: [] });
      expect(schema()).toEqual({
        editorsIds: { type: 'array', description: 'editorsIds (relation)' },
      });
    },
  );

  it('sends JSON as it is, also when it has an ID', () => {
    const { extract, schema } = setup({ settings: { type: 'json' }, tags: { type: 'json' } });
    const row = { settings: { id: 3, theme: 'dark' }, tags: [{ id: 1 }] };
    expect(extract(row)).toEqual(row);
    expect(schema()).toMatchObject({ settings: { type: 'json' }, tags: { type: 'json' } });
  });

  it('keeps falsy values and leaves out missing and null ones', () => {
    const { extract } = setup({
      title: { type: 'string' },
      views: { type: 'integer' },
      active: { type: 'boolean' },
      region: { type: 'string' },
      owner: { type: 'relation', relation: 'manyToOne' },
    });
    const row = { title: '', views: 0, active: false, owner: null, unmapped: 'ignored' };
    expect(extract(row)).toEqual({ title: '', views: 0, active: false });
  });

  it('sends dates as strings and big integers as numbers', () => {
    const { extract, schema } = setup({
      publishedAt: { type: 'datetime' },
      views: { type: 'biginteger' },
    });
    const publishedAt = '2026-01-02T03:04:05.000Z';
    const attributes = { publishedAt, views: 12 };
    expect(extract({ publishedAt, views: '12' })).toEqual(attributes);
    expect(extract({ publishedAt: new Date(publishedAt), views: '12' })).toEqual(attributes);
    expect(schema()).toMatchObject({ publishedAt: { type: 'string' }, views: { type: 'number' } });
  });

  it.each(['10:20:30', '10:20:30.0', '10:20:30.000'])('sends the time %s in one format', (time) => {
    const { extract, schema } = setup({ opensAt: { type: 'time' } });
    expect(extract({ opensAt: time })).toEqual({ opensAt: '10:20:30.000' });
    expect(schema()).toMatchObject({ opensAt: { type: 'string' } });
  });

  it.each<[string, Attribute, unknown]>([
    ['a string in a number field', { type: 'integer' }, '5'],
    ['a string in a boolean field', { type: 'boolean' }, 'true'],
    ['a number in a string field', { type: 'string' }, 5],
    ['a big integer that a number cannot hold', { type: 'biginteger' }, '9007199254740993'],
    ['a related row without an ID', { type: 'relation', relation: 'manyToOne' }, { name: 'x' }],
    ['a list for one related row', { type: 'relation', relation: 'manyToOne' }, [userRow]],
    ['one row for a list', { type: 'relation', relation: 'oneToMany' }, userRow],
    ['a list with an unresolved row', { type: 'relation', relation: 'oneToMany' }, [7]],
  ])('refuses %s', (_, attribute, value) => {
    const { extract } = setup({ field: attribute });
    expect(() => extract({ field: value })).toThrow('"field"');
  });

  it('never sends media, components or other unsupported fields', () => {
    const { extract, schema } = setup({
      cover: { type: 'media' },
      seo: { type: 'component' },
      body: { type: 'blocks' },
      sections: { type: 'dynamiczone' },
    });
    const row = { cover: { id: 1 }, seo: { id: 2 }, body: [{}], sections: [{ id: 3 }] };
    expect(extract(row)).toEqual({});
    expect(schema()).toEqual({});
  });

  it('never sends private or credential fields', () => {
    const { strapi } = createHost();
    const secret = { secret: 'hidden', title: 'shown' };
    expect(extractAttributes(strapi, ARTICLE, secret, ['secret', 'title'])).toEqual({
      title: 'shown',
    });
    const fields = [
      'password',
      'resetPasswordToken',
      'confirmationToken',
      'provider',
      'confirmed',
      'blocked',
    ];
    const row = Object.fromEntries(fields.map((field) => [field, 'x']));
    expect(extractAttributes(strapi, USER, row, fields)).toEqual({});
    expect(attributeSchema(strapi, USER, fields)).toEqual({});
  });

  it('never sends fields that the type or the API settings make private', () => {
    const page = contentType(
      'api::page.page',
      { title: { type: 'string' }, notes: { type: 'string' }, region: { type: 'string' } },
      { options: { privateAttributes: ['notes'] } },
    );
    const { strapi } = createHost({ contentTypes: [page], privateAttributes: ['region'] });
    const fields = ['title', 'notes', 'region'];
    const row = { title: 'shown', notes: 'hidden', region: 'hidden' };
    expect(extractAttributes(strapi, page.uid, row, fields)).toEqual({ title: 'shown' });
    expect(Object.keys(attributeSchema(strapi, page.uid, fields))).toEqual(['title']);
  });

  it('ignores names that are not fields of the type', () => {
    const { strapi } = createHost();
    const fields = ['unknown', '__proto__', 'constructor'];
    const row = { unknown: 'x' };
    expect(extractAttributes(strapi, ARTICLE, row, fields)).toEqual({});
    expect(extractAttributes(strapi, 'api::gone.gone', row, fields)).toEqual({});
    expect(attributeSchema(strapi, ARTICLE, fields)).toEqual({});
  });
});
