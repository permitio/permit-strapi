import { parseConnection } from '#server/utils/connection';

/** Options for `config/plugins`. Strapi does not start when the validator throws. */
export default {
  default: {},
  validator(config: Record<string, unknown>) {
    parseConnection(config);
  },
};
