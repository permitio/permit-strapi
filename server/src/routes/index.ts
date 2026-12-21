import contentAPIRoutes from '#server/routes/content-api';
import adminAPIRoutes from '#server/routes/admin';

const routes = {
  'content-api': contentAPIRoutes,
  admin: adminAPIRoutes,
};

export default routes;
