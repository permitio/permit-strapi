import attributes from '#server/controllers/attributes';
import connection from '#server/controllers/connection';
import contentTypes from '#server/controllers/content-types';
import rebac from '#server/controllers/rebac';
import sync from '#server/controllers/sync';

const controllers = { attributes, connection, contentTypes, rebac, sync };

export default controllers;
