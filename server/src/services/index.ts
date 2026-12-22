import client from '#server/services/client';
import config from '#server/services/config';
import instances from '#server/services/instances';
import pendingUsers from '#server/services/pending-users';
import resources from '#server/services/resources';
import roles from '#server/services/roles';
import users from '#server/services/users';

const services = { client, config, instances, pendingUsers, resources, roles, users };

export default services;
