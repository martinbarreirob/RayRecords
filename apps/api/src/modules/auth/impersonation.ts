import {
  IMPERSONATION_MINUTES,
  impersonationProblem,
  type Impersonation,
  type User,
} from '@rayrecords/shared';
import type { ObjectId } from 'mongodb';
import type { Collections } from '../../db/client';
import type { SessionDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { accountState } from '../admin/mapper';
import { READ_METHODS, routeSegment } from './access';
import type { SessionUserDoc } from './guard';
import { toUser } from './users';

/**
 * An admin viewing the app as another user, as the guard resolved it for this request. The request
 * runs as `target` (its data, its services); `admin` is who is really there, and the audit log names
 * them as the actor.
 */
export interface ActiveImpersonation {
  admin: SessionUserDoc;
  target: SessionUserDoc;
  allowWrites: boolean;
  startedAt: Date;
  expiresAt: Date;
}

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the guard while the session's admin views the app as another user. */
    impersonation: ActiveImpersonation | null;
  }
  interface FastifyContextConfig {
    /**
     * Answers during an impersonation whatever its mode (`/auth/me`, logout and ending it), and
     * still answers, as the admin, once it has ended on its own.
     */
    allowedWhileImpersonating?: boolean;
  }
}

export const IMPERSONATION_MS = IMPERSONATION_MINUTES * 60 * 1000;

export type ImpersonationOutcome =
  | { state: 'active'; target: SessionUserDoc }
  | {
      state: 'ended';
      /** `expired`: its time ran out; `invalid`: the admin or the target changed since it began. */
      reason: 'expired' | 'invalid';
      target: SessionUserDoc | null;
    };

/**
 * Whether the impersonation stored in a session still holds at `now`: it has not expired, the
 * session's user is still an admin, and `target` (read by the guard with the admin) still exists and
 * may be viewed (`impersonationProblem`, the same rule as starting one, checked on every request).
 */
export function resolveImpersonation(
  stored: NonNullable<SessionDoc['impersonation']>,
  admin: SessionUserDoc,
  target: SessionUserDoc | null,
  now = new Date(),
): ImpersonationOutcome {
  if (stored.expiresAt <= now) return { state: 'ended', reason: 'expired', target };
  const valid =
    admin.role === 'admin' &&
    target !== null &&
    impersonationProblem({ self: target._id.equals(admin._id), target: accountState(target) }) ===
      null;
  return valid ? { state: 'active', target } : { state: 'ended', reason: 'invalid', target };
}

export async function startImpersonation(
  c: Collections,
  sessionId: string,
  targetId: ObjectId,
  allowWrites: boolean,
  now = new Date(),
): Promise<NonNullable<SessionDoc['impersonation']>> {
  const impersonation = {
    userId: targetId,
    allowWrites,
    startedAt: now,
    expiresAt: new Date(now.getTime() + IMPERSONATION_MS),
  };
  await c.sessions.updateOne({ _id: sessionId }, { $set: { impersonation } });
  return impersonation;
}

/**
 * Removes the impersonation from the session. Answers whether this call removed it: of several
 * requests that find it ended at once, only one logs the end.
 */
export async function endImpersonation(c: Collections, sessionId: string): Promise<boolean> {
  const result = await c.sessions.updateOne(
    { _id: sessionId, impersonation: { $exists: true } },
    { $unset: { impersonation: '' } },
  );
  return result.modifiedCount === 1;
}

/** What `/auth/me` says about an impersonation, so the app can show who is really there. */
export function toImpersonation(active: Omit<ActiveImpersonation, 'target'>): Impersonation {
  const { admin } = active;
  return {
    by: {
      id: admin._id.toHexString(),
      username: admin.username,
      ...(admin.displayName !== undefined && { displayName: admin.displayName }),
    },
    allowWrites: active.allowWrites,
    startedAt: active.startedAt.toISOString(),
    expiresAt: active.expiresAt.toISOString(),
  };
}

/** The user as the app sees them while the admin views it: their own pending password change aside. */
export function viewedUser(active: ActiveImpersonation): User {
  return {
    ...toUser(active.target),
    mustChangePassword: false,
    impersonation: toImpersonation(active),
  };
}

/**
 * What an admin may do while viewing the app as another user. Never the administration (they act
 * as a plain user) nor changes to the user's own account (password, sessions, preferences); writes
 * to the user's data only when the impersonation allows them.
 */
export function assertImpersonationAllows(
  method: string,
  routeUrl: string,
  active: Pick<ActiveImpersonation, 'allowWrites'>,
): void {
  const segment = routeSegment(routeUrl);
  if (segment === 'admin') {
    throw new ApiError(
      403,
      'impersonation_forbidden',
      'La administración no está disponible mientras ves la app como otro usuario',
    );
  }
  if (READ_METHODS.has(method.toUpperCase())) return;
  if (segment === 'account' || segment === 'auth') {
    throw new ApiError(
      403,
      'impersonation_forbidden',
      'La cuenta del usuario no se puede cambiar mientras ves la app como otro usuario',
    );
  }
  if (!active.allowWrites) {
    throw new ApiError(
      403,
      'impersonation_read_only',
      'Estás viendo la app como otro usuario en modo solo lectura',
    );
  }
}

export const impersonationEnded = () =>
  new ApiError(409, 'impersonation_ended', 'La vista como otro usuario ha terminado');
