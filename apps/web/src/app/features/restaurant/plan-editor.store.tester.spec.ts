import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { deriveCombos, type PlanInput } from '@rayrecords/shared';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { PlanEditorStore, setComboOverride } from './plan-editor.store';
import { SETTINGS, counterIds, plan, planData, table } from './restaurant-testing';

const A = 'a'.repeat(24);
const B = 'b'.repeat(24);

function setup(api: Partial<Record<keyof ApiClient, unknown>> = {}) {
  const calls = {
    saveRestaurantPlan: vi.fn((id: string, input: PlanInput) =>
      of({ ...plan(id), ...input, isDefault: true }),
    ),
  };
  TestBed.configureTestingModule({
    providers: [
      PlanEditorStore,
      {
        provide: ApiClient,
        useValue: {
          restaurantPlans: () => of([plan(A), plan(B, { name: 'Terraza', isDefault: false })]),
          restaurantSettings: () => of(SETTINGS),
          ...calls,
          ...api,
        },
      },
    ],
  });
  const store = TestBed.inject(PlanEditorStore);
  store.makeId = counterIds();
  return { store, calls };
}

describe('tester: PlanEditorStore invariants', () => {
  it('undoing a duplicate drops the copies from the selection; redo does not resurrect stale ids', async () => {
    const { store } = setup();
    await store.load();
    store.selectMany(['t1', 't2']);
    store.duplicateSelection();
    const copies = store.selection();
    expect(copies).toHaveLength(2);
    expect(new Set(store.plan()!.tables.map((t) => t.label)).size).toBe(5);
    store.undo();
    expect(store.selection()).toEqual([]);
    expect(store.plan()!.tables).toHaveLength(3);
  });

  it('a group drag moves every selected element by the same amount in one step', async () => {
    const { store } = setup();
    await store.load();
    store.selectMany(['t1', 't3']);
    const base = store.base()!;
    store.preview({
      ...base,
      tables: base.tables.map((t) =>
        t.id === 't1' || t.id === 't3' ? { ...t, x: t.x + 1, y: t.y + 0.5 } : t,
      ),
    });
    store.commitPreview();
    const [t1, t2, t3] = store.plan()!.tables;
    expect([t1!.x, t1!.y, t3!.x, t3!.y, t2!.x]).toEqual([3, 2.5, 3, 5.5, 5]);
    store.undo();
    expect(store.plan()!.tables[0]).toMatchObject({ x: 2, y: 2 });
  });

  it('switching plan starts a fresh history: undo never crosses into the other plan', async () => {
    const { store } = setup();
    await store.load();
    store.selectMany(['t1']);
    store.nudge(0.5, 0);
    store.openById(B);
    expect(store.canUndo()).toBe(false);
    expect(store.dirty()).toBe(false);
    store.undo();
    expect(store.plan()!.name).toBe('Terraza');
    expect(store.current()!.id).toBe(B);
  });

  it('save is refused with hard errors and never calls the API', async () => {
    const { store, calls } = setup();
    await store.load();
    store.selectMany(['t2']);
    store.nudge(-3, 0); // onto t1
    expect(store.errors().length).toBeGreaterThan(0);
    expect(await store.save()).toBe(false);
    expect(calls.saveRestaurantPlan).not.toHaveBeenCalled();
    expect(store.saveError()).toContain('Corrige');
  });

  it('a 400 plan_invalid leaves the editor dirty with the issues in the message', async () => {
    const invalid = new HttpErrorResponse({
      status: 400,
      error: {
        error: {
          code: 'plan_invalid',
          message: 'El plano tiene errores',
          details: [{ path: 't1,t2', message: 'Las mesas 1 y 2 se solapan' }],
        },
      },
    });
    const { store } = setup({ saveRestaurantPlan: () => throwError(() => invalid) });
    await store.load();
    store.updateRoom({ chairsInventory: 40 });
    expect(await store.save()).toBe(false);
    expect(store.saveError()).toBe('El plano tiene errores: Las mesas 1 y 2 se solapan');
    expect(store.dirty()).toBe(true);
  });

  // FINDING: consecutive nudges merge even across a save, so the step that ends at the saved state
  // disappears: one undo jumps past what was saved.
  it('undo after nudge, save, nudge goes back to the saved state', async () => {
    const { store } = setup();
    await store.load();
    store.selectMany(['t1']);
    store.nudge(0.05, 0);
    expect(await store.save()).toBe(true);
    store.nudge(0.05, 0);
    store.undo();
    expect(store.plan()!.tables[0]!.x).toBe(2.05);
    expect(store.dirty()).toBe(false);
  });

  // FINDING: rename applies the new name even when the save is refused (hard errors), and closing
  // the dialog keeps it: the dialog says it failed but the plan is renamed locally.
  it('a refused rename leaves the name as it was', async () => {
    const { store } = setup();
    await store.load();
    store.selectMany(['t2']);
    store.nudge(-3, 0); // overlap: hard error
    expect(await store.rename('Comedor')).toBe(false);
    expect(store.plan()!.name).toBe('Sala');
  });
});

describe('tester: combination overrides', () => {
  const pair = planData({ tables: [table('t1', 2, 2), table('t2', 2.8, 2), table('t3', 6, 6)] });

  // FINDING: the docstring of setComboOverride promises that putting an override back to the
  // automatic values drops the entry; the code keeps a redundant «Ajustada» entry.
  it('turning an automatic combination off and on again leaves no entry', () => {
    const auto = deriveCombos(pair, SETTINGS).find((c) => c.source === 'auto')!;
    const off = setComboOverride(pair, auto, { enabled: false }, counterIds());
    const derived = deriveCombos(off, SETTINGS).find((c) => c.id === off.combos[0]!.id)!;
    const on = setComboOverride(off, derived, { enabled: true });
    expect(on.combos).toEqual([]);
  });
});
