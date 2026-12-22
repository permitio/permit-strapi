import { article, blogPost } from '#admin/testing/server';
import {
  creatorRoleError,
  rebacFingerprint,
  roleErrors,
  rolesFingerprint,
  trimCreatorRoles,
  typesWithInvalidCreatorRole,
} from '#admin/model/rebac';
import { describe, expect, it } from 'vitest';
import { isCloudPdp, isHttpUrl } from '#admin/model/pdp';
import { mappingsFingerprint, withName } from '#admin/model/mappings';

describe('PDP URLs', () => {
  it.each([
    ['https://cloudpdp.api.permit.io', true],
    ['https://cloudpdp.api.permit.io/', true],
    ['https://cloudpdp.api.eu-central-1.permit.io', true],
    ['http://localhost:7766', false],
    ['https://cloudpdp.api.permit.io.example.com', false],
    ['https://example.com/cloudpdp.api.permit.io', false],
    ['not a url', false],
  ])('%s is the Cloud PDP: %s', (url, expected) => {
    expect(isCloudPdp(url)).toBe(expected);
  });

  it.each([
    ['http://pdp:7000', true],
    ['https://pdp.example.com', true],
    ['ftp://pdp.example.com', false],
    ['localhost:7766', false],
    ['', false],
  ])('%s is an http URL: %s', (url, expected) => {
    expect(isHttpUrl(url)).toBe(expected);
  });
});

describe('field mappings', () => {
  it('adds and removes a name once, however often it is asked', () => {
    expect(withName(withName(['a'], 'b', true), 'b', true)).toEqual(['a', 'b']);
    expect(withName(withName(['a', 'b'], 'b', false), 'b', false)).toEqual(['a']);
  });

  it('compares without regard to order or empty types', () => {
    const expected = mappingsFingerprint({ one: ['a', 'b'], two: ['c'], none: [] });
    expect(mappingsFingerprint({ two: ['c'], one: ['b', 'a'] })).toBe(expected);
    expect(mappingsFingerprint({ two: ['c'], one: ['b'] })).not.toBe(expected);
  });
});

describe('ReBAC settings', () => {
  const on = { enabled: true, creatorRole: 'owner' };

  it('treats 1.x settings without assignCreatorRole as off', () => {
    expect(rebacFingerprint({ one: on })).toBe(
      rebacFingerprint({ one: { ...on, assignCreatorRole: false } }),
    );
    expect(rebacFingerprint({ one: on })).not.toBe(
      rebacFingerprint({ one: { ...on, assignCreatorRole: true } }),
    );
  });

  it('treats default settings as absent', () => {
    expect(rebacFingerprint({ one: { enabled: false, creatorRole: 'owner' } })).toBe(
      rebacFingerprint({}),
    );
  });

  it.each([
    [{ ...on, creatorRole: '' }, null],
    [{ enabled: false, creatorRole: '', assignCreatorRole: true }, null],
    [{ ...on, assignCreatorRole: true }, null],
    [{ ...on, creatorRole: ' ', assignCreatorRole: true }, 'Enter the key of the role to assign.'],
    [
      { ...on, creatorRole: 'the owner', assignCreatorRole: true },
      'Use only letters, numbers, hyphens and underscores.',
    ],
  ])('checks the creator role of %o', (settings, expected) => {
    expect(creatorRoleError(settings)).toBe(expected);
  });

  it('names the types to correct', () => {
    const config = { [blogPost.uid]: { ...on, creatorRole: '', assignCreatorRole: true } };
    expect(typesWithInvalidCreatorRole(config, [article, blogPost])).toEqual([blogPost]);
  });

  it('trims the creator role', () => {
    expect(trimCreatorRoles({ one: { ...on, creatorRole: ' owner ' } })).toEqual({ one: on });
  });
});

describe('instance roles', () => {
  it('reports empty, malformed and repeated keys and empty names', () => {
    const rows = [
      { id: '1', key: 'owner', name: 'Owner' },
      { id: '2', key: ' owner ', name: 'Again' },
      { id: '3', key: 'my role', name: ' ' },
      { id: '4', key: '', name: 'Nameless' },
    ];
    expect(roleErrors(rows)).toEqual({
      2: { key: 'Another role has this key.' },
      3: { key: 'Use only letters, numbers, hyphens and underscores.', name: 'Enter a name.' },
      4: { key: 'Enter a key.' },
    });
  });

  it('compares what is sent, not the row ids', () => {
    expect(rolesFingerprint([{ key: ' owner', name: 'Owner ' }])).toBe(
      rolesFingerprint([{ key: 'owner', name: 'Owner' }]),
    );
  });
});
