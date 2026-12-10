import { TestBed } from '@angular/core/testing';
import { Router, provideRouter, withComponentInputBinding } from '@angular/router';
import type { ServiceId, User } from '@rayrecords/shared';
import { of } from 'rxjs';
import { routes } from '../../app.routes';
import { ApiClient } from '../api/api-client';
import { goShortcutTarget, adjacentSection } from '../palette/go-shortcuts';
import { NoticeService } from '../ui/notice.service';
import { AuthStore } from './auth.store';

/*
 * The two services against the real route table: deep links of the other services, the landing
 * page of each single-service user and a user with no service at all (no loop, no crash).
 */
describe('services and routes (tester)', () => {
  function user(services: ServiceId[]): User {
    return {
      id: 'a'.repeat(24),
      username: 'ana',
      theme: 'light',
      contrast: false,
      role: 'user',
      services,
      mustChangePassword: false,
    };
  }

  function setup(signedIn: User) {
    const api = new Proxy(
      {},
      {
        get: (_target, name) =>
          name === 'me'
            ? () => of(signedIn)
            : () => of(name === 'noteBoard' ? { cards: [], groups: [] } : []),
      },
    );
    TestBed.configureTestingModule({
      providers: [
        provideRouter(routes, withComponentInputBinding()),
        { provide: ApiClient, useValue: api },
      ],
    });
    TestBed.inject(AuthStore).user.set(signedIn);
    return TestBed.inject(Router);
  }

  async function land(router: Router, url: string): Promise<string> {
    await router.navigateByUrl(url);
    return router.url.split('?')[0]!;
  }

  it('a personal-only user typing management or admin addresses stays in personal', async () => {
    const router = setup(user(['personal']));
    for (const url of ['/gestion', '/gestion/stock?nuevo=1', '/gestion/caja', '/admin/usuarios']) {
      expect(await land(router, url), url).toBe('/notas');
    }
    expect(TestBed.inject(NoticeService).current()?.text).toBeTruthy();
  });

  it('a management-only user lands on the dashboard, also from personal or admin links', async () => {
    const router = setup(user(['management']));
    expect(await land(router, '/')).toBe('/gestion/dashboard');
    expect(await land(router, '/notas')).toBe('/gestion/dashboard');
    expect(await land(router, '/admin/usuarios')).toBe('/gestion/dashboard');
    expect(await land(router, '/calendario')).toBe('/gestion/dashboard');
    expect(await land(router, '/gestion/stock')).toBe('/gestion/stock');
  });

  it('a user with no service ends on the account from any address, without looping', async () => {
    const router = setup(user([]));
    for (const url of ['/', '/notas', '/gestion/caja', '/admin/actividad', '/no-existe']) {
      expect(await land(router, url), url).toBe('/cuenta');
    }
  });

  it('the "go" shortcuts and the section walk follow the services', () => {
    const shift = (key: string) => ({
      key,
      shiftKey: true,
      ctrlKey: false,
      altKey: false,
      metaKey: false,
    });
    const management = user(['management']);
    for (const key of ['N', 'L', 'C', 'G']) {
      expect(goShortcutTarget(shift(key), management), key).toBeNull();
      expect(goShortcutTarget(shift(key), user(['personal'])), key).not.toBeNull();
    }
    expect(goShortcutTarget(shift('N'), user([]))).toBeNull();
    expect(adjacentSection('/gestion/dashboard', 1, management)).toBe('/gestion/stock');
    expect(adjacentSection('/gestion/proveedores', 1, management)).toBeNull();
    // The walk never leaves the area, even for a user with every service.
    expect(adjacentSection('/gestion/proveedores', 1, user(['personal', 'management']))).toBeNull();
  });
});
