import websocket from '@fastify/websocket';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { EVENT_CHANNEL, redisConnection } from '@cutline/queue';
import { eventSchema } from '@cutline/schema';
import type { TimelineStore } from './persistence';
import { isWebOrigin } from './origin';
export async function registerEvents(
  app: FastifyInstance,
  store: TimelineStore,
  owner: (r: FastifyRequest) => Promise<string>,
  origin: string,
) {
  await app.register(websocket);
  app.get('/projects/:id/events', { websocket: true }, (socket, request) => {
    const connection = redisConnection();
    socket.on('error', (error) => request.log.error(error));
    socket.on('close', () => connection.disconnect());
    void (async () => {
      if (
        request.headers.origin &&
        !isWebOrigin(request.headers.origin, origin)
      )
        throw new Error('Origin not allowed');
      const user = await owner(request),
        { id } = z.object({ id: z.string().uuid() }).parse(request.params);
      await store.project(user, id);
      connection.on('message', (_channel, data) => {
        try {
          if (data.length > 1024 * 1024)
            throw new Error('Event exceeds size limit');
          const parsed = eventSchema.safeParse(JSON.parse(data));
          if (
            parsed.success &&
            parsed.data.projectId === id &&
            socket.readyState === 1
          )
            socket.send(JSON.stringify(parsed.data));
        } catch (error) {
          request.log.warn({ err: error }, 'Invalid event discarded');
        }
      });
      await connection.subscribe(EVENT_CHANNEL);
      const assets = await store.db
        .collection('assets')
        .find({ projectId: id }, { projection: { _id: 0 } })
        .toArray();
      socket.send(
        JSON.stringify({
          type: 'snapshot',
          projectId: id,
          payload: { assets, seq: (await store.project(user, id)).headVersion },
        }),
      );
    })().catch((error) => {
      request.log.warn(error);
      socket.close(1008, 'Subscription denied');
      connection.disconnect();
    });
  });
}
