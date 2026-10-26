import { buildApp } from './app';
import { configSchema } from './config';
import { configureTracing, shutdownTracing } from '@cutline/observability';
await configureTracing('cutline-api');
const config = configSchema.parse(process.env);
const app = await buildApp({ config, backgroundWorkers: true });
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    void app
      .close()
      .then(shutdownTracing)
      .then(() => process.exit(0));
  });
try {
  await app.listen({ host: config.HOST, port: config.PORT });
} catch (error) {
  app.log.error(error);
  process.exitCode = 1;
  await app.close();
}
