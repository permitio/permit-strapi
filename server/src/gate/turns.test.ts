import { afterEach, expect, it, vi } from 'vitest';
import type { RequestContext } from '#server/strapi';
import { takeTurn } from '#server/gate/turns';
import { article, type Check, remove, setupGate, update } from '#server/test/gate';
import { ARTICLE, contentType } from '#server/test/host';

const types = [contentType(ARTICLE, { tier: { type: 'string' }, grade: { type: 'string' } })];
const mapped = { [ARTICLE]: ['tier', 'grade'] };
const notBoth = ({ attributes = {} }: Check) =>
  !(attributes['tier'] === 'top' && attributes['grade'] === 'top');

/** A gate whose controller stores the submitted fields a moment later, as a database does. */
function setup() {
  const rows = [1, 2].map((id) => article(id, { tier: 'low', grade: 'low' }));
  const gate = setupGate({ allow: notBoth, mapped, types, rows: { [ARTICLE]: rows } });
  const put = async (data: Record<string, unknown>, id = 'doc1', controller = vi.fn()) => {
    const ctx = await gate.request(
      update(data, {
        params: { id },
        controller: async (request) => {
          await new Promise((resolve) => {
            setTimeout(resolve, 5);
          });
          await controller();
          Object.assign(rows.find(({ documentId }) => documentId === id) ?? {}, data);
          request.body = { data: null, meta: {} };
        },
      }),
    );
    return ctx.status;
  };
  return { ...gate, rows, put };
}

afterEach(() => {
  vi.useRealTimers();
});

it('decides on each write to a document after the one before it', async () => {
  const gate = setup();
  const statuses = await Promise.all([gate.put({ tier: 'top' }), gate.put({ grade: 'top' })]);
  expect(statuses).toEqual([200, 403]);
  expect(gate.rows[0]).toMatchObject({ tier: 'top', grade: 'low' });
});

it('does not hold up other documents', async () => {
  const gate = setup();
  let finish: (() => void) | undefined;
  const blocked = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const slow = gate.put(
    { tier: 'top' },
    'doc1',
    vi.fn(() => blocked),
  );
  expect(await gate.put({ tier: 'top' }, 'doc2')).toBe(200);
  finish?.();
  expect(await slow).toBe(200);
});

it('goes on after a write that was refused or failed', async () => {
  const gate = setup();
  const failing = vi.fn(async () => {
    throw new Error('database');
  });
  const results = await Promise.allSettled([
    gate.put({ tier: 'top', grade: 'top' }),
    gate.put({ tier: 'mid' }, 'doc1', failing),
    gate.request(remove({ params: { id: 'doc1' } })),
  ]);
  expect(results.map(({ status }) => status)).toEqual(['fulfilled', 'rejected', 'fulfilled']);
  expect(await gate.put({ tier: 'mid' })).toBe(200);
});

it('does not wait for itself when a request is decided twice', async () => {
  const gate = setup();
  const again = vi.fn(async (ctx: RequestContext) => {
    await gate.auth.verify(ctx.state.auth, ctx.state.route?.config?.auth);
    ctx.body = { data: null, meta: {} };
  });
  const ctx = await gate.request(update({ tier: 'mid' }, { controller: again }));
  expect(ctx.status).toBe(200);
});

it('answers 503 when its turn does not come', async () => {
  vi.useFakeTimers();
  const gate = setup();
  const end = await takeTurn(JSON.stringify([ARTICLE, { documentId: 'doc1' }]));
  const answer = gate.request(update({ tier: 'mid' }));
  await vi.advanceTimersByTimeAsync(10_000);
  expect((await answer).status).toBe(503);
  expect(gate.controller).not.toHaveBeenCalled();
  end();
});

it('gives up when its turn does not come, without blocking the next', async () => {
  vi.useFakeTimers();
  const endFirst = await takeTurn('key');
  const second = expect(takeTurn('key')).rejects.toThrow('takes too long');
  await vi.advanceTimersByTimeAsync(10_000);
  await second;
  const third = takeTurn('key');
  endFirst();
  expect(await third).toBeTypeOf('function');
});
