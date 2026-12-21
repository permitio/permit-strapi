/**
 * Application methods
 */
import bootstrap from '#server/bootstrap';
import destroy from '#server/destroy';
import register from '#server/register';

/**
 * Plugin server methods
 */
import config from '#server/config';
import contentTypes from '#server/content-types';
import controllers from '#server/controllers';
import middlewares from '#server/middlewares';
import policies from '#server/policies';
import routes from '#server/routes';
import services from '#server/services';

const plugin = {
  register,
  bootstrap,
  destroy,
  config,
  controllers,
  routes,
  services,
  contentTypes,
  policies,
  middlewares,
};

export default plugin;
