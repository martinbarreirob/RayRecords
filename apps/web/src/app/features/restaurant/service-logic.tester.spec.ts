import { describe, expect, it } from 'vitest';
import { reservation, table } from './restaurant-testing';
import {
  hourTicks,
  proposalChanges,
  proposalRows,
  sliderTimes,
  suggestionGhosts,
  tableStatesAt,
  timelineRows,
} from './service-logic';

const plan = { tables: [table('t1', 2, 2), table('t2', 5, 2), table('t10', 8, 2)] };
const dinner = { start: '20:00', end: '23:59' };

describe('tester: table states at a time', () => {
  it('reserved 30 min ahead, occupied, releasing in the last 15 min and past its end', () => {
    const r = reservation({
      time: '21:00',
      durationMinutes: 90,
      tableIds: ['t1'],
      status: 'seated',
    });
    expect(tableStatesAt(plan, [r], '20:25')['t1']).toBe('free');
    expect(tableStatesAt(plan, [r], '20:30')['t1']).toBe('reserved');
    expect(tableStatesAt(plan, [r], '21:00')['t1']).toBe('seated');
    expect(tableStatesAt(plan, [r], '22:15')['t1']).toBe('releasing');
    // Seated: it holds the table past its planned end until it is marked finished.
    expect(tableStatesAt(plan, [r], '22:30')['t1']).toBe('releasing');
    expect(tableStatesAt(plan, [{ ...r, status: 'finished' }], '22:30')['t1']).toBe('free');
  });

  it('the party at the table wins over the next one already due', () => {
    const now = reservation({
      time: '20:00',
      durationMinutes: 120,
      tableIds: ['t1'],
      status: 'seated',
    });
    const next = reservation({ time: '22:15', tableIds: ['t1'] });
    expect(tableStatesAt(plan, [next, now], '21:50')['t1']).toBe('releasing');
  });

  it('cancelled and finished reservations never hold a table', () => {
    const gone = reservation({ time: '21:00', tableIds: ['t1'], status: 'cancelled' });
    const done = reservation({ time: '21:00', tableIds: ['t2'], status: 'finished' });
    expect(tableStatesAt(plan, [gone, done], '21:15')).toEqual({
      t1: 'free',
      t2: 'free',
      t10: 'free',
    });
  });

  // FINDING: a party still seated after its planned end shows its table as «libre»: on the live
  // service the table is taken until someone presses «Terminar».
  it('a seated party past its planned end still occupies the table', () => {
    const late = reservation({
      time: '20:00',
      durationMinutes: 90,
      tableIds: ['t1'],
      status: 'seated',
    });
    expect(tableStatesAt(plan, [late], '21:45')['t1']).not.toBe('free');
  });
});

describe('tester: timeline geometry', () => {
  it('rows in natural label order with bars in percent of the window, clipped to it', () => {
    const early = reservation({ time: '19:30', durationMinutes: 90, tableIds: ['t2'] });
    const late = reservation({ time: '23:00', durationMinutes: 120, tableIds: ['t10', 't1'] });
    const rows = timelineRows(plan, [early, late], { start: '20:00', end: '24:00' as never });
    expect(rows.map((r) => r.table.label)).toEqual(['1', '2', '10']);
    const window = 240;
    const [bar2] = rows[1]!.bars;
    expect(bar2!.left).toBe(0);
    expect(bar2!.width).toBeCloseTo((60 / window) * 100, 6);
    const [bar10] = rows[2]!.bars;
    expect(bar10!.left).toBeCloseTo((180 / window) * 100, 6);
    expect(bar10!.left + bar10!.width).toBeCloseTo(100, 6);
    expect(bar10!.joined).toBe('10+1');
    expect(rows[0]!.bars[0]!.reservationId).toBe(late.id);
  });

  it('ticks on the hour and slider steps of 15 min over the service', () => {
    expect(hourTicks({ start: '13:30', end: '16:30' }).map((t) => t.label)).toEqual([
      '14:00',
      '15:00',
      '16:00',
    ]);
    const times = sliderTimes(dinner);
    expect(times[0]).toBe('20:00');
    expect(times.at(-1)).toBe('23:45');
  });
});

describe('tester: proposal diff', () => {
  const none = reservation({ id: 'n'.repeat(24), tableIds: [] });
  const same = reservation({ id: 's'.repeat(24), tableIds: ['t2', 't1'] });
  const moved = reservation({ id: 'm'.repeat(24), tableIds: ['t1'] });
  const fixed = reservation({ id: 'f'.repeat(24), tableIds: ['t10'], locked: true });

  it('nueva / cambia / igual (any order of ids) / fija, changes first', () => {
    const rows = proposalRows([none, same, moved, fixed], {
      assignments: [
        { reservationId: fixed.id, tableIds: ['t10'], reason: '', fixed: true },
        { reservationId: same.id, tableIds: ['t1', 't2'], reason: '', fixed: false },
        { reservationId: moved.id, tableIds: ['t2'], reason: '', fixed: false },
        { reservationId: none.id, tableIds: ['t1'], reason: '', fixed: false },
      ],
    });
    expect(rows.map((r) => [r.reservation.id[0], r.change])).toEqual([
      ['n', 'new'],
      ['m', 'change'],
      ['s', 'same'],
      ['f', 'fixed'],
    ]);
    expect(proposalChanges(rows)).toBe(2);
  });

  it('a table moved twice keeps its original spot as the ghost', () => {
    const ghosts = suggestionGhosts({
      moves: [
        {
          tableId: 't1',
          from: { x: 1, y: 1, rotation: 0 },
          to: { x: 2, y: 1, rotation: 0 },
          kind: 'relocate',
          reason: '',
        },
        {
          tableId: 't1',
          from: { x: 2, y: 1, rotation: 0 },
          to: { x: 3, y: 1, rotation: 90 },
          kind: 'join',
          reason: '',
        },
      ],
    });
    expect(ghosts).toEqual([{ tableId: 't1', x: 1, y: 1, rotation: 0 }]);
  });
});
