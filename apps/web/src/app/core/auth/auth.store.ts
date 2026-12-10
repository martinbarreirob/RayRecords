import { Injectable, inject, signal } from '@angular/core';
import type { LoginInput, User } from '@rayrecords/shared';
import { catchError, map, of, tap, type Observable } from 'rxjs';
import { ApiClient } from '../api/api-client';
import { hasAccess, type SectionAccess } from '../nav/areas';

/** Session state. The cookie is `httpOnly`, so the UI only learns who the user is by asking. */
@Injectable({ providedIn: 'root' })
export class AuthStore {
  private readonly api = inject(ApiClient);

  readonly user = signal<User | null>(null);

  /** Whether the signed-in user may use `access` (a service, or the administration). */
  can(access: SectionAccess): boolean {
    const user = this.user();
    return !!user && hasAccess(user, access);
  }

  /** Is there a session? Once the user is known it does not ask the server again. */
  check(): Observable<boolean> {
    if (this.user()) return of(true);
    return this.api.me().pipe(
      tap((user) => this.user.set(user)),
      map(() => true),
      catchError(() => of(false)),
    );
  }

  /**
   * Asks the server again who the user is: an admin may have changed their role, services or status
   * meanwhile. Answers the fresh user, or `null` when the session is gone (then it is forgotten).
   * Any other failure (no network) keeps what is known.
   */
  refresh(): Observable<User | null> {
    return this.api.me().pipe(
      tap((user) => this.user.set(user)),
      catchError((error: { status?: number }) => {
        if (error.status === 401) {
          this.clear();
          return of(null);
        }
        return of(this.user());
      }),
    );
  }

  login(input: LoginInput): Observable<User> {
    return this.api.login(input).pipe(tap((user) => this.user.set(user)));
  }

  logout(): Observable<void> {
    return this.api.logout().pipe(tap({ finalize: () => this.clear() }));
  }

  /** The API refused something until the password is changed: the screens follow that. */
  requirePasswordChange(): void {
    this.user.update((user) => user && { ...user, mustChangePassword: true });
  }

  /** Forgets the user without telling the server (session expired or closed). */
  clear(): void {
    this.user.set(null);
  }
}
