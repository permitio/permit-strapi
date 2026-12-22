import { afterEach, describe, expect, it, vi } from 'vitest';
import { toStoredValue, UnclearValueError } from '#server/gate/values';

const readTime = (value: string) => toStoredValue({ type: 'datetime' }, value);

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('toStoredValue', () => {
  it.each([
    ['integer', 5, 5],
    ['integer', '5', 5],
    ['integer', '-7', -7],
    ['biginteger', '9007199254740991', 9_007_199_254_740_991],
    ['float', '1.25', 1.25],
    ['decimal', 1.5, 1.5],
    ['decimal', '2.50', 2.5],
    ['decimal', 1.15, 1.15],
    ['boolean', true, true],
    ['boolean', 'TRUE', true],
    ['boolean', 1, true],
    ['boolean', false, false],
    ['boolean', '0', false],
    ['boolean', 'false', false],
    ['date', '2026-01-02', '2026-01-02'],
    ['time', '10:20:30', '10:20:30.000'],
    ['time', '10:20:30.5', '10:20:30.500'],
    ['datetime', '2026-01-02T10:00:00Z', '2026-01-02T10:00:00.000Z'],
    ['datetime', '2026-01-02T10:00:00.123+02:00', '2026-01-02T08:00:00.123Z'],
    ['datetime', new Date(0), '1970-01-01T00:00:00.000Z'],
    ['json', { nested: [true] }, { nested: [true] }],
    ['json', 5, 5],
    ['string', '5', '5'],
    ['enumeration', 'news', 'news'],
    ['string', '', ''],
    ['string', null, null],
    ['integer', null, null],
  ])('stores the %s %o as %o', (type, value, stored) => {
    expect(toStoredValue({ type }, value)).toEqual(stored);
  });

  it.each(['2026-01-02T10:00', '2026-07-02T10:00:00.5'])('reads %s as local time', (value) => {
    const stored = new Date(value).toISOString();
    expect(toStoredValue({ type: 'datetime' }, value)).toBe(stored);
  });

  it('does not guess which of two equal local times comes back', () => {
    vi.stubEnv('TZ', 'Europe/Berlin');
    expect(readTime('2026-10-25T00:30:00Z')).toBe('2026-10-25T00:30:00.000Z');
    expect(() => readTime('2026-10-25T01:30:00Z')).toThrow(UnclearValueError);
    expect(readTime('2026-10-25T02:30')).toBe('2026-10-25T00:30:00.000Z');
    vi.stubEnv('TZ', 'UTC');
    expect(readTime('2026-10-25T01:30:00Z')).toBe('2026-10-25T01:30:00.000Z');
  });

  it.each([
    ['integer', ''],
    ['integer', ' 8 '],
    ['integer', '1e2'],
    ['integer', '0x10'],
    ['integer', true],
    ['integer', [5]],
    ['integer', 5.5],
    ['integer', '9007199254740993'],
    ['biginteger', 1.5],
    ['biginteger', '9007199254740993'],
    ['decimal', 1.239],
    ['decimal', 'x'],
    ['boolean', 'yes'],
    ['boolean', 't'],
    ['boolean', {}],
    ['boolean', [false]],
    ['boolean', ['0']],
    ['boolean', 2],
    ['date', '2026-01-02T10:00:00Z'],
    ['date', '2026-1-2'],
    ['date', ['2026-01-02']],
    ['datetime', ['2026-01-02T10:00:00Z']],
    ['date', 20_260_102],
    ['time', '10:20'],
    ['time', '10:20:30.1234'],
    ['datetime', '2026-01-02'],
    ['datetime', '0001-01-01T00:00:00Z'],
    ['datetime', '2026-13-45T10:00:00Z'],
    ['datetime', 1_767_348_000_000],
    ['json', '{"a":1}'],
    ['json', false],
    ['string', 5],
    ['string', { $ne: 'x' }],
    ['string', ['x']],
    ['string', undefined],
  ])('does not guess what the %s %o becomes', (type, value) => {
    expect(() => toStoredValue({ type }, value)).toThrow(UnclearValueError);
  });
});
