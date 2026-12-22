import { expect, it, vi } from 'vitest';
import admin from '#admin/index';

it('registers the plugin and a lazy admin page behind the settings permission', async () => {
  const app = { addMenuLink: vi.fn(), registerPlugin: vi.fn() };
  admin.register(app);
  expect(app.addMenuLink).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      to: 'plugins/permit-strapi',
      permissions: [{ action: 'plugin::permit-strapi.settings', subject: null }],
      Component: expect.any(Function),
      icon: expect.any(Function),
    }),
  );
  expect(app.registerPlugin).toHaveBeenCalledExactlyOnceWith({
    id: 'permit-strapi',
    name: 'permit-strapi',
  });
  const load = app.addMenuLink.mock.calls[0]?.[0].Component;
  await expect(load()).resolves.toEqual({ default: expect.any(Function) });
});
