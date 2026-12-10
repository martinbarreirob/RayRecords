import type { Routes } from '@angular/router';
import { forcedPasswordGuard } from '../../core/auth/auth.guard';

/** The own account, open to every user, and the forced password change. */
export const ACCOUNT_ROUTES: Routes = [
  {
    path: '',
    title: 'Mi cuenta · RayRecords',
    loadComponent: () => import('./account-page').then((m) => m.AccountPage),
  },
  {
    path: 'contrasena',
    title: 'Cambia tu contraseña · RayRecords',
    canActivate: [forcedPasswordGuard],
    loadComponent: () => import('./forced-password-page').then((m) => m.ForcedPasswordPage),
  },
];
