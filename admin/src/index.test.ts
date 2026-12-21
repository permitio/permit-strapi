import { expect, it, vi } from 'vitest';
import admin from '#admin/index';

it('registers a lazy admin page and a matching plugin initializer', async () => {
  const app = { addMenuLink: vi.fn(), registerPlugin: vi.fn() };
  admin.register(app);
  expect(app.addMenuLink).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      to: 'plugins/permit-strapi',
      Component: expect.any(Function),
      icon: expect.any(Function),
    }),
  );
  expect(app.registerPlugin).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      id: 'permit-strapi',
      isReady: false,
      initializer: expect.any(Function),
    }),
  );
  await expect(admin.registerTrads({ locales: ['en', 'de'] })).resolves.toEqual([
    { locale: 'en', data: {} },
    { locale: 'de', data: {} },
  ]);
});
