import { TestBed } from '@angular/core/testing';
import { SERVICE_IDS, type User } from '@rayrecords/shared';
import { AuthStore } from './auth.store';

/** For specs only: signs a user in with every service (or the overrides) in the AuthStore. */
export function signIn(overrides: Partial<User> = {}): User {
  const user: User = {
    id: 'a'.repeat(24),
    username: 'martin',
    theme: 'system',
    contrast: false,
    role: 'user',
    services: [...SERVICE_IDS],
    mustChangePassword: false,
    ...overrides,
  };
  TestBed.inject(AuthStore).user.set(user);
  return user;
}
