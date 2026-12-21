import { PLUGIN_ID } from '#admin/pluginId';
import { Initializer } from '#admin/components/Initializer';
import { PluginIcon } from '#admin/components/PluginIcon';

interface AdminApp {
  addMenuLink(options: {
    to: string;
    icon: typeof PluginIcon;
    intlLabel: { id: string; defaultMessage: string };
    Component(): Promise<React.ComponentType>;
  }): void;
  registerPlugin(options: {
    id: string;
    initializer: typeof Initializer;
    isReady: boolean;
    name: string;
  }): void;
}

export default {
  register(app: AdminApp) {
    app.addMenuLink({
      to: `plugins/${PLUGIN_ID}`,
      icon: PluginIcon,
      intlLabel: {
        id: `${PLUGIN_ID}.plugin.name`,
        defaultMessage: PLUGIN_ID,
      },
      Component: async () => {
        const { App } = await import('#admin/pages/App');

        return App;
      },
    });

    app.registerPlugin({
      id: PLUGIN_ID,
      initializer: Initializer,
      isReady: false,
      name: PLUGIN_ID,
    });
  },

  async registerTrads({ locales }: { locales: string[] }) {
    return locales.map((locale) => ({ data: {}, locale }));
  },
};
