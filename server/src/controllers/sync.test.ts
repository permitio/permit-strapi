import { expect, it } from 'vitest';
import { callRoute } from '#server/test/controller';
import { createEnvironment } from '#server/test/environment';
import { ARTICLE, CONNECTION, contentType, createHost, ROLE, USER } from '#server/test/host';

const HOMEPAGE = 'api::homepage.homepage';
const EDITOR = { id: 1, name: 'Editor', type: 'editor' };

function setup(stored: Record<string, unknown>) {
  return createHost({
    permit: createEnvironment(),
    contentTypes: [contentType(HOMEPAGE, {}, { kind: 'singleType' })],
    rows: {
      [USER]: [{ id: 1, username: 'jane', email: 'jane@example.com', role: EDITOR }],
      [ROLE]: [EDITOR],
      [ARTICLE]: [{ id: 1, documentId: 'a' }],
    },
    stored,
  });
}

it('syncs all users and all documents of a type', async () => {
  const host = setup({ config: CONNECTION });
  const result = { status: 200, body: { synced: 1, failed: 0, total: 1 } };
  await expect(callRoute(host, 'POST /sync-users')).resolves.toEqual(result);
  await expect(callRoute(host, `POST /sync-instances/${ARTICLE}`)).resolves.toEqual(result);
});

it('refuses both without a connection', async () => {
  const host = setup({});
  await expect(callRoute(host, 'POST /sync-users')).resolves.toMatchObject({ status: 400 });
  const instances = await callRoute(host, `POST /sync-instances/${ARTICLE}`);
  expect(instances.status).toBe(400);
});

it.each([HOMEPAGE, 'api::gone.gone', USER])('has no instances for %s', async (uid) => {
  const answer = await callRoute(setup({ config: CONNECTION }), `POST /sync-instances/${uid}`);
  expect(answer.status).toBe(404);
});

it('refuses to sync the instances of an excluded type', async () => {
  const host = setup({ config: CONNECTION, excludedResources: [ARTICLE] });
  const answer = await callRoute(host, `POST /sync-instances/${ARTICLE}`);
  expect(answer.status).toBe(400);
});
