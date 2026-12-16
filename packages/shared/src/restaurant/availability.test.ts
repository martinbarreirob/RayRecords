import { describe, expect, it } from 'vitest';
import { checkAvailability, pacingProblem } from './availability';
import { SETTINGS, plan, rect6, reservation, table } from './test-fixtures';

const room = plan([
  table('a', 2, 2, { label: '1' }),
  rect6('six', 6, 2, { label: '6', minCovers: 1 }),
]);

describe('checkAvailability', () => {
  it('fits when a table is free, and says which', () => {
    const result = checkAvailability(room, SETTINGS, [], { time: '21:30', partySize: 4 });
    expect(result).toEqual({
      fits: true,
      serviceId: 'cena',
      durationMinutes: 105,
      tableIds: ['a'],
      reason: 'Encaja justo (0 sillas libres)',
      alternatives: [],
    });
  });

  it('does not fit when every table for the party is taken, and offers the nearest times', () => {
    const taken = [
      reservation('21:00', 6, { id: 'big', durationMinutes: 60, locked: true, tableIds: ['six'] }),
    ];
    const result = checkAvailability(room, SETTINGS, taken, {
      time: '21:30',
      partySize: 6,
      durationMinutes: 60,
    });
    expect(result.fits).toBe(false);
    expect(result.reason).toBe('No cabe: a las 21:30 todas las mesas para 6 están ocupadas');
    // The 6-top is held from 21:00 to 22:15 (60 min + 15 of buffer).
    expect(result.alternatives).toEqual(['22:15', '22:30']);
  });

  it('never fits by leaving someone who already had a table without one', () => {
    // A 2 already fits on the 4-top; a new 4 could only sit there by bumping it to nothing.
    const one = plan([table('a', 2, 2)]);
    const existing = [reservation('21:00', 2, { id: 'two' })];
    const result = checkAvailability(one, SETTINGS, existing, { time: '21:00', partySize: 4 });
    expect(result.fits).toBe(false);
  });

  it('moves others around when that makes room', () => {
    // The 2 is on the 6-top in the plan of nobody yet; asking for a 6 moves the 2 to the 4-top.
    const existing = [reservation('21:00', 2, { id: 'two', tableIds: ['six'] })];
    const result = checkAvailability(room, SETTINGS, existing, { time: '21:00', partySize: 6 });
    expect(result).toMatchObject({ fits: true, tableIds: ['six'] });
  });

  it('outside every service: no', () => {
    const result = checkAvailability(room, SETTINGS, [], { time: '17:00', partySize: 2 });
    expect(result).toEqual({
      fits: false,
      serviceId: null,
      durationMinutes: 90,
      tableIds: [],
      reason: 'A las 17:00 no hay servicio',
      alternatives: [],
    });
  });

  it('an accessible need only fits an accessible table', () => {
    const result = checkAvailability(room, SETTINGS, [], {
      time: '21:00',
      partySize: 2,
      needs: { accessible: true, vip: false },
    });
    expect(result).toMatchObject({ fits: false, reason: 'No hay mesa accesible para 2' });
  });

  it('respects the covers per slot of the service', () => {
    const paced = {
      ...SETTINGS,
      services: SETTINGS.services.map((s) => (s.id === 'cena' ? { ...s, maxCoversPerSlot: 6 } : s)),
    };
    const existing = [reservation('21:00', 4, { id: 'four' })];
    const result = checkAvailability(room, paced, existing, { time: '21:05', partySize: 4 });
    expect(result.fits).toBe(false);
    expect(result.reason).toBe('A las 21:05 ya entran 4 comensales (máximo 6 por turno)');
    expect(result.alternatives).toContain('21:20');
  });
});

describe('pacingProblem', () => {
  const service = { start: '20:00', slotMinutes: 15 as const, maxCoversPerSlot: 8 };

  it('counts the active covers starting in the same slot', () => {
    const list = [
      reservation('20:00', 4),
      reservation('20:10', 3),
      reservation('20:15', 6),
      reservation('20:05', 6, { status: 'cancelled' }),
    ];
    expect(pacingProblem(service, list, '20:14', 1)).toBeNull();
    expect(pacingProblem(service, list, '20:14', 2)).toBe(
      'A las 20:14 ya entran 7 comensales (máximo 8 por turno)',
    );
    expect(
      pacingProblem({ ...service, maxCoversPerSlot: undefined }, list, '20:00', 50),
    ).toBeNull();
  });
});
