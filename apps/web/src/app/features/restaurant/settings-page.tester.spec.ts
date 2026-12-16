import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';
import { SETTINGS } from './restaurant-testing';
import { SettingsPage } from './settings-page';

describe('tester: SettingsPage', () => {
  function setup(saveRestaurantSettings: unknown = vi.fn(() => of(SETTINGS))) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        providePrimeNgTheme(),
        {
          provide: ApiClient,
          useValue: { restaurantSettings: () => of(SETTINGS), saveRestaurantSettings },
        },
      ],
    });
    return TestBed.createComponent(SettingsPage);
  }

  async function settle(fixture: ComponentFixture<unknown>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const page = () => document.body;
  const button = (label: string) =>
    [...page().querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent?.trim() === label,
    );
  const change = (selector: string, value: string) => {
    const input = page().querySelector<HTMLInputElement>(selector)!;
    input.value = value;
    input.dispatchEvent(new Event('change'));
  };

  it('overlapping services are flagged live and block the save', async () => {
    const save = vi.fn(() => of(SETTINGS));
    const fixture = setup(save);
    await settle(fixture);
    // Lunch ends 16:30; move dinner's start into it.
    fixture.componentInstance['setService'](1, { start: '16:00' });
    await settle(fixture);
    expect(page().textContent).toContain('Se solapa con');
    expect(button('Guardar')!.disabled).toBe(true);
    await fixture.componentInstance.save();
    expect(save).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('a 400 invalid_services from the server is shown with its problems', async () => {
    const invalid = new HttpErrorResponse({
      status: 400,
      error: {
        error: {
          code: 'invalid_services',
          message: 'Revisa los servicios',
          details: [{ path: 'services.1.start', message: 'Se solapa con Comida' }],
        },
      },
    });
    const fixture = setup(() => throwError(() => invalid));
    await settle(fixture);
    change('#svc-name-1', 'Cenas');
    await settle(fixture);
    button('Guardar')!.click();
    await settle(fixture);
    expect(page().textContent).toContain('Revisa los servicios: Se solapa con Comida');
    fixture.destroy();
  });

  // FINDING: clearing a number field (or typing something that is not a number in a type=number
  // input, which reads as '') is taken as 0 and clamped to the minimum: «Superficie por
  // comensal» becomes 0,1 m² and the capacity warning silently stops working.
  it('clearing a number field keeps the previous value', async () => {
    const fixture = setup();
    await settle(fixture);
    button('Sala y separaciones')!.click();
    await settle(fixture);
    change('#room-m2PerDiner', '');
    await settle(fixture);
    expect(fixture.componentInstance['draft']().m2PerDiner).toBe(SETTINGS.m2PerDiner);
    fixture.destroy();
  });
});
