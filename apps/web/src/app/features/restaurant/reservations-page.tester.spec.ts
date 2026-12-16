import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter, type ParamMap } from '@angular/router';
import { BehaviorSubject, of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';
import { ReservationsPage } from './reservations-page';
import { SETTINGS, plan, reservation } from './restaurant-testing';
import { statusActions } from './reservations-logic';

const pending = reservation({ id: 'a'.repeat(24), name: 'Ana', status: 'pending' });
const confirmed = reservation({ id: 'b'.repeat(24), name: 'Luis', status: 'confirmed' });
const seated = reservation({ id: 'c'.repeat(24), name: 'Eva', status: 'seated', tableIds: ['t1'] });

describe('tester: status actions match the API transitions', () => {
  it('pending: confirmar (main), cancelar, no vino', () => {
    expect(statusActions(pending).map((a) => a.status)).toEqual([
      'confirmed',
      'cancelled',
      'no_show',
    ]);
  });
  it('confirmed: sentar (main), cancelar, no vino; seated: terminar; terminal states none', () => {
    expect(statusActions(confirmed).map((a) => a.status)).toEqual([
      'seated',
      'cancelled',
      'no_show',
    ]);
    expect(statusActions(seated).map((a) => a.status)).toEqual(['finished']);
    for (const status of ['finished', 'cancelled', 'no_show'] as const) {
      expect(statusActions({ status })).toEqual([]);
    }
  });
});

describe('tester: ReservationsPage', () => {
  function setup(params: BehaviorSubject<ParamMap>) {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        providePrimeNgTheme(),
        {
          provide: ActivatedRoute,
          useValue: {
            snapshot: { queryParamMap: params.value },
            queryParamMap: params.asObservable(),
          },
        },
        {
          provide: ApiClient,
          useValue: {
            restaurantSettings: () => of(SETTINGS),
            restaurantPlans: () => of([plan()]),
            reservations: () => of([pending, confirmed, seated]),
            availability: vi.fn(() =>
              of({
                fits: true,
                serviceId: 'cena',
                durationMinutes: 105,
                tableIds: [],
                reason: '',
                alternatives: [],
              }),
            ),
          },
        },
      ],
    });
    return TestBed.createComponent(ReservationsPage);
  }

  async function settle(fixture: ComponentFixture<unknown>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('?nueva=1 on arrival opens the dialog', async () => {
    const params = new BehaviorSubject(convertToParamMap({ nueva: '1' }));
    const fixture = setup(params);
    await settle(fixture);
    expect(document.body.textContent).toContain('Crear reserva');
    fixture.destroy();
  });

  // FINDING: the page reads ?nueva=1 only from the snapshot, so the palette's «Nueva reserva»
  // does nothing while the book is already on screen (the stock page subscribes instead).
  it('«Nueva reserva» from the palette opens the dialog while already on the book', async () => {
    const params = new BehaviorSubject(convertToParamMap({}));
    const fixture = setup(params);
    await settle(fixture);
    expect(document.body.textContent).not.toContain('Crear reserva');
    params.next(convertToParamMap({ nueva: '1' }));
    await settle(fixture);
    expect(document.body.textContent).toContain('Crear reserva');
    fixture.destroy();
  });
});
