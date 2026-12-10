import {
  AccountProfileSchema,
  ChangePasswordInputSchema,
  SessionInfoSchema,
  SessionsClosedSchema,
  UpdateProfileSchema,
} from '@rayrecords/shared';
import type { FastifyRequest } from 'fastify';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId } from 'mongodb';
import { z } from 'zod';
import type { UserDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { recordAudit } from '../audit/audit';
import { registerFailedPassword } from '../auth/lockout';
import { LOGIN_RATE_LIMIT } from '../auth/routes';
import { verifyPassword } from '../auth/password';
import { sessionPublicId } from '../auth/sessions';
import { assertPasswordAcceptable, storePassword } from '../auth/users';
import { fieldChanges, rethrowEmailTaken, toAccountProfile } from './profile';

/**
 * The signed-in user's own account: contact data, password and sessions. Any user may use it,
 * whatever their services; the theme and contrast stay on `PATCH /auth/me`.
 */
export const accountRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.db.collections;

  /** Read again, password hash included: only for checking the current password. */
  async function loadSelf(request: FastifyRequest): Promise<UserDoc> {
    const doc = await c.users.findOne({ _id: new ObjectId(request.user!.id) });
    if (!doc) throw new ApiError(401, 'unauthorized', 'Sesión no válida o caducada');
    return doc;
  }

  // The profile reads use the document the guard loaded at the start of this same request.
  app.get('/account', { schema: { response: { 200: AccountProfileSchema } } }, async (request) =>
    toAccountProfile(request.userDoc!),
  );

  app.patch(
    '/account',
    { schema: { body: UpdateProfileSchema, response: { 200: AccountProfileSchema } } },
    async (request) => {
      const current = request.userDoc!;
      const { update, changed } = fieldChanges(current, request.body);
      if (changed.length === 0) return toAccountProfile(current);
      const doc = await c.users
        .findOneAndUpdate({ _id: current._id }, update, { returnDocument: 'after' })
        .catch(rethrowEmailTaken);
      if (!doc) throw new ApiError(401, 'unauthorized', 'Sesión no válida o caducada');
      await recordAudit(
        c,
        { action: 'user.update', target: request.user!, details: { fields: changed } },
        request,
      );
      return toAccountProfile(doc);
    },
  );

  /**
   * Changes the user's own password. The other sessions are closed (someone else may be using one
   * of them); the current one stays, so the user is not thrown out right after changing it.
   */
  app.post(
    '/account/password',
    {
      // Guessing the current password through this form is as slow as through the login.
      config: { allowedWhilePasswordChangeRequired: true, rateLimit: LOGIN_RATE_LIMIT },
      schema: { body: ChangePasswordInputSchema, response: { 204: z.null() } },
    },
    async (request, reply) => {
      const { currentPassword, newPassword } = request.body;
      const user = await loadSelf(request);
      if (!(await verifyPassword(currentPassword, user.passwordHash))) {
        // A stolen session must not become a way around the login lockout: wrong current
        // passwords count too, and locking the account closes every session, this one included.
        if (await registerFailedPassword(c, user, request, 'password_change')) {
          await c.sessions.deleteMany({ userId: user._id });
          throw new ApiError(
            401,
            'account_locked',
            'Demasiados intentos fallidos: la cuenta se ha bloqueado y la sesión se ha cerrado',
          );
        }
        throw new ApiError(400, 'invalid_password', 'La contraseña actual no es correcta');
      }
      assertPasswordAcceptable(
        newPassword,
        { username: user.username, currentPassword },
        'newPassword',
      );
      await storePassword(c, user._id, newPassword, {
        mustChangePassword: false,
        closeSessions: { except: request.user!.sessionId },
      });
      await recordAudit(c, { action: 'password.change', target: request.user! }, request);
      return reply.status(204).send(null);
    },
  );

  app.get(
    '/account/sessions',
    { schema: { response: { 200: z.array(SessionInfoSchema) } } },
    async (request) => {
      const sessions = await c.sessions
        .find({ userId: new ObjectId(request.user!.id), expiresAt: { $gt: new Date() } })
        .sort({ lastSeenAt: -1 })
        .toArray();
      return sessions.map((session) => ({
        id: sessionPublicId(session._id),
        createdAt: session.createdAt.toISOString(),
        lastSeenAt: session.lastSeenAt.toISOString(),
        ...(session.userAgent && { userAgent: session.userAgent }),
        current: session._id === request.user!.sessionId,
      }));
    },
  );

  /** Closes one of the user's other sessions; the current one is closed with logout. */
  app.delete(
    '/account/sessions/:id',
    {
      schema: { params: z.object({ id: z.string().min(1).max(64) }), response: { 204: z.null() } },
    },
    async (request, reply) => {
      const user = request.user!;
      const sessions = await c.sessions
        .find({ userId: new ObjectId(user.id) }, { projection: { _id: 1 } })
        .toArray();
      const session = sessions.find((s) => sessionPublicId(s._id) === request.params.id);
      if (!session) throw new ApiError(404, 'not_found', 'Esa sesión no existe');
      if (session._id === user.sessionId) {
        throw new ApiError(400, 'current_session', 'La sesión actual se cierra saliendo');
      }
      await c.sessions.deleteOne({ _id: session._id });
      await recordAudit(
        c,
        { action: 'session.revoke', target: user, details: { sessions: 1 } },
        request,
      );
      return reply.status(204).send(null);
    },
  );

  app.post(
    '/account/sessions/revoke-others',
    { schema: { response: { 200: SessionsClosedSchema } } },
    async (request) => {
      const user = request.user!;
      const { deletedCount } = await c.sessions.deleteMany({
        userId: new ObjectId(user.id),
        _id: { $ne: user.sessionId },
      });
      if (deletedCount > 0) {
        await recordAudit(
          c,
          { action: 'session.revoke', target: user, details: { sessions: deletedCount } },
          request,
        );
      }
      return { closed: deletedCount };
    },
  );
};
