import type { Attribute } from '#server/strapi';

/** The value has no form that is certain to be the stored one. */
export class UnclearValueError extends TypeError {
  constructor() {
    super('Unclear value');
    this.name = 'UnclearValueError';
  }
}

function unclear(): never {
  throw new UnclearValueError();
}

const NUMBER = /^[+-]?\d+(?:\.\d+)?$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const TIME = /^(?<seconds>\d{2}:\d{2}:\d{2})(?:\.(?<fraction>\d{1,3}))?$/u;
/** Without a time zone, this is the local time of the server, for Strapi and for `Date`. */
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})?$/u;

function toNumber(value: unknown) {
  if (typeof value === 'number') return value;
  return typeof value === 'string' && NUMBER.test(value) ? Number(value) : unclear();
}

/** A larger integer has no exact number to send. */
function toInteger(value: unknown) {
  const number = toNumber(value);
  return Number.isSafeInteger(number) ? number : unclear();
}

/** Databases round to the two decimals of the column. SQLite does not. */
function toDecimal(value: unknown) {
  const number = toNumber(value);
  return Math.round(number * 100) / 100 === number ? number : unclear();
}

const BOOLEANS = new Map<unknown, boolean>([
  [true, true],
  [1, true],
  ['1', true],
  ['true', true],
  [false, false],
  [0, false],
  ['0', false],
  ['false', false],
]);

function toBoolean(value: unknown) {
  return BOOLEANS.get(typeof value === 'string' ? value.toLowerCase() : value) ?? unclear();
}

function toDate(value: unknown) {
  return typeof value === 'string' && DATE.test(value) ? value : unclear();
}

function toTime(value: unknown) {
  const { seconds, fraction = '' } = TIME.exec(String(value))?.groups ?? {};
  return seconds ? `${seconds}.${fraction.padEnd(3, '0')}` : unclear();
}

/**
 * Postgres and MySQL store the local time of the server without its zone. The hour that comes twice
 * when summer time ends, and a year below 100, can come back as another time.
 */
function hasOneLocalTime(date: Date) {
  const local = new Date(
    date.getFullYear(),
    date.getMonth(),
    date.getDate(),
    date.getHours(),
    date.getMinutes(),
    date.getSeconds(),
    date.getMilliseconds(),
  );
  return local.getTime() === date.getTime();
}

function toDateTime(value: unknown) {
  if (value instanceof Date) return value.toISOString();
  const date = new Date(typeof value === 'string' && DATETIME.test(value) ? value : Number.NaN);
  return hasOneLocalTime(date) ? date.toISOString() : unclear();
}

/** How a string or a boolean comes back depends on the database. SQLite returns false as 0. */
function toJson(value: unknown) {
  return typeof value === 'string' || typeof value === 'boolean' ? unclear() : value;
}

const CASTS = new Map<string, (value: unknown) => unknown>([
  ['integer', toInteger],
  ['biginteger', toInteger],
  ['float', toNumber],
  ['decimal', toDecimal],
  ['boolean', toBoolean],
  ['date', toDate],
  ['time', toTime],
  ['datetime', toDateTime],
  ['json', toJson],
]);

/**
 * Converts a submitted value to the form in which the database returns it, so that a check before
 * a write and a check of the stored row send Permit the same attribute.
 *
 * Strapi accepts loose input, such as `"5"` for an integer.
 *
 * @throws {UnclearValueError} When it is not certain what Strapi would store.
 */
export function toStoredValue({ type }: Attribute, value: unknown): unknown {
  if (value === null) return null;
  const cast = CASTS.get(type);
  if (cast) return cast(value);
  return typeof value === 'string' ? value : unclear();
}
