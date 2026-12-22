import { describe, expect, it } from 'vitest';
import config from '#server/config';
import { CONNECTION } from '#server/test/host';

const { apiKey, pdpUrl } = CONNECTION;

describe('plugin options', () => {
  it.each([{}, { apiKey: undefined, pdpUrl: undefined }, { apiKey, pdpUrl }])(
    'accepts both connection options or neither',
    (options) => {
      expect(() => config.validator(options)).not.toThrow();
    },
  );

  it.each<[string, Record<string, unknown>]>([
    ['pdpUrl', { apiKey }],
    ['apiKey', { pdpUrl }],
    ['apiKey', { apiKey: '', pdpUrl }],
    ['apiKey', { apiKey: '  ', pdpUrl }],
    ['apiKey', { apiKey: null, pdpUrl }],
    ['apiKey', { apiKey: 42, pdpUrl }],
    ['pdpUrl', { apiKey, pdpUrl: '' }],
    ['pdpUrl', { apiKey, pdpUrl: 7766 }],
    ['pdpUrl', { apiKey, pdpUrl: 'localhost:7766' }],
    ['pdpUrl', { apiKey, pdpUrl: 'file:///etc/hosts' }],
    ['pdpUrl', { apiKey, pdpUrl: 'http://user:password@localhost:7766' }],
    ['pdpUrl', { apiKey, pdpUrl: 'http://localhost:7766/?a=b' }],
    ['apiKey', { apiKey: 'two words', pdpUrl }],
  ])('stops the startup on an unusable %s', (option, options) => {
    expect(() => config.validator(options)).toThrow(new RegExp(`^${option} must be`, 'u'));
  });

  it('never repeats the key in the error', () => {
    expect(() => config.validator({ apiKey, pdpUrl: apiKey })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining(apiKey) }),
    );
  });
});
