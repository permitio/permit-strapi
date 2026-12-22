import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { article, create, setupGate, update } from '#server/test/gate';
import { ARTICLE, contentType, USER } from '#server/test/host';

const NOW = '2026-02-01T00:00:00.000Z';
const BEFORE = '2026-01-01T00:00:00.000Z';
const dates = ['createdAt', 'updatedAt', 'publishedAt'];
const types = [
  contentType(ARTICLE, {
    createdAt: { type: 'datetime' },
    updatedAt: { type: 'datetime' },
    publishedAt: { type: 'datetime' },
    editors: { type: 'relation', relation: 'manyToMany', target: USER },
  }),
];

beforeEach(() => {
  vi.useFakeTimers({ now: new Date(NOW), toFake: ['Date'] });
});
afterEach(() => {
  vi.useRealTimers();
});

it('sends the times that Strapi sets, whatever the data says', async () => {
  const rows = {
    [ARTICLE]: [article(1, { createdAt: BEFORE, updatedAt: BEFORE, publishedAt: BEFORE })],
  };
  const gate = setupGate({ allow: () => true, mapped: { [ARTICLE]: dates }, types, rows });
  await gate.request(create({ createdAt: BEFORE, updatedAt: BEFORE, publishedAt: BEFORE }));
  await gate.request(update({ createdAt: NOW }));
  expect(gate.attributesOf('create')).toEqual([
    { createdAt: NOW, updatedAt: NOW, publishedAt: NOW },
  ]);
  expect(gate.attributesOf('update').at(-1)).toEqual({
    createdAt: BEFORE,
    updatedAt: NOW,
    publishedAt: NOW,
  });
});

it.each([
  ['a relation', { editors: { connect: [{ id: 1, __pivot: { article_id: 2 } }] } }],
  ['a component', { link: { posts: [{ id: 1, __pivot: {} }] } }],
])('refuses columns of a join table in %s, also without mapped fields', async (_name, data) => {
  const gate = setupGate({ allow: () => true, types });
  for (const write of [create, update]) {
    expect((await gate.request(write(data))).status).toBe(403);
  }
  expect(gate.controller).not.toHaveBeenCalled();
});

it.each([
  ['the type is excluded', { stored: { excludedResources: [ARTICLE] } }, {}],
  ['the route has several scopes', {}, { scope: [`${ARTICLE}.update`, `${ARTICLE}.find`] }],
])('refuses them too when %s', async (_name, options, route) => {
  const gate = setupGate({ allow: () => true, types, ...options });
  const link = { posts: [{ id: 1, __pivot: { link_id: 2 } }] };
  expect((await gate.request(update({ link }, route))).status).toBe(403);
  expect((await gate.request(update({ link: { posts: [1] } }, route))).status).toBe(200);
});

it('accepts text that looks like such a column', async () => {
  const gate = setupGate({ allow: () => true, types });
  expect((await gate.request(create({ title: '"__pivot":' }))).status).toBe(200);
});
