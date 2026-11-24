import { buildApp } from './app.ts';
import { readConfig } from './config.ts';

try {
  const config = readConfig();
  const app = await buildApp({ config, deliveryWorker: true });
  const shutdown = async () => { await app.close(); process.exitCode = 0; };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);
  await app.listen({ host: config.host, port: config.port });
} catch (error) {
  // Avoid serializing configuration or environment values in startup errors.
  console.error('Backend startup failed. Check your .env configuration and database path.');
  console.error(error instanceof Error ? error.message : 'Unknown error');
  process.exitCode = 1;
}
