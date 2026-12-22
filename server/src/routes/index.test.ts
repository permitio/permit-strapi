import { expect, it } from 'vitest';
import plugin from '#server/index';
import { createHost } from '#server/test/host';

const groups = Object.values(plugin.routes).map((group) => group());
const routes = groups.flatMap((group) => group.routes);

it('only has admin routes', () => {
  expect(groups.map(({ type }) => type)).toEqual(['admin']);
});

it.each(routes)('$method $path needs an admin with the permission', ({ config }) => {
  expect(config).toEqual({
    policies: [
      'admin::isAuthenticatedAdmin',
      {
        name: 'admin::hasPermissions',
        config: { actions: ['plugin::permit-strapi.settings'] },
      },
    ],
  });
});

it.each(routes)('$method $path leads to a controller action', ({ handler }) => {
  const { strapi } = createHost();
  const [name = '', action = ''] = handler.split('.');
  const controllers = Object.entries(plugin.controllers);
  const controller = controllers.find(([key]) => key === name)?.[1]({ strapi });
  expect(controller).toHaveProperty(action, expect.any(Function));
});
