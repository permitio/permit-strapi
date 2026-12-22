import { expect, it, vi } from 'vitest';
import type { RequestContext } from '#server/strapi';
import { article, type GateOptions, type RequestOptions, setupGate } from '#server/test/gate';
import { ARTICLE } from '#server/test/host';

const rebac = { enabled: true, creatorRole: 'owner', assignCreatorRole: true };
const future = () => new Date(Date.now() + 1000).toISOString();

const setup = (settings: object = {}, options: GateOptions = {}) =>
  setupGate({
    allow: () => true,
    stored: { rebacConfig: { [ARTICLE]: { ...rebac, ...settings } } },
    rows: { [ARTICLE]: [article(1, { createdAt: future() })] },
    ...options,
  });

const respond = (status: number, body: unknown) => (ctx: RequestContext) => {
  ctx.status = status;
  ctx.body = body;
};
const created = { data: article(1), meta: {} };
const create: RequestOptions = {
  action: 'create',
  method: 'POST',
  data: {},
  controller: respond(201, created),
};

it('gives the user the role on the document that was created', async () => {
  const gate = setup();
  const ctx = await gate.request(create);
  expect([ctx.status, ctx.body]).toEqual([201, created]);
  expect(gate.permit.api.roleAssignments.assign).toHaveBeenCalledExactlyOnceWith({
    user: 'strapi-1',
    role: 'owner',
    resource_instance: 'article:doc1',
    tenant: 'default',
  });
});

it.each([
  ['the setting is off', { assignCreatorRole: false }, create],
  ['the setting is missing, as in older settings', { assignCreatorRole: undefined }, create],
  ['relationships are disabled', { enabled: false }, create],
  ['no role is chosen', { creatorRole: '' }, create],
  ['the action is not create', {}, { ...create, action: 'clone' }],
  ['the controller answers with an error', {}, { ...create, controller: respond(400, created) }],
  ['the controller answers with 300', {}, { ...create, controller: respond(300, created) }],
  ['the status is informational', {}, { ...create, controller: respond(100, created) }],
  ['the response has no body', {}, { ...create, controller: respond(204, undefined) }],
  ['the response has no document', {}, { ...create, controller: respond(200, { data: null }) }],
  ['the ID is empty', {}, { ...create, controller: respond(200, { data: { documentId: '' } }) }],
  ['the ID is odd', {}, { ...create, controller: respond(200, { data: { documentId: 5 } }) }],
])('gives no role when %s', async (_name, settings, run) => {
  const gate = setup(settings);
  await gate.request(run);
  expect(gate.query(ARTICLE).findMany).not.toHaveBeenCalled();
  expect(gate.permit.api.roleAssignments.assign).not.toHaveBeenCalled();
  expect(gate.log.error).not.toHaveBeenCalled();
});

it('gives no role when the request was denied', async () => {
  const gate = setup({}, { allow: () => false });
  expect((await gate.request(create)).status).toBe(403);
  expect(gate.permit.api.roleAssignments.assign).not.toHaveBeenCalled();
});

it.each([
  ['the document', [article(1, { createdAt: '2020-01-01T00:00:00.000Z' })]],
  [
    'one version of the document',
    [
      article(1, { createdAt: future() }),
      { ...article(2, { createdAt: '2020-01-01T00:00:00.000Z' }), documentId: 'doc1' },
    ],
  ],
  ['a document without a date', [article(1)]],
  ['a document that is not stored', []],
])('gives no role for %s, which may have existed before', async (_name, rows) => {
  const gate = setup({}, { rows: { [ARTICLE]: rows } });
  await gate.request(create);
  expect(gate.permit.api.roleAssignments.assign).not.toHaveBeenCalled();
});

it('keeps the response when the role cannot be assigned', async () => {
  const gate = setup();
  gate.query(ARTICLE).findMany.mockRejectedValue(new Error('secret detail'));
  const ctx = await gate.request(create);
  expect([ctx.status, ctx.body]).toEqual([201, created]);
  expect(gate.log.error.mock.calls).toEqual([['[permit-strapi] Creator role not assigned: Error']]);
});

it('gives the role with status 200, and for a document of the same millisecond', async () => {
  const now = Date.now();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  const createdAt = new Date(now).toISOString();
  const gate = setup({}, { rows: { [ARTICLE]: [article(1, { createdAt })] } });
  await gate.request({ ...create, controller: respond(200, created) });
  clock.mockRestore();
  expect(gate.permit.api.roleAssignments.assign).toHaveBeenCalledOnce();
});
