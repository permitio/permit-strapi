// @vitest-environment jsdom
import { article, blogPost, homepage, startServer } from '#admin/testing/server';
import { click, endAnimation, renderApp, type } from '#admin/testing/render';
import { del, get, post, toggleNotification } from '#admin/testing/strapi-admin';
import { describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { navigate, proceed } from '#admin/testing/react-router-dom';
import { httpError } from '#admin/testing/deferred';

const rebacOn = { enabled: true, creatorRole: 'owner' };
const status = (text: string | RegExp) => screen.findByText(text);
const isOn = (name: string) =>
  screen.getByRole('switch', { name }).getAttribute('aria-checked') === 'true';

describe('access and connection', () => {
  it('requires the settings permission', async () => {
    startServer();
    renderApp();
    expect(await screen.findByTestId('plugin::permit-strapi.settings')).toBeDefined();
  });

  it('shows a failed load as an error, not as a missing connection', async () => {
    const failures = startServer();
    failures.set('GET config', httpError(500));
    renderApp();
    await status(/Could not load the connection to Permit/u);
    expect(screen.queryByLabelText(/API key/u)).toBeNull();

    failures.clear();
    await click('button', 'Try again');
    expect(await screen.findByRole('heading', { name: 'Connection' })).toBeDefined();
    expect(document.activeElement).toBe(screen.getByRole('main', { name: 'Permit.io' }));
  });

  it('shows a connection from config/plugins read-only', async () => {
    startServer({
      config: { configured: true, source: 'config', pdpUrl: 'http://pdp:7000', apiKey: '***' },
    });
    renderApp();
    await status('config/plugins');
    expect(screen.queryByRole('button', { name: 'Update connection' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Disconnect' })).toBeNull();
  });

  it('disconnects only after the user confirms', async () => {
    startServer();
    renderApp();
    await click('button', 'Disconnect');
    const dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
    expect(del).not.toHaveBeenCalled();

    fireEvent.click(dialog.getByRole('checkbox'));
    fireEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
    expect(await screen.findByRole('heading', { name: 'Get started' })).toBeDefined();
    expect(del).toHaveBeenCalledExactlyOnceWith('/permit-strapi/config');
    expect(document.activeElement).toBe(screen.getByRole('main'));
  });
});

it('announces in the dialog that disconnecting failed', async () => {
  startServer().set('DELETE config', httpError(500));
  renderApp();
  await click('button', 'Disconnect');
  const dialog = within(await screen.findByRole('alertdialog'));
  // Screen readers only announce changes of a region that was there before.
  const region = dialog.getByRole('status');
  fireEvent.click(dialog.getByRole('checkbox'));
  fireEvent.click(dialog.getByRole('button', { name: 'Disconnect' }));
  await status(/Could not disconnect/u);
  expect(region.textContent).toMatch(/Could not disconnect/u);
});

describe('first connection', () => {
  it('checks the fields before sending them', async () => {
    startServer({ config: { configured: false } });
    renderApp();
    await type(/PDP URL/u, 'localhost:7766');
    await click('button', 'Connect to Permit.io');
    await status('Enter an API key.');
    await status('Enter a URL that starts with http:// or https://.');
    expect(document.activeElement).toBe(screen.getByLabelText(/API key/u));
    expect(post).not.toHaveBeenCalled();
  });

  it('says what the server found wrong and keeps the values', async () => {
    const failures = startServer({ config: { configured: false } });
    failures.set('POST config', httpError(400, 'This is not an environment key.'));
    renderApp();
    await type(/API key/u, 'permit_key_test');
    await click('button', 'Connect to Permit.io');
    await status('Could not connect. This is not an environment key.');
    expect(screen.getByLabelText<HTMLInputElement>(/API key/u).value).toBe('permit_key_test');
  });

  it('uses the Cloud PDP for an empty URL and masks the key afterwards', async () => {
    startServer({ config: { configured: false } });
    renderApp();
    await type(/API key/u, ' permit_key_test ');
    await type(/PDP URL/u, '');
    await click('button', 'Connect to Permit.io');
    await status('********test');
    expect(post).toHaveBeenCalledExactlyOnceWith('/permit-strapi/config', {
      apiKey: 'permit_key_test',
      pdpUrl: 'https://cloudpdp.api.permit.io',
    });
    expect(toggleNotification).toHaveBeenCalledOnce();
  });
});

describe('user sync', () => {
  it.each([
    [{ synced: 0, failed: 3, total: 3 }, 'Synced 0 of 3 users. 3 failed.'],
    [{ synced: 2, failed: 1, total: 3 }, 'Synced 2 of 3 users. 1 failed.'],
  ])('says that a sync failed for some or all users: %o', async (result, expected) => {
    startServer();
    renderApp();
    await screen.findByRole('switch', { name: 'Article' });
    post.mockResolvedValueOnce({ data: result });
    await click('button', 'Sync All Users');
    await status(`${expected} Check the Strapi log for the reason.`);
    expect(post).toHaveBeenCalledExactlyOnceWith('/permit-strapi/sync-users', {});
  });

  it('forgets the result once another environment is connected', async () => {
    startServer();
    renderApp();
    await screen.findByRole('switch', { name: 'Article' });
    post.mockResolvedValueOnce({ data: { synced: 3, failed: 0, total: 3 } });
    await click('button', 'Sync All Users');
    await status('Synced 3 of 3 users.');
    await click('button', 'Update connection');
    await type(/API key/u, 'permit_key_next');
    await click('button', 'Save connection');
    await status('********next');
    expect(screen.queryByText('Synced 3 of 3 users.')).toBeNull();
  });

  it('says that the request itself failed', async () => {
    startServer().set('POST sync-users', httpError(500));
    renderApp();
    await click('button', 'Sync All Users');
    await status('Could not sync the users. Check the Strapi log for the reason.');
  });
});

describe('protected resources', () => {
  it('shows each type with its kind and Permit key', async () => {
    startServer({ excludedResources: [blogPost.uid] });
    renderApp();
    const toggle = await screen.findByRole('switch', { name: 'Post' });
    const description = document.querySelector(`[id="${toggle.getAttribute('aria-describedby')}"]`);
    expect(description?.textContent).toBe('Collection type · Permit key: blog_post');
    expect(isOn('Post')).toBe(false);
    expect(isOn('Homepage')).toBe(true);
  });

  it('asks before it saves that a type is no longer protected', async () => {
    startServer();
    renderApp();
    await click('switch', 'Article');
    await click('button', 'Save protected resources');
    expect(post).not.toHaveBeenCalled();
    await click('button', 'Turn protection off');
    await status('Protected resources saved.');
    expect(post).toHaveBeenCalledExactlyOnceWith('/permit-strapi/excluded-resources', {
      excludedResources: [article.uid],
    });
    await waitFor(() =>
      expect(document.activeElement).toBe(
        screen.getByRole('button', { name: 'Save protected resources' }),
      ),
    );
  });

  it('saves new protection without a question', async () => {
    startServer({ excludedResources: [blogPost.uid] });
    renderApp();
    await click('switch', 'Post');
    await click('button', 'Save protected resources');
    await status('Protected resources saved.');
    expect(post).toHaveBeenCalledExactlyOnceWith('/permit-strapi/excluded-resources', {
      excludedResources: [],
    });
  });

  it('does not turn off protection that was turned on elsewhere', async () => {
    startServer({ excludedResources: [article.uid] });
    renderApp();
    await click('switch', 'Post');
    await post('/permit-strapi/excluded-resources', { excludedResources: [] });
    post.mockClear();
    await click('button', 'Save protected resources');
    await click('button', 'Turn protection off');
    await status(/They were changed elsewhere after this page loaded them/u);
    expect(post).not.toHaveBeenCalled();
  });
});

describe('attributes', () => {
  it('warns about the Cloud PDP as soon as a field is chosen', async () => {
    startServer();
    renderApp();
    await click('button', 'User Attributes');
    expect(screen.queryByText(/The Cloud PDP doesn't use these attributes/u)).toBeNull();
    await click('checkbox', /region/u);
    await status(/The Cloud PDP doesn't use these attributes/u);
    await click('button', 'Save User Attributes');
    await status(/User attributes saved\. Use Sync All Users/u);
    expect(post).toHaveBeenCalledWith('/permit-strapi/user-attribute-mappings', {
      mappings: ['region'],
    });
  });

  it('does not warn with a PDP of your own', async () => {
    startServer({
      config: { configured: true, source: 'store', pdpUrl: 'http://pdp:7000', apiKey: '***' },
      userMappings: ['region'],
    });
    renderApp();
    await screen.findByRole('heading', { name: 'ABAC Attribute Mapping' });
    expect(screen.queryByText(/The Cloud PDP doesn't use these attributes/u)).toBeNull();
  });

  it('saves the fields of protected types, single types included', async () => {
    startServer({
      excludedResources: [blogPost.uid],
      resourceMappings: { [article.uid]: ['title'] },
    });
    renderApp();
    await click('button', 'Resource Attributes');
    const group = within(await screen.findByRole('group', { name: 'Attributes of Homepage' }));
    expect(screen.queryByRole('group', { name: 'Attributes of Post' })).toBeNull();
    fireEvent.click(group.getByRole('checkbox'));
    await click('button', 'Save Resource Attributes');
    await status('Resource attributes saved.');
    expect(post).toHaveBeenCalledWith('/permit-strapi/resource-attribute-mappings', {
      mappings: { [article.uid]: ['title'], [homepage.uid]: ['title'] },
    });
  });
});

describe('ReBAC', () => {
  it('leaves out single types and keeps the creator role off by default', async () => {
    startServer({ rebac: { [article.uid]: rebacOn } });
    renderApp();
    await click('button', 'Article');
    await screen.findByRole('switch', { name: 'Assign a role to the creator' });
    expect(isOn('Assign a role to the creator')).toBe(false);
    expect(screen.queryByRole('button', { name: 'Homepage' })).toBeNull();
  });

  it('saves the creator role switch', async () => {
    startServer({ rebac: { [article.uid]: rebacOn } });
    renderApp();
    await click('button', 'Article');
    await click('switch', 'Assign a role to the creator');
    await click('button', 'Save ReBAC settings');
    await status('ReBAC settings saved.');
    expect(post).toHaveBeenCalledExactlyOnceWith('/permit-strapi/rebac-config', {
      config: { [article.uid]: { ...rebacOn, assignCreatorRole: true } },
    });
  });

  it('does not save an empty creator role, and opens the type to correct', async () => {
    startServer({
      rebac: { [article.uid]: { enabled: true, creatorRole: '', assignCreatorRole: true } },
    });
    renderApp();
    await click('button', 'Save ReBAC settings');
    await status('Not saved. Correct the creator role of Article.');
    await status('Enter the key of the role to assign.');
    expect(post).not.toHaveBeenCalled();
  });

  it('keeps edits on screen when the protection of their type is turned off', async () => {
    startServer({ rebac: { [article.uid]: { ...rebacOn, assignCreatorRole: true } } });
    renderApp();
    await click('button', 'Article');
    await type(/^Creator role key/u, '');
    await click('switch', 'Article');
    await click('button', 'Save protected resources');
    await click('button', 'Turn protection off');
    await status('Protected resources saved.');
    await click('button', 'Save ReBAC settings');
    await status('Not saved. Correct the creator role of Article.');
    await type(/^Creator role key/u, 'owner');
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Article' })).toBeNull());
  });

  it('shows the stored instance roles after a page load and keeps them when one is added', async () => {
    startServer({
      rebac: { [article.uid]: rebacOn },
      roles: { [article.uid]: [{ key: 'owner', name: 'Owner' }] },
    });
    renderApp();
    await click('button', 'Article');
    expect(await screen.findByDisplayValue('owner')).toBeDefined();
    await click('button', 'Add role');
    fireEvent.change(screen.getAllByLabelText(/^Key/u)[1] as Element, {
      target: { value: 'editor' },
    });
    fireEvent.change(screen.getAllByLabelText(/^Name/u)[1] as Element, {
      target: { value: 'Editor' },
    });
    await click('button', 'Save roles');
    await status('Instance roles saved.');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/permit-strapi/instance-roles/api%3A%3Aarticle.article',
      {
        roles: [
          { key: 'owner', name: 'Owner' },
          { key: 'editor', name: 'Editor' },
        ],
      },
    );
  });

  it('asks before it removes a saved role, then moves the focus on', async () => {
    startServer({
      rebac: { [article.uid]: rebacOn },
      roles: { [article.uid]: [{ key: 'owner', name: 'Owner' }] },
    });
    renderApp();
    await click('button', 'Article');
    await click('button', 'Remove Owner');
    const dialog = within(await screen.findByRole('alertdialog'));
    fireEvent.click(dialog.getByRole('button', { name: 'Remove' }));
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Add role' })),
    );
    expect(screen.queryByDisplayValue('owner')).toBeNull();
    await click('button', 'Save roles');
    await status('Instance roles saved.');
    expect(post).toHaveBeenCalledExactlyOnceWith(
      '/permit-strapi/instance-roles/api%3A%3Aarticle.article',
      { roles: [] },
    );
  });

  it('syncs the entries only once ReBAC is saved', async () => {
    startServer();
    renderApp();
    await click('button', 'Article');
    await click('switch', 'ReBAC for Article');
    await click('button', 'Sync Instances');
    expect(post).not.toHaveBeenCalled();
    await click('button', 'Save ReBAC settings');
    await status('ReBAC settings saved.');
    post.mockResolvedValueOnce({ data: { synced: 3, failed: 1, total: 4 } });
    await click('button', 'Sync Instances');
    await status(/3 of 4/u);
    expect(post).toHaveBeenLastCalledWith(
      '/permit-strapi/sync-instances/api%3A%3Aarticle.article',
      {},
    );
  });

  it('offers no roles to save when they could not be loaded', async () => {
    const failures = startServer({ rebac: { [article.uid]: rebacOn } });
    failures.set('GET instance-roles', httpError(500));
    renderApp();
    await click('button', 'Article');
    await status(/Could not load the instance roles/u);
    expect(screen.queryByRole('button', { name: 'Save roles' })).toBeNull();

    failures.clear();
    await click('button', 'Try again');
    await screen.findByRole('button', { name: 'Save roles' });
    expect(document.activeElement).toBe(
      screen.getByRole('region', { name: 'ReBAC Configuration' }),
    );
  });

  it('keeps unsaved roles when the panel is closed and opened again', async () => {
    startServer({ rebac: { [article.uid]: rebacOn } });
    renderApp();
    await click('button', 'Article');
    await click('button', 'Add role');
    await type(/^Key/u, 'draft');
    const panel = screen.getByRole('region', { name: 'Article' });
    await click('button', 'Article');
    endAnimation(panel);
    expect(screen.queryByDisplayValue('draft')).toBeNull();
    await click('button', 'Article');
    expect(await screen.findByDisplayValue('draft')).toBeDefined();
    expect(get.mock.calls.filter(([url]) => url.includes('instance-roles'))).toHaveLength(1);
  });
});

describe('leaving with unsaved changes', () => {
  it('asks first, and warns when the tab is closed', async () => {
    startServer();
    renderApp();
    await screen.findByRole('switch', { name: 'Article' });
    expect(navigate('/content-manager')).toBe(false);

    await click('switch', 'Article');
    const closing = new Event('beforeunload', { cancelable: true });
    globalThis.dispatchEvent(closing);
    expect(closing.defaultPrevented).toBe(true);

    expect(navigate('/content-manager')).toBe(true);
    await click('button', 'Stay on this page');
    expect(isOn('Article')).toBe(false);
    expect(proceed).not.toHaveBeenCalled();

    navigate('/content-manager');
    await click('button', 'Leave without saving');
    expect(proceed).toHaveBeenCalledOnce();
  });

  it('does not ask once everything is saved', async () => {
    startServer({ excludedResources: [article.uid] });
    renderApp();
    await click('switch', 'Article');
    await click('button', 'Save protected resources');
    await status('Protected resources saved.');
    expect(navigate('/content-manager')).toBe(false);
  });
});
