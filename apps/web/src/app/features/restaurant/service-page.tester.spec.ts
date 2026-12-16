import { HttpErrorResponse } from '@angular/common/http';
import { TestBed, type ComponentFixture } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { AssignResponse } from '@rayrecords/shared';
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
const luis = reservation({ id: 'b'.repeat(24), name: 'Luis', time: '21:00', tableIds: [] });
/** Holds table 3 (given by the planner, not locked) but the new proposal leaves her unseated. */
const marta = reservation({
  id: 'c'.repeat(24),
  name: 'Marta',
  time: '21:30',
  partySize: 10,
  tableIds: ['t3'],
});

const stats = {
  coversSeated: 8,
  coversTotal: 18,
  seatsWastedAvg: 0,
  tablesUsed: 2,
  peakOccupancy: 0.5,
};

const proposal: AssignResponse = {
  assignments: [
    { reservationId: seated.id, tableIds: ['t1'], reason: 'Ya está sentada', fixed: true },
    { reservationId: luis.id, tableIds: ['t2'], reason: 'Encaja justo', fixed: false },
  ],
  unseated: [
    {
      reservationId: marta.id,
      reason: 'No cabe: ninguna mesa ni junta admite 10',
      alternatives: [],
    },
  ],
  joinsToPrepare: [],
  conflicts: [],
  stats,
  cost: 1000,
  optimal: true,
};

describe('tester: ServicePage', () => {
  function setup(api: Partial<Record<keyof ApiClient, unknown>> = {}) {
    const calls = {
      reservations: vi.fn(() => of([seated, luis, marta])),
      assignTables: vi.fn((input: { apply?: boolean }) =>
        of(input.apply ? { ...proposal, applied: [luis.id, marta.id], skipped: [] } : proposal),
      ),
      updateReservation: vi.fn(),
      layoutSuggestion: vi.fn(),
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
    fixture.componentInstance['time'].set('21:15');
    await settle(fixture);
  }

  it('reports what apply skipped, with the first reason', async () => {
    const assignTables = vi.fn((input: { apply?: boolean }) =>
      of(
        input.apply
          ? {
              ...proposal,
              applied: [luis.id],
              skipped: [{ reservationId: marta.id, reason: 'Cambió mientras tanto' }],
            }
          : proposal,
      ),
    );
    const { fixture } = setup({ assignTables });
    await dinner(fixture);
    button(/^Proponer asignación/)!.click();
    await settle(fixture);
    button(/^Aplicar$/)!.click();
    await settle(fixture);
    await settle(fixture);
    expect(text()).toContain('Aplicada a 1 reservas; 1 sin cambiar: Cambió mientras tanto.');
    fixture.destroy();
  });

  it('a 403 on the planner is shown, not swallowed', async () => {
    const forbidden = new HttpErrorResponse({
      status: 403,
      error: { error: { code: 'forbidden', message: 'No tienes acceso a este servicio' } },
    });
    const { fixture } = setup({ assignTables: () => throwError(() => forbidden) });
    await dinner(fixture);
    button(/^Proponer asignación/)!.click();
    await settle(fixture);
    expect(text()).toContain('No tienes acceso a este servicio');
    fixture.destroy();
  });

  it('dropping a reservation on the table it already has does nothing', async () => {
    const { fixture, calls } = setup();
    await dinner(fixture);
    fixture.componentInstance.assignByHand(marta.id, 't3');
    expect(calls.updateReservation).not.toHaveBeenCalled();
    fixture.destroy();
  });

  // FINDING: the «Sin mesa» list only shows the planner's reason, which never names the
  // reservation: with several unseated parties nobody can tell who is who.
  it('the unseated list says which reservation is left without a table', async () => {
    const { fixture } = setup();
    await dinner(fixture);
    button(/^Proponer asignación/)!.click();
    await settle(fixture);
    const unseated = [...page().querySelectorAll('.item.unseated')]
      .map((li) => li.textContent ?? '')
      .join(' ');
    expect(unseated).toContain('Marta');
    fixture.destroy();
  });

  // FINDING: applying clears the tables of non-locked reservations the planner leaves unseated
  // (API decision), but the diff does not show that Marta loses table 3, and «Aplicar» is
  // disabled when that is the only change.
  it('the diff warns that applying takes table 3 from an unseated reservation', async () => {
    const onlyUnseated: AssignResponse = {
      ...proposal,
      assignments: [proposal.assignments[0]!],
    };
    const { fixture } = setup({
      reservations: () => of([seated, marta]),
      assignTables: () => of(onlyUnseated),
    });
    await dinner(fixture);
    button(/^Proponer asignación/)!.click();
    await settle(fixture);
    expect(button(/^Aplicar$/)!.disabled).toBe(false);
    const unseated = page().querySelector('.item.unseated')!.textContent ?? '';
    expect(unseated).toMatch(/mesa 3/i);
    fixture.destroy();
  });

  // FINDING: assigning a table by hand is only possible by dragging (native DnD): there is no
  // keyboard or touch alternative (the edit dialog shows the table read-only, the book list only
  // offers «Quitar la mesa»).
  it('a table can be assigned without dragging', async () => {
    const { fixture } = setup();
    await dinner(fixture);
    // Pick table 2 with the keyboard-reachable timeline label, then look for a way to give it.
    button(/^2 \(4\)$/)!.click();
    await settle(fixture);
    const panelControls = [
      ...page().querySelectorAll<HTMLElement>(
        '.panel button, .panel select, .panel [role="combobox"]',
      ),
    ].map((b) => (b.getAttribute('aria-label') ?? b.textContent ?? '').trim());
    const dialogTable = (): Element | null =>
      page().querySelector('#res-table, [aria-labelledby="res-table"]');
    // Either an «Asignar» control in the panel or a table picker in the edit dialog.
    let found = panelControls.some((l) => /asignar|dar la mesa|sentar en/i.test(l));
    if (!found) {
      fixture.componentInstance['openEdit'](luis);
      await settle(fixture);
      found = dialogTable() !== null;
    }
    expect(found).toBe(true);
    fixture.destroy();
  });
});
