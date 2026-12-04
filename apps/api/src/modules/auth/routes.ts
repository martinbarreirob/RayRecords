import { LoginInputSchema, UpdateUserSchema, UserSchema } from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import { ApiError } from '../../http/errors';
import { setSessionCookie } from './guard';
import { DUMMY_HASH, verifyPassword } from './password';
import { SESSION_COOKIE, createSession, deleteSession } from './sessions';
import { publicUser, toUser } from './users';

/** 10 attempts per IP every 15 minutes: enough for real use, useless for brute force. */
const LOGIN_RATE_LIMIT = { max: 10, timeWindow: '15 minutes' };

export const authRoutes: FastifyPluginAsyncZod = async (app) => {
  app.post(
    '/auth/login',
    {
      config: { public: true, rateLimit: LOGIN_RATE_LIMIT },
      schema: { body: LoginInputSchema, response: { 200: UserSchema } },
    },
    async (request, reply) => {
      const { username, password } = request.body;
      const user = await app.db.collections.users.findOne({ username });

      // Always verify (against a filler hash if the user does not exist) and answer the same way,
      // so neither the message nor the timing reveals whether the user exists.
      const valid = await verifyPassword(password, user?.passwordHash ?? DUMMY_HASH);
      if (!user || !valid) {
        throw new ApiError(401, 'invalid_credentials', 'Usuario o contraseña incorrectos');
      }

      const { token, expiresAt } = await createSession(
        app.db.collections,
        user._id,
        request.headers['user-agent'],
      );
      setSessionCookie(reply, token, expiresAt, request.protocol === 'https');
      return toUser(user);
    },
  );

  app.post('/auth/logout', { schema: { response: { 204: z.null() } } }, async (request, reply) => {
    const token = request.cookies[SESSION_COOKIE];
    if (token) await deleteSession(app.db.collections, token);
    reply.clearCookie(SESSION_COOKIE, { path: '/' });
    return reply.status(204).send(null);
  });

  app.get('/auth/me', { schema: { response: { 200: UserSchema } } }, async (request) => {
    return publicUser(request.user!);
  });

  /**
   * The user's own preferences: the theme and high contrast. Only the fields sent change, and the
   * answer is the user as stored after the change, so a quick second change sent before the first
   * one answered is not undone by it.
   */
  app.patch(
    '/auth/me',
    { schema: { body: UpdateUserSchema, response: { 200: UserSchema } } },
    async (request) => {
      const user = request.user!;
      const { theme, contrast } = request.body;
      const changes = {
        ...(theme !== undefined && { theme }),
        ...(contrast !== undefined && { contrast }),
      };
      const doc = await app.db.collections.users.findOneAndUpdate(
        { _id: new ObjectId(user.id) },
        { $set: changes },
        { returnDocument: 'after' },
      );
      if (!doc) throw new ApiError(401, 'unauthorized', 'Sesión no válida o caducada');
      return toUser(doc);
    },
  );
};
