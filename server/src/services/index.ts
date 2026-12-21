import service from '#server/services/service';
import config from '#server/services/config';
import roles from '#server/services/roles';
import users from '#server/services/users';
import instances from '#server/services/instances';

const services = {
  service,
  config,
  roles,
  users,
  instances,
};

export default services;
