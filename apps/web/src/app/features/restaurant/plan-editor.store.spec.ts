import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { deriveCombos, type PlanInput } from '@rayrecords/shared';
import { of, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { ApiClient } from '../../core/api/api-client';
import { TABLE_PRESETS } from './plan-canvas-logic';
import {
  PlanEditorStore,
  addManualCombo,
  emptyPlan,
  planInputOf,
  removeComboEntry,
  setComboOverride,
} from './plan-editor.store';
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

describe('PlanEditorStore', () => {
  it('loads the plans and opens the default one (or the one asked for)', async () => {
    const { store } = setup();
    await store.load();
    expect(store.currentId()).toBe(A);
    expect(store.plan()?.tables).toHaveLength(3);
    expect(store.dirty()).toBe(false);
    await store.load(B);
    expect(store.current()?.name).toBe('Terraza');
  });

  it('adds a table at a point, selects it and can undo and redo it', async () => {
    const { store } = setup();
    await store.load();
    store.addTable(TABLE_PRESETS[3]!, { x: 8, y: 6 });
    expect(store.plan()?.tables).toHaveLength(4);
    expect(store.selection()).toEqual(['t-1']);
    expect(store.dirty()).toBe(true);
    store.undo();
    expect(store.plan()?.tables).toHaveLength(3);
    expect(store.selection()).toEqual([]);
    expect(store.dirty()).toBe(false);
    store.redo();
    expect(store.plan()?.tables).toHaveLength(4);
  });

  it('a drag previews without recording and commits as one step', async () => {
    const { store } = setup();
    await store.load();
    const base = store.base()!;
    store.preview({
      ...base,
      tables: base.tables.map((t) => (t.id === 't1' ? { ...t, x: 3 } : t)),
    });
    expect(store.plan()?.tables[0]!.x).toBe(3);
    expect(store.canUndo()).toBe(false);
    store.commitPreview();
    expect(store.canUndo()).toBe(true);
    store.preview(planData());
    store.cancelPreview();
    expect(store.plan()?.tables[0]!.x).toBe(3);
  });

  it('nudges, rotates, duplicates and deletes the selection', async () => {
    const { store } = setup();
    await store.load();
    store.select('t1');
    store.select('t2', true);
    store.nudge(0.05, 0);
    store.nudge(0.05, 0);
    expect(store.plan()?.tables[0]!.x).toBe(2.1);
    // Consecutive nudges are one undo step.
    store.undo();
    expect(store.plan()?.tables[0]!.x).toBe(2);
    store.rotateSelection(15);
    expect(store.plan()?.tables[1]!.rotation).toBe(15);
    store.duplicateSelection();
    expect(store.selection()).toEqual(['t-1', 't-2']);
    expect(store.plan()?.tables).toHaveLength(5);
    store.deleteSelection();
    expect(store.plan()?.tables).toHaveLength(3);
    expect(store.selection()).toEqual([]);
  });

  it('edits a table: a new shape brings its defaults and covers follow the seats', async () => {
    const { store } = setup();
    await store.load();
    store.updateTable('t1', { shape: 'round' });
    expect(store.plan()?.tables[0]).toMatchObject({ shape: 'round', joinable: false, depthM: 0.8 });
    store.updateTable('t1', { seats: 6 });
    expect(store.plan()?.tables[0]).toMatchObject({ seats: 6, maxCovers: 6 });
    store.updateTable('t1', { minCovers: 9 });
    expect(store.plan()?.tables[0]!.minCovers).toBe(6);
  });

  it('checks the plan live: an overlap is an error and blocks the save', async () => {
    const { store, calls } = setup();
    await store.load();
    store.updateTable('t2', { x: 2.2 });
    expect(store.errors().some((issue) => issue.code === 'overlap')).toBe(true);
    expect(await store.save()).toBe(false);
    expect(store.saveError()).toContain('Corrige los errores');
    expect(calls.saveRestaurantPlan).not.toHaveBeenCalled();
  });

  it('saves the plan: the clean state moves and undo keeps working', async () => {
    const { store, calls } = setup();
    await store.load();
    store.updateRoom({ name: 'Sala grande' });
    expect(await store.save()).toBe(true);
    expect(calls.saveRestaurantPlan).toHaveBeenCalledWith(
      A,
      expect.objectContaining({ name: 'Sala grande' }),
    );
    expect(store.dirty()).toBe(false);
    expect(store.saveState()).toBe('saved');
    expect(store.plans().find((p) => p.id === A)?.name).toBe('Sala grande');
    store.undo();
    expect(store.dirty()).toBe(true);
  });

  it('shows the issues the server answers with a 400', async () => {
    const error = new HttpErrorResponse({
      status: 400,
      error: {
        error: {
          code: 'plan_invalid',
          message: 'El plano tiene errores',
          details: [{ path: 't1', message: 'La mesa 1 se sale de la sala' }],
        },
      },
    });
    const { store } = setup({ saveRestaurantPlan: () => throwError(() => error) });
    await store.load();
    store.updateRoom({ name: 'X' });
    expect(await store.save()).toBe(false);
    expect(store.saveError()).toBe('El plano tiene errores: La mesa 1 se sale de la sala');
  });

  it('distributes an inventory: the tables are replaced in one undo step', async () => {
    const { store } = setup();
    await store.load();
    const result = store.distribute([
      { shape: 'square', widthM: 0.8, depthM: 0.8, seats: 4, count: 4 },
    ]);
    expect(result?.placed).toBe(4);
    expect(store.plan()?.tables).toHaveLength(4);
    expect(store.errors()).toEqual([]);
    store.undo();
    expect(store.plan()?.tables.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
  });

  it('creates, duplicates, makes default and deletes plans through the API', async () => {
    const created = plan('c'.repeat(24), { name: 'Nuevo', isDefault: false, tables: [] });
    const api = {
      createRestaurantPlan: vi.fn(() => of(created)),
      duplicateRestaurantPlan: vi.fn(() => of({ ...created, id: 'd'.repeat(24), name: 'Copia' })),
      makeDefaultRestaurantPlan: vi.fn(() => of({ ...created, isDefault: true })),
      deleteRestaurantPlan: vi.fn(() => of(undefined)),
    };
    const { store } = setup(api);
    await store.load();
    await store.create('Nuevo');
    expect(api.createRestaurantPlan).toHaveBeenCalledWith(emptyPlan('Nuevo'));
    expect(store.currentId()).toBe(created.id);
    await store.makeDefault();
    expect(
      store
        .plans()
        .filter((p) => p.isDefault)
        .map((p) => p.id),
    ).toEqual([created.id]);
    await store.duplicate('Copia');
    expect(api.duplicateRestaurantPlan).toHaveBeenCalledWith(created.id, { name: 'Copia' });
    expect(store.current()?.name).toBe('Copia');
    await store.remove();
    expect(api.deleteRestaurantPlan).toHaveBeenCalledWith('d'.repeat(24));
    expect(store.currentId()).toBe(A);
  });
});

describe('combination entries', () => {
  const pair = planData({ tables: [table('t1', 2, 2), table('t2', 2.8, 2), table('t3', 6, 6)] });

  it('turning an automatic combination off adds an override; removing it restores it', () => {
    const auto = deriveCombos(pair, SETTINGS).find((c) => c.source === 'auto')!;
    expect(auto.tableIds).toEqual(['t1', 't2']);
    const off = setComboOverride(pair, auto, { enabled: false }, counterIds());
    expect(off.combos).toEqual([
      {
        id: 'c-1',
        tableIds: ['t1', 't2'],
        minCovers: auto.minCovers,
        maxCovers: auto.maxCovers,
        enabled: false,
      },
    ]);
    const derived = deriveCombos(off, SETTINGS).find((c) => c.id === 'c-1')!;
    expect(derived).toMatchObject({ source: 'override', enabled: false });
    // Editing it again updates the same entry.
    const covers = setComboOverride(off, derived, { maxCovers: 3 });
    expect(covers.combos).toHaveLength(1);
    expect(covers.combos[0]).toMatchObject({ id: 'c-1', maxCovers: 3, minCovers: 3 });
    expect(removeComboEntry(covers, 'c-1').combos).toEqual([]);
  });

  it('adds a manual combination of 2 to 4 tables, once', () => {
    const added = addManualCombo(pair, ['t1', 't3'], counterIds());
    expect(added.combos).toEqual([
      { id: 'c-1', tableIds: ['t1', 't3'], minCovers: 5, maxCovers: 8, enabled: true },
    ]);
    expect(addManualCombo(added, ['t3', 't1'])).toBe(added);
    expect(addManualCombo(pair, ['t1'])).toBe(pair);
  });

  it('sends the whole plan content', () => {
    expect(Object.keys(planInputOf(pair)).sort()).toEqual([
      'chairsInventory',
      'combos',
      'depthM',
      'name',
      'obstacles',
      'tables',
      'widthM',
      'zones',
    ]);
  });
});
