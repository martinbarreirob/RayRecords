/**
 * The invariants of accounts, with no dependencies: the API enforces them and the administration
 * screens can tell beforehand why a change would be refused, so they live apart from the Zod
 * schemas (the package is `sideEffects: false`).
 */
import type { UserRole, UserStatus } from './schemas/auth';

export interface AccountState {
  role: UserRole;
  status: UserStatus;
}

/** An admin that can sign in: the kind of account there must always be one of. */
export function isActiveAdmin(state: AccountState): boolean {
  return state.role === 'admin' && state.status === 'active';
}

export type AccountChange = 'update' | 'delete';

/**
 * Why an admin may not make a change to an account, or `null` when it is allowed:
 * - `self_action`: an admin cannot disable, demote or delete themself (they would lock themself out
 *   halfway through, and another admin should be the one to decide it).
 * - `last_admin`: there must always be an active admin, or nobody could manage the accounts again
 *   without the command line.
 * `next` is the state after an update (ignored for a delete); `otherActiveAdmins` counts the active
 * admins besides the target.
 */
export function accountChangeProblem(input: {
  self: boolean;
  current: AccountState;
  next: AccountState;
  change: AccountChange;
  otherActiveAdmins: number;
}): 'self_action' | 'last_admin' | null {
  const { self, current, next, change, otherActiveAdmins } = input;
  const removesAccess =
    change === 'delete' ||
    (current.role === 'admin' && next.role !== 'admin') ||
    (current.status === 'active' && next.status === 'disabled');
  if (!removesAccess) return null;
  if (self) return 'self_action';
  const loses =
    change === 'delete' ? isActiveAdmin(current) : isActiveAdmin(current) && !isActiveAdmin(next);
  if (loses && otherActiveAdmins === 0) return 'last_admin';
  return null;
}
