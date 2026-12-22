import bootstrap from '#server/bootstrap';
import config from '#server/config';
import controllers from '#server/controllers';
import destroy from '#server/destroy';
import register from '#server/register';
import routes from '#server/routes';
import services from '#server/services';

const plugin = { register, bootstrap, destroy, config, controllers, routes, services };

export default plugin;
