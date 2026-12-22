import { expect, it } from 'vitest';
import { type Check, create, remove, setupGate, update } from '#server/test/gate';
import { ARTICLE, contentType } from '#server/test/host';

const AUTHOR = 'api::author.author';
const types = [
  contentType(AUTHOR, {
    name: { type: 'string' },
    articles: { type: 'relation', relation: 'oneToMany', target: ARTICLE, mappedBy: 'author' },
  }),
  contentType(ARTICLE, {
    author: { type: 'relation', relation: 'manyToOne', target: AUTHOR, inversedBy: 'articles' },
  }),
];
const mapped = { [ARTICLE]: ['author'] };
const authorsOnly = ({ type }: Check) => type === 'author';
const author = { uid: AUTHOR };

it.each([
  ['create', create({ articles: [1] }, author)],
  ['update', update({ articles: [1] }, author)],
])('needs update on that type for %s', async (_name, run) => {
  const gate = setupGate({ allow: authorsOnly, mapped, types });
  expect((await gate.request(run)).status).toBe(403);
  expect(gate.checks.at(-1)).toEqual({ user: 'strapi-1', action: 'update', type: 'article' });
});

it.each([
  ['the type of the route is excluded', { excludedResources: [AUTHOR] }, {}],
  ['the route has several scopes', {}, { scope: [`${AUTHOR}.update`, `${AUTHOR}.find`] }],
])('needs it too when %s', async (_name, stored, route) => {
  const gate = setupGate({ allow: authorsOnly, mapped, types, stored });
  const run = update({ articles: [1] }, { ...author, ...route });
  expect((await gate.request(run)).status).toBe(403);
  expect(gate.checks.at(-1)).toEqual({ user: 'strapi-1', action: 'update', type: 'article' });
});

it.each([
  ['another field is submitted', update({ name: 'x' }, author), {}],
  ['nothing is submitted', update(undefined, author), {}],
  ['the action writes nothing', remove({ ...author, data: { articles: [1] } }), {}],
  ['the type is excluded', update({ articles: [1] }, author), { excludedResources: [ARTICLE] }],
])('does not when %s', async (_name, run, stored) => {
  const gate = setupGate({ allow: authorsOnly, mapped, types, stored });
  expect((await gate.request(run)).status).toBe(200);
});
