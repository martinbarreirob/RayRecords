import type { FastifyRequest } from 'fastify';
import type { Collections } from '../../db/client';
import type { UserDoc } from '../../db/documents';
import { auditParty, recordAudits, type AuditEntry } from '../audit/audit';

/** Consecutive wrong passwords that lock an account, and for how long. */
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

/**
 * Counts a wrong password typed for an existing account (at the login, or as the current password
 * when changing it) and locks the account on the fifth in a row. The counter starts again after a
 * lock, so once it ends the account has five more tries. Returns whether this attempt locked it.
 */
export async function registerFailedPassword(
  c: Collections,
  user: Pick<UserDoc, '_id' | 'username'>,
  request: FastifyRequest,
  source: 'login' | 'password_change',
  now = new Date(),
): Promise<boolean> {
  const target = auditParty(user);
  const failed: AuditEntry = {
    action: 'login.failed',
    target,
    details: { reason: source === 'login' ? 'bad_password' : 'bad_current_password' },
  };
  const updated = await c.users.findOneAndUpdate(
    { _id: user._id },
    { $inc: { failedLogins: 1 } },
    { returnDocument: 'after' },
  );
  if ((updated?.failedLogins ?? 0) < MAX_FAILED_LOGINS) {
    await recordAudits(c, [failed], request);
    return false;
  }
  const lockedUntil = new Date(now.getTime() + LOCKOUT_MS);
  await c.users.updateOne(
    { _id: user._id },
    { $set: { lockedUntil }, $unset: { failedLogins: '' } },
  );
  await recordAudits(
    c,
    [
      failed,
      { action: 'login.locked', target, details: { until: lockedUntil.toISOString(), source } },
    ],
    request,
  );
  return true;
}
