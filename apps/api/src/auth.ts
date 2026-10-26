import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { hash, verify, argon2id } from 'argon2';
import cookie from '@fastify/cookie';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { ApiError, type TimelineStore } from './persistence';
import { isWebOrigin } from './origin';

interface User {
  _id: string;
  email: string;
  passwordHash: string;
  createdAt: string;
}
interface Session {
  _id: string;
  userId: string;
  csrf: string;
  expiresAt: Date;
}
const credentials = z
  .object({
    email: z
      .string()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase()),
    password: z.string().min(12).max(256),
  })
  .strict();
const digest = (token: string) =>
  createHash('sha256').update(token).digest('hex');
export async function registerAuth(
  app: FastifyInstance,
  store: TimelineStore,
  origin: string,
) {
  await app.register(cookie);
  const secure = origin.startsWith('https://');
  async function sessionFor(request: FastifyRequest) {
    await store.ready();
    const token = request.cookies.cutline_session;
    if (!token) throw new ApiError(401, 'Sign in required');
    const session = await store.db
      .collection<Session>('sessions')
      .findOne({ _id: digest(token), expiresAt: { $gt: new Date() } });
    if (!session) throw new ApiError(401, 'Session expired');
    return session;
  }
  const owner = async (request: FastifyRequest) => {
    const session = await sessionFor(request);
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
      if (
        request.headers.origin &&
        !isWebOrigin(request.headers.origin, origin)
      )
        throw new ApiError(403, 'Origin not allowed');
      if (request.headers['x-csrf-token'] !== session.csrf)
        throw new ApiError(403, 'CSRF token required');
    }
    return session.userId;
  };
  for (const action of ['register', 'login'] as const) {
    app.post(
      `/auth/${action}`,
      { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } },
      async (request, reply) => {
        if (
          request.headers.origin &&
          !isWebOrigin(request.headers.origin, origin)
        )
          throw new ApiError(403, 'Origin not allowed');
        if (!request.headers['content-type']?.startsWith('application/json'))
          throw new ApiError(415, 'JSON required');
        const input = credentials.parse(request.body);
        await store.ready();
        let user = await store.db
          .collection<User>('users')
          .findOne({ email: input.email });
        if (action === 'register') {
          if (user) throw new ApiError(409, 'Email already registered');
          user = {
            _id: randomUUID(),
            email: input.email,
            passwordHash: await hash(input.password, { type: argon2id }),
            createdAt: new Date().toISOString(),
          };
          try {
            await store.db.collection<User>('users').insertOne(user);
          } catch (error) {
            if (
              error &&
              typeof error === 'object' &&
              'code' in error &&
              error.code === 11000
            )
              throw new ApiError(409, 'Email already registered');
            throw error;
          }
        } else if (!user || !(await verify(user.passwordHash, input.password)))
          throw new ApiError(401, 'Invalid email or password');
        if (!user) throw new ApiError(401, 'Invalid email or password');
        const token = randomBytes(32).toString('hex'),
          csrf = randomBytes(24).toString('hex');
        await store.db.collection<Session>('sessions').insertOne({
          _id: digest(token),
          userId: user._id,
          csrf,
          expiresAt: new Date(Date.now() + 7 * 86400000),
        });
        reply.setCookie('cutline_session', token, {
          path: '/',
          httpOnly: true,
          sameSite: 'strict',
          secure,
          maxAge: 7 * 86400,
        });
        return { id: user._id, email: user.email, csrf };
      },
    );
  }
  app.get('/me', async (request) => {
    const session = await sessionFor(request);
    const user = await store.db
      .collection<User>('users')
      .findOne({ _id: session.userId });
    if (!user) throw new ApiError(401, 'User not found');
    return { id: user._id, email: user.email, csrf: session.csrf };
  });
  app.post('/auth/logout', async (request, reply) => {
    await owner(request);
    await store.db
      .collection<Session>('sessions')
      .deleteOne({ _id: digest(request.cookies.cutline_session!) });
    reply.clearCookie('cutline_session', { path: '/' });
    return reply.code(204).send();
  });
  return owner;
}
