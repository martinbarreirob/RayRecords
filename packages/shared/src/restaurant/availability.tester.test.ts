import { describe, expect, it } from 'vitest';
import type { PlannerReservation } from './assign';
import { checkAvailability } from './availability';
import { SETTINGS, plan, table } from './test-fixtures';

/* checkAvailability: boundaries of the service, bumping, accessible needs and degenerate requests. */

const r = (id: string, time: string, partySize: number, extra: Partial<PlannerReservation> = {}) =>
  ({
    id,
    time,
    partySize,
    durationMinutes: 120,
    status: 'confirmed',
    tableIds: [],
    locked: false,
    needs: { accessible: false, vip: false },
    zoneId: null,
    ...extra,
  }) as PlannerReservation;

describe('checkAvailability (tester)', () => {
  const one = plan([table('a', 2, 2)]);

  it('alternatives stay within start..lastSeating and are closest first', () => {
    const result = checkAvailability(
      one,
      SETTINGS,
      [r('x', '22:00', 4, { tableIds: ['a'], locked: true })],
      {
        time: '22:30',
        partySize: 4,
      },
    );
    expect(result.fits).toBe(false);
    for (const t of result.alternatives) {
      expect(t >= '20:00' && t <= '22:45').toBe(true);
    }
    // 22:00 + 120 + 15 = 00:15: nothing later in the service; earlier needs to end by 22:00.
    expect(result.alternatives).toEqual([]);
  });

  it('never bumps a party that had a table', () => {
    const result = checkAvailability(one, SETTINGS, [r('x', '21:00', 2)], {
      time: '21:00',
      partySize: 4,
    });
    expect(result.fits).toBe(false);
  });

  it('outside every service: no, without alternatives', () => {
    const result = checkAvailability(one, SETTINGS, [], { time: '18:00', partySize: 2 });
    expect(result).toMatchObject({ fits: false, serviceId: null, alternatives: [] });
  });

  it('at the last seating exactly it is inside the service', () => {
    expect(checkAvailability(one, SETTINGS, [], { time: '22:45', partySize: 2 }).fits).toBe(true);
  });

  it('accessible probe only gets an accessible table', () => {
    const p = plan([table('a', 2, 2), table('b', 5, 2, { accessible: true })]);
    const result = checkAvailability(p, SETTINGS, [], {
      time: '21:00',
      partySize: 2,
      needs: { accessible: true, vip: false },
    });
    expect(result.tableIds).toEqual(['b']);
  });

  it('party of 60 and an empty plan never throw', () => {
    expect(() =>
      checkAvailability(one, SETTINGS, [], { time: '21:00', partySize: 60 }),
    ).not.toThrow();
    expect(checkAvailability(plan([]), SETTINGS, [], { time: '21:00', partySize: 2 }).fits).toBe(
      false,
    );
  });

  it('pacing: covers per slot block the time but alternatives in other slots are offered', () => {
    const settings = {
      ...SETTINGS,
      services: SETTINGS.services.map((s) => ({ ...s, maxCoversPerSlot: 4 })),
    };
    const p = plan([table('a', 2, 2), table('b', 5, 2)]);
    const result = checkAvailability(p, settings, [r('x', '21:00', 4)], {
      time: '21:00',
      partySize: 2,
    });
    expect(result.fits).toBe(false);
    expect(result.alternatives[0]).toBe('20:45');
  });
});
