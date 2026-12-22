import plugin from '#server/index';
import type { ControllerContext } from '#server/strapi';
import type { Host } from '#server/test/host';

interface Answer {
  status: number;
  body: unknown;
}

/** Calls the handler of an admin route the way Strapi does, without its policies. */
export async function callRoute(
  { strapi }: Host,
  request: `${'GET' | 'POST' | 'DELETE'} /${string}`,
  body?: ControllerContext['request']['body'],
): Promise<Answer> {
  const [method, path = ''] = request.split(' ');
  const [, first = '', uid = ''] = path.split('/');
  const route = plugin.routes
    .admin()
    .routes.find(
      (candidate) =>
        candidate.method === method && candidate.path.replace('/:uid', '') === `/${first}`,
    );
  if (!route) throw new Error(`No route ${request}`);
  const [name = '', action = ''] = route.handler.split('.');
  const answer: Answer = { status: 404, body: undefined };
  const ctx: ControllerContext = {
    params: { uid },
    // Strapi leaves the body out for a request without one.
    request: { body: body as ControllerContext['request']['body'] },
    get body() {
      return answer.body;
    },
    set body(value) {
      Object.assign(answer, { status: 200, body: value });
    },
    badRequest: (message) => void Object.assign(answer, { status: 400, body: message }),
    notFound: (message) => void Object.assign(answer, { status: 404, body: message }),
  };
  const factory = Object.entries(plugin.controllers).find(([key]) => key === name)?.[1];
  const actions: Record<string, (context: ControllerContext) => unknown> = {
    ...factory?.({ strapi }),
  };
  await actions[action]?.(ctx);
  return answer;
}
