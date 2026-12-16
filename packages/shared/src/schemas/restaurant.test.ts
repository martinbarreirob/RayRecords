import { describe, expect, it } from 'vitest';
import {
  AvailabilityQuerySchema,
  CreateReservationSchema,
  PlanInputSchema,
  RestaurantSettingsInputSchema,
  TableInputSchema,
} from './restaurant';
import { DEFAULT_RESTAURANT_SETTINGS } from '../restaurant/constants';

const tableInput = {
  id: 't1',
  label: ' 1 ',
  shape: 'square' as const,
  widthM: 0.8,
  depthM: 0.8,
  x: 1.234,
  y: 2,
  seats: 4,
};

describe('restaurant schemas', () => {
  it('rounds metres to centimetres, normalises degrees and fills the table defaults', () => {
    const t = TableInputSchema.parse({ ...tableInput, rotation: -90 });
    expect(t).toMatchObject({
      label: '1',
      x: 1.23,
      rotation: 270,
      minCovers: 1,
      maxCovers: 4,
      zoneId: null,
      joinable: true,
      movable: true,
    });
  });

  it('a round table is a circle and does not join by default', () => {
    const t = TableInputSchema.parse({ ...tableInput, shape: 'round', widthM: 1, depthM: 0.5 });
    expect(t).toMatchObject({ depthM: 1, joinable: false });
  });

  it('rejects bad element ids and sizes', () => {
    expect(TableInputSchema.safeParse({ ...tableInput, id: 'a b' }).success).toBe(false);
    expect(TableInputSchema.safeParse({ ...tableInput, widthM: 0.1 }).success).toBe(false);
    expect(TableInputSchema.safeParse({ ...tableInput, seats: 0 }).success).toBe(false);
  });

  it('a plan needs only a name and its size', () => {
    expect(PlanInputSchema.parse({ name: 'Sala', widthM: 10, depthM: 8 })).toEqual({
      name: 'Sala',
      widthM: 10,
      depthM: 8,
      chairsInventory: 0,
      zones: [],
      obstacles: [],
      tables: [],
      combos: [],
    });
    const repeated = { id: 'c', tableIds: ['a', 'a'], minCovers: 2, maxCovers: 4 };
    expect(
      PlanInputSchema.safeParse({ name: 'Sala', widthM: 10, depthM: 8, combos: [repeated] })
        .success,
    ).toBe(false);
  });

  it('empty settings get every default', () => {
    expect(RestaurantSettingsInputSchema.parse({})).toEqual(DEFAULT_RESTAURANT_SETTINGS);
  });

  it('a new reservation defaults to confirmed by phone, with no needs', () => {
    const r = CreateReservationSchema.parse({
      date: '2026-12-09',
      time: '21:00',
      partySize: 4,
      name: 'Ana',
    });
    expect(r).toMatchObject({
      status: 'confirmed',
      source: 'phone',
      needs: { accessible: false, highChair: false, vip: false },
    });
    expect(
      CreateReservationSchema.safeParse({
        date: '2026-12-09',
        time: '21:00',
        partySize: 4,
        name: 'Ana',
        status: 'finished',
      }).success,
    ).toBe(false);
    expect(
      CreateReservationSchema.safeParse({
        date: '2026-12-09',
        time: '21:00',
        partySize: 61,
        name: 'Ana',
      }).success,
    ).toBe(false);
  });

  it('reads the availability query from strings', () => {
    expect(
      AvailabilityQuerySchema.parse({
        date: '2026-12-09',
        time: '21:00',
        partySize: '4',
        accessible: 'true',
      }),
    ).toMatchObject({
      partySize: 4,
      accessible: true,
    });
  });
});
