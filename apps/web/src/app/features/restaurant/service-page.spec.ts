import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AssignResponse, LayoutSuggestionDto } from '@rayrecords/shared';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { providePrimeNgTheme } from '../../core/theme/provide-primeng';
import { SETTINGS, plan, reservation } from './restaurant-testing';
import { ServicePage } from './service-page';

const seated = reservation({
  id: 'a'.repeat(24),
  name: 'Ana',
  time: '20:00',
  status: 'seated',
  tableIds: ['t1'],
  durationMinutes: 120,
});
const waiting = reservation({
  id: 'b'.repeat(24),
  name: 'Luis',
  time: '21:00',
  partySize: 2,
  tableIds: [],
});
const moved = reservation({ id: 'c'.repeat(24), name: 'Eva', time: '21:30', tableIds: ['t3'] });
const big = reservation({
  id: 'd'.repeat(24),
  name: 'Grupo',
  time: '21:00',
  partySize: 10,
  tableIds: [],
});

const stats = {
  coversSeated: 10,
  coversTotal: 20,
  seatsWastedAvg: 1,
  tablesUsed: 3,
  peakOccupancy: 0.5,
};

const proposal: AssignResponse = {
  assignments: [
    { reservationId: seated.id, tableIds: ['t1'], reason: 'Sentada', fixed: true },
    {
      reservationId: waiting.id,
      tableIds: ['t2'],
      reason: 'Encaja justo (0 sillas libres)',
      fixed: false,
    },
    { reservationId: moved.id, tableIds: ['t2', 't3'], reason: 'Junta 2+3', fixed: false },
  ],
  unseated: [
    {
      reservationId: big.id,
      reason: 'No cabe: a las 21:00 todas las mesas para 10 están ocupadas',
      alternatives: ['22:30'],
    },
  ],
  joinsToPrepare: [{ tableIds: ['t2', 't3'], from: '21:30' }],
  conflicts: [],
  stats,
  cost: 1000,
  optimal: true,
};

const suggestion: LayoutSuggestionDto = {
  moves: [
    {
      tableId: 't3',
      from: { x: 2, y: 5, rotation: 0 },
      to: { x: 2.8, y: 2, rotation: 0 },
      kind: 'join',
      reason: 'Junta la 3 a la 1 (lado este) para la reserva de 10 a las 21:00',
    },
  ],
  plan: {
    ...plan(),
    tables: plan().tables.map((t) => (t.id === 't3' ? { ...t, x: 2.8, y: 2 } : t)),
  },
  before: stats,
  after: { ...stats, coversSeated: 20 },
  assignment: { ...proposal, unseated: [] },
};

describe('ServicePage', () => {
  function setup(api: Partial<Record<keyof ApiClient, unknown>> = {}) {
    const calls = {
      reservations: vi.fn(() => of([seated, waiting, moved, big])),
      assignTables: vi.fn((input: { apply?: boolean }) =>
        of(input.apply ? { ...proposal, applied: [waiting.id, moved.id], skipped: [] } : proposal),
      ),
      layoutSuggestion: vi.fn(() => of(suggestion)),
      duplicateRestaurantPlan: vi.fn((_id: string, input: { name: string }) =>
        of(plan('e'.repeat(24), { name: input.name, isDefault: false })),
      ),
      updateReservation: vi.fn((id: string, input: { tableIds: string[] }) =>
        of({
          ...[seated, waiting, moved, big].find((r) => r.id === id)!,
          tableIds: input.tableIds,
          locked: true,
        }),
      ),
    };
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        providePrimeNgTheme(),
        {
          provide: ApiClient,
          useValue: {
            restaurantSettings: () => of(SETTINGS),
            restaurantPlans: () => of([plan()]),
            ...calls,
            ...api,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(ServicePage);
    return { fixture, calls };
  }

  async function settle(fixture: ComponentFixture<unknown>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  const page = () => document.body;
  const button = (label: RegExp) =>
    [...page().querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      label.test((b.getAttribute('aria-label') ?? b.textContent ?? '').trim()),
    );
  const text = () => (page().textContent ?? '').replace(/\s+/g, ' ');

  async function dinner(fixture: ComponentFixture<ServicePage>) {
    await settle(fixture);
    button(/^Cena$/)!.click();
    await settle(fixture);
    // The slider starts at the real clock; fix it so the states do not depend on when tests run.
    fixture.componentInstance['time'].set('21:15');
    await settle(fixture);
  }

  it('draws the plan with the table states, the book and the timeline', async () => {
    const { fixture } = setup();
    await dinner(fixture);
    expect(page().querySelectorAll('app-plan-canvas .table')).toHaveLength(3);
    // At 21:15 Ana is seated on table 1.
    expect(page().querySelector('[data-table="t1"]')!.classList.contains('st-seated')).toBe(true);
    expect(text()).toContain('4 reservas · 2 sin mesa');
    const rows = [...page().querySelectorAll('.tl-row .tl-label')].map(
      (l) => l.textContent?.trim().split(/\s/)[0],
    );
    expect(rows).toEqual(['1', '2', '3']);
    expect(page().querySelectorAll('.tl-row .bar')).toHaveLength(2);
    fixture.destroy();
  });

  it('proposes an assignment as a diff and applies it', async () => {
    const { fixture, calls } = setup();
    await dinner(fixture);
    button(/^Proponer asignación/)!.click();
    await settle(fixture);
    expect(calls.assignTables).toHaveBeenCalledWith(expect.objectContaining({ serviceId: 'cena' }));
    const badges = [...page().querySelectorAll('.panel .items .badge')].map((b) =>
      b.textContent?.trim(),
    );
    expect(badges).toEqual(['nueva', 'cambia', 'fija']);
    expect(text()).toContain('Mesa 3 → 2+3');
    expect(text()).toContain('No cabe: a las 21:00 todas las mesas para 10 están ocupadas');
    expect(text()).toContain('Cabría a las 22:30');
    expect(text()).toContain('2+3 desde las 21:30');
    button(/^Aplicar$/)!.click();
    await settle(fixture);
    await settle(fixture);
    expect(calls.assignTables).toHaveBeenLastCalledWith(expect.objectContaining({ apply: true }));
    expect(calls.reservations).toHaveBeenCalledTimes(2);
    expect(text()).toContain('Asignación aplicada a 2 reservas.');
    fixture.destroy();
  });

  it('assigns a table by hand (locking it)', async () => {
    const { fixture, calls } = setup();
    await dinner(fixture);
    fixture.componentInstance.assignByHand(waiting.id, 't2');
    await settle(fixture);
    expect(calls.updateReservation).toHaveBeenCalledWith(waiting.id, { tableIds: ['t2'] });
    expect(text()).toContain('Luis: mesa 2 (fijada a mano).');
    fixture.destroy();
  });

  it('assigns a table without dragging: «Asignar mesa» and «Asignar aquí»', async () => {
    const { fixture, calls } = setup();
    await dinner(fixture);
    button(/^Asignar mesa a Luis$/)!.click();
    await settle(fixture);
    expect(text()).toContain('Asignar mesa a Luis');
    expect(page().querySelector('[aria-labelledby="assign-table"]')).not.toBeNull();
    fixture.componentInstance['onAssign'](['t2', 't3']);
    await settle(fixture);
    expect(calls.updateReservation).toHaveBeenCalledWith(waiting.id, { tableIds: ['t2', 't3'] });

    // A table picked on the plan keeps the reservations without a table in the list.
    button(/^3 \(4\)$/)!.click();
    await settle(fixture);
    button(/^Asignar la mesa 3 a Grupo$/)!.click();
    await settle(fixture);
    expect(calls.updateReservation).toHaveBeenLastCalledWith(big.id, { tableIds: ['t3'] });
    fixture.destroy();
  });

  it('explains a busy table and lets a capacity mismatch be forced', async () => {
    const busy = new HttpErrorResponse({
      status: 409,
      error: {
        error: {
          code: 'table_busy',
          message: 'La mesa 1 está ocupada por Ana (20:00, 4)',
          conflict: {
            reservationId: seated.id,
            name: 'Ana',
            time: '20:00',
            partySize: 4,
            tableIds: ['t1'],
          },
        },
      },
    });
    const updateReservation = vi.fn(() => throwError(() => busy));
    const { fixture } = setup({ updateReservation });
    await dinner(fixture);
    fixture.componentInstance.assignByHand(waiting.id, 't1');
    await settle(fixture);
    expect(text()).toContain('No se ha asignado la mesa 1 a Luis.');
    expect(text()).toContain(
      'La mesa 1 está ocupada por Ana (20:00, 4). Mueve antes esa reserva o elige otra mesa.',
    );
    expect(button(/^Asignar igualmente$/)).toBeUndefined();

    const mismatch = new HttpErrorResponse({
      status: 409,
      error: {
        error: {
          code: 'capacity_mismatch',
          message: 'La mesa 2 es para 2 a 4 comensales y la reserva es de 10',
        },
      },
    });
    updateReservation.mockImplementation(() => throwError(() => mismatch));
    fixture.componentInstance.assignByHand(big.id, 't2');
    await settle(fixture);
    expect(text()).toContain('La mesa 2 es para 2 a 4 comensales y la reserva es de 10');
    updateReservation.mockImplementation(
      () => of({ ...big, tableIds: ['t2'], locked: true }) as never,
    );
    button(/^Asignar igualmente$/)!.click();
    await settle(fixture);
    expect(updateReservation).toHaveBeenLastCalledWith(big.id, { tableIds: ['t2'], force: true });
    fixture.destroy();
  });

  it('shows a layout suggestion and saves it as a plan', async () => {
    const { fixture, calls } = setup();
    await dinner(fixture);
    button(/^Sugerir distribución/)!.click();
    await settle(fixture);
    expect(text()).toContain('Junta la 3 a la 1 (lado este) para la reserva de 10 a las 21:00');
    expect(page().querySelectorAll('app-plan-canvas .ghost')).toHaveLength(1);
    expect(page().querySelector('[data-table="t3"]')!.classList.contains('moved')).toBe(true);
    const row = [...page().querySelectorAll('.stats tbody tr')][0]!;
    expect([...row.children].map((c) => c.textContent?.trim()).join(' ')).toBe(
      'Comensales sentados 10 de 20 20 de 20',
    );
    button(/^Guardar como plano$/)!.click();
    await settle(fixture);
    const name = page().querySelector<HTMLInputElement>('#plan-name')!;
    name.value = 'Cena sábado';
    name.dispatchEvent(new Event('input'));
    await settle(fixture);
    button(/^Guardar$/)!.click();
    await settle(fixture);
    expect(calls.duplicateRestaurantPlan).toHaveBeenCalledWith(plan().id, {
      name: 'Cena sábado',
      fromSuggestion: { date: expect.any(String), serviceId: 'cena' },
    });
    expect(text()).toContain('Guardado como el plano «Cena sábado»');
    fixture.destroy();
  });
});
