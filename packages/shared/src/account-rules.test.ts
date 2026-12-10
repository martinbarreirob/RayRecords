import { describe, expect, it } from 'vitest';
import { accountChangeProblem, isActiveAdmin } from './account-rules';

const admin = { role: 'admin', status: 'active' } as const;
const user = { role: 'user', status: 'active' } as const;
const disabledAdmin = { role: 'admin', status: 'disabled' } as const;

describe('accountChangeProblem', () => {
  it('lets an admin edit anything that does not remove access, even their own account', () => {
    expect(
      accountChangeProblem({
        self: true,
        current: admin,
        next: admin,
        change: 'update',
        otherActiveAdmins: 0,
      }),
    ).toBeNull();
  });

  it('refuses demoting, disabling or deleting oneself', () => {
    for (const [next, change] of [
      [user, 'update'],
      [disabledAdmin, 'update'],
      [admin, 'delete'],
    ] as const) {
      expect(
        accountChangeProblem({ self: true, current: admin, next, change, otherActiveAdmins: 3 }),
      ).toBe('self_action');
    }
  });

  it('refuses removing the last active admin', () => {
    for (const [next, change] of [
      [user, 'update'],
      [disabledAdmin, 'update'],
      [admin, 'delete'],
    ] as const) {
      expect(
        accountChangeProblem({ self: false, current: admin, next, change, otherActiveAdmins: 0 }),
      ).toBe('last_admin');
      expect(
        accountChangeProblem({ self: false, current: admin, next, change, otherActiveAdmins: 1 }),
      ).toBeNull();
    }
  });

  it('does not count a disabled admin, nor protect plain users', () => {
    expect(
      accountChangeProblem({
        self: false,
        current: disabledAdmin,
        next: admin,
        change: 'delete',
        otherActiveAdmins: 0,
      }),
    ).toBeNull();
    expect(
      accountChangeProblem({
        self: false,
        current: user,
        next: { role: 'user', status: 'disabled' },
        change: 'update',
        otherActiveAdmins: 0,
      }),
    ).toBeNull();
    expect(isActiveAdmin(disabledAdmin)).toBe(false);
  });
});
