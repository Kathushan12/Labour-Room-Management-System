import type { Express } from 'express';

interface Layer {
  name: string;
  regexp: RegExp;
  keys?: { name: string }[];
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle: { stack?: Layer[] };
}

// Express 4 keeps router.use('/:wardId/shifts') only as a regexp such as
// ^(?:\/([^/]+?))\/shifts\/?(?=\/|$); turn it back into '/{wardId}/shifts'.
const MOUNT_END = '\\/?(?=\\/|$)';
const MOUNT_PARAM = '(?:\\/([^/]+?))';

function mountPath(layer: Layer): string {
  const source = layer.regexp.source;
  if (!source.startsWith('^') || !source.endsWith(MOUNT_END)) {
    throw new Error(`Unexpected router mount pattern: ${source}`);
  }
  let path = source.slice(1, -MOUNT_END.length);
  for (const key of layer.keys ?? []) path = path.replace(MOUNT_PARAM, `\\/{${key.name}}`);
  return path.split('\\/').join('/');
}

const normalise = (path: string) => path.replace(/:(\w+)/g, '{$1}').replace(/(.)\/$/, '$1');

// Every "METHOD /path" the app serves, with :param written as {param} as in OpenAPI.
export function listExpressRoutes(app: Express): string[] {
  const routes = new Set<string>();
  const walk = (stack: Layer[], prefix: string) => {
    for (const layer of stack) {
      if (layer.route) {
        const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
        for (const path of paths) {
          for (const method of Object.keys(layer.route.methods)) {
            if (method !== '_all')
              routes.add(`${method.toUpperCase()} ${normalise(prefix + path)}`);
          }
        }
      } else if (layer.name === 'router' && layer.handle.stack) {
        walk(layer.handle.stack, prefix + mountPath(layer));
      }
    }
  };
  walk((app as unknown as { _router: { stack: Layer[] } })._router.stack, '');
  return [...routes].sort();
}
