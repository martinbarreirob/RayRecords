import type { AuditAction, AuditDetails } from '@rayrecords/shared';
import type { ObjectId } from 'mongodb';
import type { AuditEventDoc } from '../db/documents';
import { auditEvent } from '../modules/audit/audit';

export interface ActivityUser {
  id: ObjectId;
  username: string;
}

interface SampleEvent {
  /** Hours before the seed ran. */
  hoursAgo: number;
  action: AuditAction;
  /** Username of whom it was done by; missing for a failed login of an unknown name. */
  actor?: string;
  /** Username of whom it was done to. */
  target?: string;
  details?: AuditDetails;
}

const ADMIN = 'admin';

/**
 * Two weeks of account history, oldest first: the accounts being created, their sign-ins, a lockout
 * after failed logins, a role and services change, a disabled account, a temporary password and a
 * pending password reset request.
 * `ADMIN` stands for the development user, who did the admin work.
 */
const SAMPLE_EVENTS: SampleEvent[] = [
  {
    hoursAgo: 14 * 24,
    action: 'user.create',
    actor: ADMIN,
    target: 'carmen',
    details: { role: 'user', services: ['personal'], access: 'invite' },
  },
  {
    hoursAgo: 14 * 24 - 1,
    action: 'password.link_created',
    actor: ADMIN,
    target: 'carmen',
    details: { purpose: 'invite' },
  },
  { hoursAgo: 13 * 24, action: 'password.link_used', actor: 'carmen', target: 'carmen' },
  { hoursAgo: 13 * 24 - 0.1, action: 'login.success', actor: 'carmen', target: 'carmen' },
  { hoursAgo: 12 * 24, action: 'login.success', actor: 'luis', target: 'luis' },
  {
    hoursAgo: 11 * 24,
    action: 'user.services',
    actor: ADMIN,
    target: 'carmen',
    details: { services: ['personal', 'management'] },
  },
  { hoursAgo: 10 * 24, action: 'login.failed', target: 'ana', details: { reason: 'bad_password' } },
  { hoursAgo: 10 * 24 - 0.05, action: 'login.success', actor: 'ana', target: 'ana' },
  {
    hoursAgo: 9 * 24,
    action: 'user.update',
    actor: ADMIN,
    target: 'luis',
    details: { fields: ['phone', 'address'] },
  },
  { hoursAgo: 8 * 24, action: 'login.failed', details: { reason: 'unknown_user' } },
  {
    hoursAgo: 7 * 24,
    action: 'user.role',
    actor: ADMIN,
    target: 'marta',
    details: { from: 'admin', to: 'user' },
  },
  { hoursAgo: 7 * 24 - 0.2, action: 'user.disable', actor: ADMIN, target: 'marta' },
  { hoursAgo: 6 * 24, action: 'login.failed', target: 'luis', details: { reason: 'bad_password' } },
  {
    hoursAgo: 6 * 24 - 0.01,
    action: 'login.failed',
    target: 'luis',
    details: { reason: 'bad_password' },
  },
  {
    hoursAgo: 6 * 24 - 0.02,
    action: 'login.failed',
    target: 'luis',
    details: { reason: 'bad_password' },
  },
  {
    hoursAgo: 6 * 24 - 0.03,
    action: 'login.failed',
    target: 'luis',
    details: { reason: 'bad_password' },
  },
  {
    hoursAgo: 6 * 24 - 0.04,
    action: 'login.failed',
    target: 'luis',
    details: { reason: 'bad_password' },
  },
  { hoursAgo: 6 * 24 - 0.05, action: 'login.locked', target: 'luis', details: { source: 'login' } },
  { hoursAgo: 6 * 24 - 2, action: 'user.unlock', actor: ADMIN, target: 'luis' },
  { hoursAgo: 6 * 24 - 2.1, action: 'login.success', actor: 'luis', target: 'luis' },
  { hoursAgo: 5 * 24, action: 'password.change', actor: 'luis', target: 'luis' },
  {
    hoursAgo: 4 * 24,
    action: 'session.revoke',
    actor: ADMIN,
    target: 'ana',
    details: { sessions: 2 },
  },
  {
    hoursAgo: 3 * 24,
    action: 'user.create',
    actor: ADMIN,
    target: 'jorge',
    details: { role: 'user', services: ['management'], access: 'password' },
  },
  { hoursAgo: 3 * 24 - 0.1, action: 'password.set_by_admin', actor: ADMIN, target: 'jorge' },
  { hoursAgo: 2 * 24, action: 'login.success', actor: 'carmen', target: 'carmen' },
  { hoursAgo: 2 * 24 - 3, action: 'logout', actor: 'carmen', target: 'carmen' },
  { hoursAgo: 26, action: 'login.success', actor: 'ana', target: 'ana' },
  { hoursAgo: 5, action: 'login.success', actor: 'luis', target: 'luis' },
  // Matches `resetRequestedHoursAgo` of ana in user.ts: the request is still pending.
  { hoursAgo: 3, action: 'password.reset_requested', target: 'ana' },
  { hoursAgo: 1, action: 'login.success', actor: ADMIN, target: ADMIN },
];

const SAMPLE_IP = '100.64.0.12';
const SAMPLE_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

/**
 * The sample audit log for `users` (the development user as `admin`, plus the sample users by
 * username). Events about a user the seeder did not create are left out.
 */
export function buildActivity(
  admin: ActivityUser,
  users: ActivityUser[],
  now: Date,
): AuditEventDoc[] {
  const byName = new Map(users.map((user) => [user.username, user]));
  byName.set(ADMIN, admin);
  const known = (name: string | undefined) => name === undefined || byName.has(name);
  return SAMPLE_EVENTS.filter((event) => known(event.actor) && known(event.target)).map(
    (event): AuditEventDoc => ({
      ...auditEvent(
        {
          action: event.action,
          ...(event.actor !== undefined && { actor: byName.get(event.actor)! }),
          ...(event.target !== undefined && { target: byName.get(event.target)! }),
          ...(event.details && { details: event.details }),
        },
        undefined,
        new Date(now.getTime() - event.hoursAgo * 3_600_000),
      ),
      ip: SAMPLE_IP,
      userAgent: SAMPLE_AGENT,
    }),
  );
}
