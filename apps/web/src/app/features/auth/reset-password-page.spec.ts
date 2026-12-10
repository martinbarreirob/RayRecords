import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import type { PasswordTokenInfo } from '@rayrecords/shared';
import { of, throwError, type Observable } from 'rxjs';
import { vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { ResetPasswordPage, linkState } from './reset-password-page';

const INFO: PasswordTokenInfo = {
  purpose: 'invite',
  username: 'ana',
  displayName: 'Ana García',
  expiresAt: '2026-12-16T10:00:00.000Z',
};

const refused = (status: number, code: string) =>
  new HttpErrorResponse({ status, error: { error: { code, message: 'x' } } });

describe('linkState', () => {
  it('tells apart unknown, used and expired links', () => {
    expect(linkState(refused(404, 'token_not_found'))).toBe('missing');
    expect(linkState(refused(410, 'token_used'))).toBe('used');
    expect(linkState(refused(410, 'token_expired'))).toBe('expired');
    expect(linkState(new HttpErrorResponse({ status: 0 }))).toBe('failed');
  });
});

describe('ResetPasswordPage', () => {
  function setup(
    info: () => Observable<PasswordTokenInfo>,
    set: () => Observable<void> = () => of(undefined),
    token: string | null = 'raw-token',
  ) {
    const api = { passwordTokenInfo: vi.fn(info), setPasswordWithToken: vi.fn(set) };
    TestBed.configureTestingModule({
      providers: [provideRouter([]), { provide: ApiClient, useValue: api }],
    });
    const navigate = vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ResetPasswordPage);
    fixture.componentRef.setInput('token', token ?? undefined);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    const type = (selector: string, text: string) => {
      const input = el.querySelector<HTMLInputElement>(selector)!;
      input.value = text;
      input.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    return { fixture, el, api, navigate, type };
  }

  it('a valid invitation greets the user and asks for the password', () => {
    const { el, api } = setup(() => of(INFO));
    expect(api.passwordTokenInfo).toHaveBeenCalledWith('raw-token');
    expect(el.querySelector('h1')?.textContent).toContain('Bienvenido a RayRecords');
    expect(el.textContent).toContain('Hola, Ana García');
    expect(el.textContent).toContain('«ana»');
    expect(el.querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(true);
  });

  it('a reset link says so in its title', () => {
    const { el } = setup(() => of({ ...INFO, purpose: 'reset' as const }));
    expect(el.querySelector('h1')?.textContent).toContain('Elige una contraseña nueva');
  });

  it('saves the password and sends to login with the success message', () => {
    const { el, api, navigate, type } = setup(() => of(INFO));
    type('#reset-new', 'mi primera frase larga');
    type('#reset-confirm', 'mi primera frase larga');
    el.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();

    expect(api.setPasswordWithToken).toHaveBeenCalledWith('raw-token', 'mi primera frase larga');
    expect(navigate).toHaveBeenCalledWith(['/login'], { queryParams: { restablecida: '1' } });
  });

  it('an expired link explains what to do', () => {
    const { el } = setup(() => throwError(() => refused(410, 'token_expired')));
    expect(el.querySelector('h1')?.textContent).toContain('El enlace no sirve');
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('ha caducado');
    expect(el.querySelector('form')).toBeNull();
  });

  it('a used link explains it can only be used once', () => {
    const { el } = setup(() => throwError(() => refused(410, 'token_used')));
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('ya se ha usado');
  });

  it('no token at all is an invalid link', () => {
    const { el, api } = setup(() => of(INFO), undefined, null);
    expect(api.passwordTokenInfo).not.toHaveBeenCalled();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('no es válido');
  });

  it('a link used meanwhile in another tab switches to its message on saving', () => {
    const { el, fixture, type } = setup(
      () => of(INFO),
      () => throwError(() => refused(410, 'token_used')),
    );
    type('#reset-new', 'mi primera frase larga');
    type('#reset-confirm', 'mi primera frase larga');
    el.querySelector<HTMLButtonElement>('button[type="submit"]')!.click();
    fixture.detectChanges();
    expect(el.querySelector('[role="alert"]')?.textContent).toContain('ya se ha usado');
  });
});
