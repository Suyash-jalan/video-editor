import { TimelineStore } from '../../apps/api/src/persistence';
import { Storage } from '../../packages/storage/src/index';
import { redisConnection } from '../../packages/queue/src/index';
import { createLogger } from '../../packages/observability/src/index';
import { startRenderWorker } from '../../apps/worker-media/src/render';
const store = new TimelineStore(process.env.MONGO_URL!),
  storage = new Storage(),
  events = redisConnection();
await store.ready();
const worker = startRenderWorker(
  store.db,
  storage,
  events,
  createLogger('render-benchmark', 'error'),
);
process.send?.('ready');
process.on('message', () => {
  void (async () => {
    await worker.close();
    events.disconnect();
    storage.client.destroy();
    await store.close();
    process.exit(0);
  })();
});
