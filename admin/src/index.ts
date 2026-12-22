import { PLUGIN_ID } from '#admin/pluginId';
import { PluginIcon } from '#admin/components/PluginIcon';
import { SETTINGS_PERMISSIONS } from '#admin/permissions';

interface AdminApp {
  addMenuLink(options: {
    to: string;
    icon: typeof PluginIcon;
    intlLabel: { id: string; defaultMessage: string };
    permissions: typeof SETTINGS_PERMISSIONS;
    Component(): Promise<{ default: React.ComponentType }>;
  }): void;
  registerPlugin(options: { id: string; name: string }): void;
}

export default {
  register(app: AdminApp) {
    app.addMenuLink({
      to: `plugins/${PLUGIN_ID}`,
      icon: PluginIcon,
      intlLabel: {
        id: `${PLUGIN_ID}.plugin.name`,
        defaultMessage: 'Permit.io',
      },
      permissions: SETTINGS_PERMISSIONS,
      Component: () => import('#admin/pages/App').then(({ App }) => ({ default: App })),
    });

    app.registerPlugin({ id: PLUGIN_ID, name: PLUGIN_ID });
  },
};
