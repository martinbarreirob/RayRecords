import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVICES } from './constants';
import {
  fromMinutes,
  isTime,
  nearestService,
  serviceAt,
  serviceSlots,
  servicesProblems,
  toMinutes,
  turnMinutesFor,
} from './time';
import { SETTINGS } from './test-fixtures';

describe('time helpers', () => {
  it('converts HH:mm to minutes and back, wrapping past midnight', () => {
    expect(toMinutes('21:30')).toBe(1290);
    expect(fromMinutes(1290)).toBe('21:30');
    expect(fromMinutes(1440 + 30)).toBe('00:30');
    expect(isTime('23:59')).toBe(true);
    expect(isTime('24:00')).toBe(false);
  });

  it('a time belongs to the service it can start in (start to last seating)', () => {
    expect(serviceAt(DEFAULT_SERVICES, '13:00')?.id).toBe('comida');
    expect(serviceAt(DEFAULT_SERVICES, '15:30')?.id).toBe('comida');
    expect(serviceAt(DEFAULT_SERVICES, '15:45')).toBeUndefined();
    expect(serviceAt(DEFAULT_SERVICES, '21:30')?.id).toBe('cena');
    expect(serviceAt(DEFAULT_SERVICES, '23:00')).toBeUndefined();
  });

  it('a forced time goes to the service around it, or the nearest', () => {
    expect(nearestService(DEFAULT_SERVICES, '15:45')?.id).toBe('comida');
    expect(nearestService(DEFAULT_SERVICES, '19:00')?.id).toBe('cena');
    expect(nearestService(DEFAULT_SERVICES, '10:00')?.id).toBe('comida');
  });

  it('the turn time grows with the party', () => {
    expect(turnMinutesFor(SETTINGS, 1)).toBe(90);
    expect(turnMinutesFor(SETTINGS, 2)).toBe(90);
    expect(turnMinutesFor(SETTINGS, 3)).toBe(105);
    expect(turnMinutesFor(SETTINGS, 6)).toBe(120);
    expect(turnMinutesFor(SETTINGS, 12)).toBe(150);
    // Larger than every rule: the last one.
    expect(turnMinutesFor({ turnMinutes: [{ maxParty: 4, minutes: 100 }] }, 9)).toBe(100);
  });

  it('lists the start times of a service', () => {
    const slots = serviceSlots({ ...DEFAULT_SERVICES[0]!, slotMinutes: 30 });
    expect(slots[0]).toBe('13:00');
    expect(slots.at(-1)).toBe('15:30');
    expect(slots).toHaveLength(6);
  });

  it('finds overlapping services, bad windows and repeated ids', () => {
    expect(servicesProblems(DEFAULT_SERVICES)).toEqual([]);
    const problems = servicesProblems([
      { id: 'a', name: 'A', start: '13:00', end: '16:00', lastSeating: '15:00', slotMinutes: 15 },
      { id: 'a', name: 'B', start: '15:30', end: '15:00', lastSeating: '17:00', slotMinutes: 15 },
    ]);
    expect(problems.map((p) => p.path)).toEqual([
      'services.1.id',
      'services.1.end',
      'services.1.lastSeating',
      'services.1.start',
    ]);
    expect(problems.at(-1)!.message).toBe('Se solapa con A');
  });
});
