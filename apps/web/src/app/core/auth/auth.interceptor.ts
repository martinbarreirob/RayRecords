import type { HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { tap } from 'rxjs';
import { apiErrorCode } from '../api/errors';
import { canVisit } from '../nav/areas';
import { NoticeService } from '../ui/notice.service';
import { AuthStore } from './auth.store';

/**
 * Reacts to the answers that change where the user may be. It only updates who the user is; the
 * shell (`App`) follows the user and moves the screen on view, with its own notice:
 * - 401 (expired or revoked session): the user is forgotten and sent to login. Calls to
 *   `/api/auth/` are excluded: a 401 there is a normal answer.
 * - 403 `password_change_required`: the user is marked; the shell opens the change screen.
 * - 403 `service_forbidden` / `admin_only`: the user is read again (an admin may have taken a
 *   service away); if the screen on view is no longer theirs, the shell goes to the first one that
 *   is and says so; if it still is, the refused action gets a notice here. A session gone meanwhile
 *   goes to login.
 */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthStore);
  const router = inject(Router);
  const notices = inject(NoticeService);

  return next(req).pipe(
    tap({
      error: (error: { status?: number }) => {
        if (error.status === 401) {
          if (req.url.startsWith('/api/auth/')) return;
          auth.clear();
          void router.navigate(['/login'], { queryParams: { volver: router.url } });
          return;
        }
        if (error.status !== 403) return;
        const code = apiErrorCode(error);
        if (code === 'password_change_required') {
          auth.requirePasswordChange();
        } else if (code === 'service_forbidden' || code === 'admin_only') {
          auth.refresh().subscribe((user) => {
            if (!user) void router.navigate(['/login']);
            // The screen is still theirs (the shell only speaks when it is not): the refused action
            // must not fail in silence.
            else if (canVisit(user, router.url)) {
              notices.show('No tienes acceso a este servicio.', 'lock');
            }
          });
        }
      },
    }),
  );
};
