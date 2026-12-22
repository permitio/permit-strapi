import { expect, it } from 'vitest';
import type { Entity } from '#server/strapi';
import {
  article,
  type Check,
  type GateOptions,
  HOMEPAGE,
  remove,
  setupGate,
  update,
} from '#server/test/gate';

const euOnly = ({ attributes }: Check) => attributes?.['region'] === 'eu';
const setup = (rows: Entity[], options: GateOptions = {}) =>
  setupGate({
    allow: euOnly,
    mapped: { [HOMEPAGE]: ['region'] },
    rows: { [HOMEPAGE]: rows },
    ...options,
  });
const home = { uid: HOMEPAGE, params: {} };

it('decides on the stored row, although the route has no ID', async () => {
  const gate = setup([article(1, { region: 'us' })]);
  expect((await gate.request(remove(home))).status).toBe(403);
  expect((await gate.request(update({ region: 'eu' }, home))).status).toBe(403);
});

it('decides on the first update as on a new row', async () => {
  const gate = setup([]);
  expect((await gate.request(update({ region: 'us' }, home))).status).toBe(403);
  expect((await gate.request(update({ region: 'eu' }, home))).status).toBe(200);
  expect(gate.checks[1]).toEqual({
    user: 'strapi-1',
    action: 'update',
    type: 'homepage',
    attributes: { region: 'eu' },
  });
});

it('checks other actions by type when there is no row', async () => {
  const gate = setup([]);
  expect((await gate.request(remove(home))).status).toBe(403);
  expect(gate.checks).toEqual([{ user: 'strapi-1', action: 'delete', type: 'homepage' }]);
});
