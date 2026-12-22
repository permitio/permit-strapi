import { expect, it } from 'vitest';
import { resolveUser } from '#server/gate/user';
import { createHost, USER } from '#server/test/host';

it('does not describe a user that no longer exists', async () => {
  const { strapi } = createHost();
  await expect(resolveUser(strapi, 9, ['region'])).rejects.toThrow('Missing user');
});

it('says that a relation is empty, so Permit does not use the ID it has stored', async () => {
  const row = { id: 1, email: 'a@example.test', username: 'a', region: null, role: null };
  const { strapi } = createHost({ rows: { [USER]: [row] } });
  await expect(resolveUser(strapi, 1, ['region', 'role'])).resolves.toEqual({
    key: 'strapi-1',
    attributes: { roleId: null, strapiId: 1 },
  });
});
