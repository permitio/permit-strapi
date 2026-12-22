import { expect, it } from 'vitest';
import { forbidden, invalidData, isRefusal, notFound, UnavailableError } from '#server/gate/errors';

it.each([
  [forbidden(), 'ForbiddenError', 'Forbidden'],
  [notFound(), 'NotFoundError', 'Not Found'],
  [invalidData(), 'ValidationError', 'The "data" payload in the request body must be an object'],
])('builds an error that Strapi answers as its own', (error, name, message) => {
  expect(isRefusal(error)).toBe(true);
  expect(error).toMatchObject({ name, message, details: {} });
  expect(Symbol.for(`strapi.errors.class:${name}`) in error).toBe(true);
  expect(Symbol.for('strapi.errors.class:ApplicationError') in error).toBe(true);
});

it.each([new Error('Forbidden'), new UnavailableError(), 'Forbidden', null])(
  'does not take %o for a refusal',
  (error) => {
    expect(isRefusal(error)).toBe(false);
  },
);
