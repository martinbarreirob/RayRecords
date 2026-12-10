import { Component, signal } from '@angular/core';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { TempPasswordField, temporaryPasswordOk } from './temp-password-field';

@Component({
  imports: [TempPasswordField],
  template: `
    <app-temp-password-field
      inputId="temp"
      rulesId="temp-rules"
      errorId="temp-error"
      [username]="username()"
      [invalid]="invalid()"
      [(value)]="password"
    />
  `,
})
class Host {
  readonly username = signal('ana');
  readonly invalid = signal(false);
  readonly password = signal('');
}

describe('TempPasswordField', () => {
  let fixture: ComponentFixture<Host>;
  const el = () => fixture.nativeElement as HTMLElement;
  const box = () => el().querySelector<HTMLInputElement>('#temp')!;
  const rules = () =>
    [...el().querySelectorAll('#temp-rules li')].map((item) => item.classList.contains('ok'));

  beforeEach(() => {
    fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
  });

  it('ticks the rules live while it is typed, with no confirmation line', () => {
    expect(el().querySelector('label[for="temp"]')?.textContent).toContain('Contraseña temporal');
    expect(rules()).toEqual([false, true, true]);
    box().value = 'ana-es-mi-clave-larga';
    box().dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(fixture.componentInstance.password()).toBe('ana-es-mi-clave-larga');
    // Long enough, but it contains the username.
    expect(rules()).toEqual([true, false, true]);
    expect(el().textContent).not.toContain('confirmación');
  });

  it('«Generar» writes a password that meets every rule', () => {
    el().querySelector<HTMLButtonElement>('.generate')!.click();
    fixture.detectChanges();
    const generated = fixture.componentInstance.password();
    expect(generated).toMatch(/^[a-zA-Z2-9]{4}(-[a-zA-Z2-9]{4}){3}$/);
    expect(box().value).toBe(generated);
    expect(rules().every(Boolean)).toBe(true);
    expect(temporaryPasswordOk(generated, 'ana')).toBe(true);
  });

  it('points to the rules, and to the error too when the form refused it', () => {
    expect(box().getAttribute('aria-describedby')).toBe('temp-rules');
    expect(box().getAttribute('aria-invalid')).toBeNull();
    fixture.componentInstance.invalid.set(true);
    fixture.detectChanges();
    expect(box().getAttribute('aria-describedby')).toBe('temp-rules temp-error');
    expect(box().getAttribute('aria-invalid')).toBe('true');
  });
});
