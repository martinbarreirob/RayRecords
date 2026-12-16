import type { Routes } from '@angular/router';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';
import { unsavedChangesGuard } from './unsaved-changes.guard';

/**
 * The restaurant area (part of the management service): the reservation book, the service on the
 * floor plan, the plan editor and the settings, each loaded on first visit. The planner's pure
 * logic (`@rayrecords/shared` restaurant) only reaches these lazy chunks.
 */
export const RESTAURANT_ROUTES: Routes = [
  { path: '', pathMatch: 'full', redirectTo: 'reservas' },
  {
    path: 'reservas',
    title: 'Reservas · Restauración · RayRecords',
    loadComponent: () => import('./reservations-page').then((m) => m.ReservationsPage),
    providers: [providePrimeNgTheme()],
  },
  {
    path: 'servicio',
    title: 'Servicio · Restauración · RayRecords',
    loadComponent: () => import('./service-page').then((m) => m.ServicePage),
    providers: [providePrimeNgTheme()],
  },
  {
    path: 'plano',
    title: 'Plano · Restauración · RayRecords',
    loadComponent: () => import('./plan-page').then((m) => m.PlanPage),
    canDeactivate: [unsavedChangesGuard],
    providers: [providePrimeNgTheme()],
  },
  {
    path: 'ajustes',
    title: 'Ajustes · Restauración · RayRecords',
    loadComponent: () => import('./settings-page').then((m) => m.SettingsPage),
    providers: [providePrimeNgTheme()],
  },
];
