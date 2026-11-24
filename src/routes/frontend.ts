import type { FastifyInstance } from 'fastify';
import { readFile } from 'node:fs/promises';

/** An explicit asset list keeps configuration, database, and source files private. */
export function registerFrontendRoutes(app: FastifyInstance) {
  const files: Record<string, [string, string]> = {
    '/': ['index.html', 'text/html; charset=utf-8'],
    '/styles.css': ['styles.css', 'text/css; charset=utf-8'],
    '/app.js': ['app.js', 'text/javascript; charset=utf-8'],
    '/ui.js': ['ui.js', 'text/javascript; charset=utf-8'],
    '/requests.js': ['requests.js', 'text/javascript; charset=utf-8'],
    '/account.js': ['account.js', 'text/javascript; charset=utf-8'],
    '/admin.js': ['admin.js', 'text/javascript; charset=utf-8'],
  };
  for (const [path, [file, contentType]] of Object.entries(files)) {
    app.get(path, { schema: { hide: true }, config: { rateLimit: false } }, async (_request, reply) => {
      const body = await readFile(new URL(`../../public/${file}`, import.meta.url));
      return reply.type(contentType).send(body);
    });
  }
}
