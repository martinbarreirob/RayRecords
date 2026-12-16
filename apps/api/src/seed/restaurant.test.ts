import {
  DEFAULT_RESTAURANT_SETTINGS,
  PlanInputSchema,
  assignTables,
  deriveCombos,
  suggestLayout,
  validatePlan,
} from '@rayrecords/shared';
import { describe, expect, it } from 'vitest';
import { toPlanner } from '../modules/restaurant/mapper';
import { buildRestaurant, sampleRestaurantPlan } from './restaurant';

const settings = DEFAULT_RESTAURANT_SETTINGS;
const now = new Date('2026-12-09T10:00:00Z');

describe('sample restaurant', () => {
  it('is a plan the API accepts as it is, with no issue at all', () => {
    const plan = sampleRestaurantPlan();
    expect(PlanInputSchema.parse(plan)).toEqual(plan);
    expect(validatePlan(plan, settings)).toEqual([]);
    expect(plan.tables).toHaveLength(18);
    expect(deriveCombos(plan, settings).length).toBeGreaterThan(0);
  });

  it('has reservations for today and tomorrow, in both services, with every kind of case', () => {
    const { reservations } = buildRestaurant(now);
    const keys = new Set(reservations.map((r) => `${r.date} ${r.serviceId}`));
    expect([...keys].sort()).toEqual([
      '2026-12-09 cena',
      '2026-12-09 comida',
      '2026-12-10 cena',
      '2026-12-10 comida',
    ]);
    const statuses = new Set(reservations.map((r) => r.status));
    for (const status of ['confirmed', 'pending', 'cancelled', 'no_show'])
      expect(statuses).toContain(status);
    expect(reservations.some((r) => r.needs.accessible)).toBe(true);
    expect(reservations.some((r) => r.locked && r.tableIds.length > 0)).toBe(true);
    expect(reservations.some((r) => r.source === 'walk_in')).toBe(true);
  });

  it('tonight the party of 10 only fits after joining two tables, and the suggestion does it', () => {
    const { plan, reservations } = buildRestaurant(now);
    const tonight = reservations
      .filter((r) => r.date === '2026-12-09' && r.serviceId === 'cena')
      .map(toPlanner);
    const service = settings.services.find((s) => s.id === 'cena')!;
    const ten = tonight.find((r) => r.partySize === 10)!;
    const before = assignTables(plan, settings, tonight, { service });
    expect(before.conflicts).toEqual([]);
    expect(before.unseated.map((u) => u.reservationId)).toContain(ten.id);

    const suggestion = suggestLayout(plan, settings, tonight, { service });
    expect(suggestion.moves.length).toBeGreaterThan(0);
    expect(suggestion.moves[0]!.kind).toBe('join');
    expect(suggestion.assignment.unseated).toEqual([]);
    expect(validatePlan(suggestion.plan, settings)).toEqual([]);
  });
});
