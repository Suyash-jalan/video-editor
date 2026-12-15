import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { identifier, opGroupSchema, tick } from '@cutline/schema';
import { TimelineError } from '@cutline/timeline-engine';
import { ApiError, TimelineStore } from './persistence';
import { registerAuth } from './auth';
import type { Config } from './config';
import { registerMedia } from './media';
import { registerEvents } from './events';
import { registerRenders } from './renders';
import { registerAgent } from './agent';
const params = z.object({ id: identifier });
const actionBody = z.object({ baseSeq: tick, groupId: identifier }).strict();
export async function registerProjects(
  app: FastifyInstance,
  config: Config,
  provided?: TimelineStore,
  backgroundWorkers = false,
) {
  const store = provided ?? new TimelineStore(config.MONGO_URL);
  app.setErrorHandler((error, request, reply) => {
    if (error instanceof z.ZodError)
      return reply
        .code(400)
        .send({ error: 'Invalid input', issues: error.issues });
    if (error instanceof TimelineError)
      return reply
        .code(422)
        .send({ error: 'Invalid timeline', issues: error.issues });
    if (error instanceof ApiError)
      return reply
        .code(error.statusCode)
        .send({ error: error.message, details: error.details });
    request.log.error(error);
    const status =
      error instanceof Error &&
      'statusCode' in error &&
      typeof error.statusCode === 'number'
        ? error.statusCode
        : 500;
    return reply.code(status).send({
      error:
        status < 500 && error instanceof Error
          ? error.message
          : 'Internal server error',
    });
  });
  const owner = await registerAuth(app, store, config.WEB_ORIGIN);
  await registerMedia(app, store, owner, config);
  await registerEvents(app, store, owner, config.WEB_ORIGIN);
  await registerRenders(app, store, owner);
  const agent = await registerAgent(app, store, owner, backgroundWorkers);
  app.addHook('onClose', async () => {
    await agent.close();
    if (!provided) await store.close();
  });
  app.post('/projects', async (request, reply) => {
    const user = await owner(request);
    const input = z
      .object({ name: z.string().trim().min(1).max(200) })
      .strict()
      .parse(request.body);
    return reply.code(201).send(await store.create(user, input.name));
  });
  app.get('/projects', async (request) => store.list(await owner(request)));
  app.get('/projects/:id', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params);
    const p = await store.project(user, id);
    return {
      id: p.id,
      name: p.name,
      ownerId: p.ownerId,
      fps: p.fps,
      width: p.width,
      height: p.height,
      createdAt: p.createdAt,
      updatedAt: p.updatedAt,
      headVersion: p.headVersion,
    };
  });
  app.patch('/projects/:id', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params),
      input = z
        .object({ name: z.string().trim().min(1).max(200) })
        .strict()
        .parse(request.body);
    await store.project(user, id);
    await store.db
      .collection('projects')
      .updateOne(
        { id, ownerId: user },
        { $set: { name: input.name, updatedAt: new Date().toISOString() } },
      );
    return { id, ...input };
  });
  // Worker maintenance resumes cleanup from the durable tombstone after restarts.
  app.delete('/projects/:id', async (request, reply) => {
    const user = await owner(request),
      { id } = params.parse(request.params);
    await store.project(user, id);
    if (
      await store.db
        .collection('assets')
        .countDocuments({ projectId: id, status: 'processing' })
    )
      throw new ApiError(
        409,
        'Wait for indexing to finish before deleting this project',
      );
    if (
      await store.db.collection('renders').countDocuments({
        projectId: id,
        status: { $in: ['queued', 'running'] },
      })
    )
      throw new ApiError(
        409,
        'Cancel active renders before deleting this project',
      );
    await store.db
      .collection('projects')
      .updateOne({ id, ownerId: user }, { $set: { deleted: true } });
    return reply.code(204).send();
  });
  app.get('/projects/:id/timeline', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params);
    return store.load(user, id);
  });
  app.post('/projects/:id/ops', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params),
      input = opGroupSchema.parse(request.body);
    if (input.ops.some((op) => op.type === 'restoreState'))
      throw new ApiError(400, 'Internal operation is not allowed');
    return store.append(user, id, input);
  });
  for (const mode of ['undo', 'redo'] as const)
    app.post(`/projects/:id/${mode}`, async (request) => {
      const user = await owner(request),
        { id } = params.parse(request.params);
      return store.append(
        user,
        id,
        { ...actionBody.parse(request.body), ops: [] },
        mode,
      );
    });
  app.get('/projects/:id/versions', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params);
    return store.versions(user, id);
  });
  app.post('/projects/:id/versions', async (request) => {
    const user = await owner(request),
      { id } = params.parse(request.params),
      input = z
        .object({ name: z.string().trim().min(1).max(200) })
        .strict()
        .parse(request.body);
    return store.nameVersion(user, id, input.name);
  });
  app.post('/projects/:id/versions/:vid/restore', async (request) => {
    const user = await owner(request),
      { id, vid } = z
        .object({ id: identifier, vid: identifier })
        .parse(request.params),
      input = actionBody.parse(request.body);
    const version = (await store.versions(user, id)).find((v) => v.id === vid);
    if (!version) throw new ApiError(404, 'Version not found');
    return store.append(
      user,
      id,
      { ...input, ops: [] },
      'restore',
      version.seq,
    );
  });
}
