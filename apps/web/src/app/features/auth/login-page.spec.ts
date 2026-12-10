import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError, type Observable } from 'rxjs';
import { vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import {
  LoginPage,
  RESET_REQUESTED_MESSAGE,
  loginErrorMessage,
  resetRequestErrorMessage,
} from './login-page';

describe('loginErrorMessage', () => {
  it('tells apart wrong credentials, rate limit and no connection', () => {
    expect(loginErrorMessage(new HttpErrorResponse({ status: 401 }))).toBe(
      'Usuario o contraseña incorrectos.',
    );
    expect(loginErrorMessage(new HttpErrorResponse({ status: 429 }))).toMatch(
      /Demasiados intentos/,
    );
    expect(loginErrorMessage(new HttpErrorResponse({ status: 0 }))).toMatch(/conectar/);
  });

  it('uses a generic message for the rest', () => {
    expect(loginErrorMessage(new HttpErrorResponse({ status: 500 }))).toMatch(/Inténtalo de nuevo/);
    expect(loginErrorMessage(new Error('x'))).toMatch(/Inténtalo de nuevo/);
  });
});

describe('resetRequestErrorMessage', () => {
  it('tells apart the rate limit, no connection and the rest', () => {
    expect(resetRequestErrorMessage(new HttpErrorResponse({ status: 429 }))).toMatch(
      /Demasiadas solicitudes/,
    );
    expect(resetRequestErrorMessage(new HttpErrorResponse({ status: 0 }))).toMatch(/conectar/);
    expect(resetRequestErrorMessage(new Error('x'))).toMatch(/Inténtalo de nuevo/);
  });
});

describe('LoginPage: forgotten password', () => {
  function setup(request: () => Observable<void> = () => of(undefined)) {
    const api = { requestPasswordReset: vi.fn(request), login: vi.fn() };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ApiClient, useValue: api }],
    });
    const fixture = TestBed.createComponent(LoginPage);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const type = (selector: string, text: string) => {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    const open = () => {
      const details = el.querySelector<HTMLDetailsElement>('details.forgot')!;
      details.open = true;
      details.dispatchEvent(new Event('toggle'));
      fixture.detectChanges();
    };
    const send = () => {
      el.querySelector<HTMLButtonElement>('.forgot-body button')!.click();
      fixture.detectChanges();
    };
    return { fixture, el, api, type, open, send };
  }

  it('fills the username from the login, lets it be edited and sends it', () => {
    const { el, api, type, open, send } = setup();
    type('input[name="username"]', 'ana ');
    open();
    const field = el.querySelector<HTMLInputElement>('input[name="resetUsername"]')!;
    expect(field.value).toBe('ana');

    type('input[name="resetUsername"]', 'ana.garcia');
    send();
    expect(api.requestPasswordReset).toHaveBeenCalledWith('ana.garcia');
    expect(api.login).not.toHaveBeenCalled();
    expect(el.querySelector('.forgot [role="status"]')?.textContent?.trim()).toBe(
      RESET_REQUESTED_MESSAGE,
    );
    expect(el.querySelector('input[name="resetUsername"]')).toBeNull();
  });

  it('Enter in its field sends the request, not the login', () => {
    const { el, api, type, open, fixture } = setup();
    open();
    type('input[name="resetUsername"]', 'luis');
    const event = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true });
    el.querySelector('input[name="resetUsername"]')!.dispatchEvent(event);
    fixture.detectChanges();
    expect(event.defaultPrevented).toBe(true);
    expect(api.requestPasswordReset).toHaveBeenCalledWith('luis');
    expect(api.login).not.toHaveBeenCalled();
  });

  it('asks for a username before sending', () => {
    const { el, api, open, send } = setup();
    open();
    send();
    expect(api.requestPasswordReset).not.toHaveBeenCalled();
    expect(el.querySelector('#reset-error')?.textContent).toContain('Escribe tu usuario');
  });

  it('a refused request says why and keeps the form', () => {
    const { el, type, open, send } = setup(() =>
      throwError(() => new HttpErrorResponse({ status: 429 })),
    );
    open();
    type('input[name="resetUsername"]', 'ana');
    send();
    expect(el.querySelector('#reset-error')?.textContent).toMatch(/Demasiadas solicitudes/);
    expect(el.querySelector('input[name="resetUsername"]')).not.toBeNull();
  });
});
