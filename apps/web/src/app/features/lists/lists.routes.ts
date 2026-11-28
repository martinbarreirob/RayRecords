import type { Routes } from '@angular/router';
import { EVENTS_LIST_SLUG } from '@rayrecords/shared';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';

/**
 * Each page is loaded on its own: the mosaic of lists does not download the table, the board or
 * the pickers of a list until one is opened.
 */
export const LISTS_ROUTES: Routes = [
  {
    path: '',
    providers: [providePrimeNgTheme()],
    children: [
      { path: '', loadComponent: () => import('./lists-page').then((m) => m.ListsPage) },
      // The locked list of the calendar's events; its slug is reserved, no real list takes it.
      {
        path: EVENTS_LIST_SLUG,
        loadComponent: () => import('./events-page').then((m) => m.EventsPage),
      },
      {
        path: ':slug',
        loadComponent: () => import('./list-detail-page').then((m) => m.ListDetailPage),
      },
    ],
  },
];
