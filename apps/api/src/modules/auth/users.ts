import {
  PASSWORD_RULE_LABELS,
  SERVICE_IDS,
  effectiveServices,
  normalizeServices,
  passwordProblems,
  servicesProblem,
  type PasswordContext,
  type ServiceId,
  type User,
  type UserRole,
} from '@rayrecords/shared';
import { ObjectId, type Filter } from 'mongodb';
import { DATA_PREFIX, type Collections } from '../../db/client';
import type { SessionDoc, UserDoc } from '../../db/documents';
import { USERNAME_COLLATION } from '../../db/indexes';
import { ApiError } from '../../http/errors';
import { hashPassword } from './password';

export type UpsertUserResult = 'created' | 'password-updated';

/** The services an account really has (an admin, or an account without a list, has them all). */
export const servicesOf = (doc: Pick<UserDoc, 'role' | 'services'>): ServiceId[] =>
  effectiveServices(doc.role, doc.services);

const sameServices = (a: readonly ServiceId[], b: readonly ServiceId[]) =>
  a.length === b.length && a.every((id, index) => id === b[index]);

/** The 400 for a `user` left without any service (see `servicesProblem` in shared). */
export function servicesRequired(): ApiError {
  return new ApiError(400, 'services_required', 'Un usuario necesita al menos un servicio');
}

export interface AccessChange {
  /** The role and the stored list after the change (`undefined`: no list, every service). */
  next: { role: UserRole; services: ServiceId[] | undefined };
  changed: { role: boolean; services: boolean };
}

/**
 * The role and services `doc` ends up with after `input` (a field left out keeps its value; a list
 * is normalized, see `normalizeServices`), and which of them really change. Throws the 400
 * `services_required` when a `user` would be left without any service.
 */
export function accessChange(
  doc: Pick<UserDoc, 'role' | 'services'>,
  input: { role?: UserRole; services?: readonly ServiceId[] },
): AccessChange {
  const role = input.role ?? doc.role ?? 'user';
  const before = doc.services === undefined ? undefined : normalizeServices(doc.services);
  const services = input.services === undefined ? before : normalizeServices(input.services);
  if (servicesProblem(role, services)) throw servicesRequired();
  return {
    next: { role, services },
    changed: {
      role: role !== (doc.role ?? 'user'),
      services: services !== undefined && (before === undefined || !sameServices(before, services)),
    },
  };
}

/** The user as the API returns it, with the defaults of the fields an old account does not have. */
export function toUser(doc: Omit<UserDoc, 'passwordHash'>): User {
  return {
    id: doc._id.toHexString(),
    username: doc.username,
    theme: doc.theme ?? 'light',
    contrast: doc.contrast ?? false,
    role: doc.role ?? 'user',
    services: servicesOf(doc),
    mustChangePassword: doc.mustChangePassword ?? false,
    ...(doc.displayName !== undefined && { displayName: doc.displayName }),
    ...(doc.email !== undefined && { email: doc.email }),
  };
}

/** `user` with only what the API shows of it: a session user carries more (its session, its data). */
export function publicUser(user: User): User {
  const { id, username, theme, contrast, role, services, mustChangePassword } = user;
  return {
    id,
    username,
    theme,
    contrast,
    role,
    services,
    mustChangePassword,
    ...(user.displayName !== undefined && { displayName: user.displayName }),
    ...(user.email !== undefined && { email: user.email }),
    ...(user.impersonation && { impersonation: user.impersonation }),
  };
}

/** Whether too many failed logins keep the account locked at `now`. */
export function isLocked(doc: Pick<UserDoc, 'lockedUntil'>, now = new Date()): boolean {
  return doc.lockedUntil !== undefined && doc.lockedUntil > now;
}

/** Throws a 400 listing the rules `password` breaks, if any (see `password-rules.ts` in shared). */
export function assertPasswordAcceptable(
  password: string,
  context: PasswordContext,
  path = 'password',
): void {
  const problems = passwordProblems(password, context);
  if (problems.length === 0) return;
  throw new ApiError(
    400,
    'weak_password',
    'La contraseña no cumple las reglas',
    problems.map((id) => ({ path, message: PASSWORD_RULE_LABELS[id] })),
  );
}

/**
 * Creates a user (there is no web sign-up) or, if the username exists, changes its password and
 * closes all its sessions. `dataPrefix` is the prefix of the collections that will hold the data of
 * a new user (like `demo_`); without it the user works on the unprefixed ones, like the first did.
 */
export async function upsertUser(
  c: Collections,
  username: string,
  password: string,
  options: { dataPrefix?: string; allowWeakPassword?: boolean; services?: ServiceId[] } = {},
): Promise<UpsertUserResult> {
  if (!username.trim()) throw new Error('Username must not be empty');
  // Only the public demo account opts out of the rules (its password is shown on the login).
  if (!options.allowWeakPassword) assertPasswordAcceptable(password, { username });
  if (options.dataPrefix !== undefined && !DATA_PREFIX.test(options.dataPrefix)) {
    throw new Error('The data prefix is lowercase letters and numbers and ends with an underscore');
  }
  const services = options.services && normalizeServices(options.services);

  const existing = await c.users.findOne({ username }, { collation: USERNAME_COLLATION });
  if (existing) {
    await storePassword(c, existing._id, password, {
      mustChangePassword: false,
      closeSessions: 'all',
    });
    if (services !== undefined) {
      await c.users.updateOne({ _id: existing._id }, { $set: { services } });
    }
    return 'password-updated';
  }

  await c.users.insertOne({
    _id: new ObjectId(),
    username,
    passwordHash: await hashPassword(password),
    ...(options.dataPrefix !== undefined && { dataPrefix: options.dataPrefix }),
    ...(services !== undefined && { services }),
    createdAt: new Date(),
  });
  return 'created';
}

/**
 * Saves a new password: the only place that does. It also lifts a lockout (whoever sets it proved
 * who they are, or is an admin), resolves a pending reset request, and either asks for a change at
 * the next request (a temporary password from an admin) or clears that request. `closeSessions`
 * closes every session of the user, or every one but the session making the request.
 */
export async function storePassword(
  c: Collections,
  userId: ObjectId,
  password: string,
  options: { mustChangePassword: boolean; closeSessions?: 'all' | { except: string } },
  now = new Date(),
): Promise<void> {
  const passwordHash = await hashPassword(password);
  await c.users.updateOne(
    { _id: userId },
    {
      $set: {
        passwordHash,
        passwordChangedAt: now,
        updatedAt: now,
        ...(options.mustChangePassword && { mustChangePassword: true }),
      },
      $unset: {
        ...(!options.mustChangePassword && { mustChangePassword: '' }),
        lockedUntil: '',
        failedLogins: '',
        passwordResetRequestedAt: '',
      },
    },
  );
  const { closeSessions } = options;
  if (closeSessions !== undefined) {
    const filter: Filter<SessionDoc> =
      closeSessions === 'all' ? { userId } : { userId, _id: { $ne: closeSessions.except } };
    await c.sessions.deleteMany(filter);
  }
}

/**
 * Changes the role of an existing user (the `set-role` CLI), without touching its password or its
 * sessions. `services`, when given, replaces the stored list in the same step. Like the API, a
 * `user` must end up with at least one service: a stored list that grants none is refused unless
 * `services` replaces it. Returns the effective services of the account afterwards.
 */
export async function setUserRole(
  c: Collections,
  username: string,
  role: UserRole,
  options: { services?: readonly ServiceId[] } = {},
): Promise<ServiceId[]> {
  const existing = await c.users.findOne({ username }, { collation: USERNAME_COLLATION });
  if (!existing) throw new Error(`There is no user "${username}".`);

  let change: AccessChange;
  try {
    change = accessChange(existing, { role, ...options });
  } catch (error) {
    if (!(error instanceof ApiError)) throw error;
    throw new Error(
      `A user needs at least one service: add --services personal,... ` +
        `(one or more of ${SERVICE_IDS.join(', ')})`,
    );
  }
  const { next, changed } = change;
  await c.users.updateOne(
    { _id: existing._id },
    {
      $set: {
        role,
        updatedAt: new Date(),
        ...(changed.services && { services: next.services }),
      },
    },
  );
  return servicesOf(next);
}
