import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { RestaurantSettingsInput } from '@rayrecords/shared';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';
import { SETTINGS } from './restaurant-testing';
import { SettingsPage } from './settings-page';

describe('SettingsPage', () => {
  function setup() {
    const saveRestaurantSettings = vi.fn((input: RestaurantSettingsInput) =>
      of({ ...SETTINGS, ...input }),
    );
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
    const fixture = TestBed.createComponent(SettingsPage);
    return { fixture, saveRestaurantSettings };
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

  it('saves only after a change, keeping the service id when it is renamed', async () => {
    const { fixture, saveRestaurantSettings } = setup();
    await settle(fixture);
    expect(button('Guardar')!.disabled).toBe(true);
    change('#svc-name-1', 'Cenas');
    await settle(fixture);
    expect(page().textContent).toContain('hay cambios sin guardar');
    button('Guardar')!.click();
    await settle(fixture);
    const sent = saveRestaurantSettings.mock.calls[0]![0];
    expect(sent.services?.[1]).toMatchObject({ id: 'cena', name: 'Cenas' });
    expect(page().textContent).toContain('Ajustes guardados.');
    expect(button('Guardar')!.disabled).toBe(true);
    fixture.destroy();
  });

  it('a room number is clamped to its limits; Descartar goes back', async () => {
    const { fixture, saveRestaurantSettings } = setup();
    await settle(fixture);
    button('Duración de las mesas')!.click();
    await settle(fixture);
    change('#buffer', '500');
    await settle(fixture);
    expect(page().querySelector<HTMLInputElement>('#buffer')!.value).toBe('120');
    button('Descartar')!.click();
    await settle(fixture);
    expect(page().querySelector<HTMLInputElement>('#buffer')!.value).toBe(
      String(SETTINGS.bufferMinutes),
    );
    expect(saveRestaurantSettings).not.toHaveBeenCalled();
    fixture.destroy();
  });
});
