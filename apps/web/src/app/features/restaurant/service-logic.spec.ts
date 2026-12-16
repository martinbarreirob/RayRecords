import { describe, expect, it } from 'vitest';
import type { AssignStatsDto } from '@rayrecords/shared';
import {
  compareLabels,
  hourTicks,
  initialTime,
  proposalChanges,
  proposalRows,
  sliderTimes,
  statLines,
  suggestionGhosts,
  tableNotesAt,
  tableStatesAt,
  timePosition,
  timelineRows,
  unseatedRows,
} from './service-logic';
import { planData, reservation, table } from './restaurant-testing';

const cena = { start: '20:00', end: '23:59' };

describe('table states at a moment', () => {
  const plan = planData();
  const book = [
    reservation({
      name: 'Ana López',
      time: '21:00',
      durationMinutes: 90,
      status: 'seated',
      tableIds: ['t1'],
      partySize: 4,
    }),
    reservation({
      name: 'Luis',
      time: '21:30',
      durationMinutes: 90,
      status: 'confirmed',
      tableIds: ['t2'],
      partySize: 2,
    }),
    reservation({
      name: 'Eva',
      time: '21:00',
      durationMinutes: 90,
      status: 'cancelled',
      tableIds: ['t3'],
    }),
  ];

  it('free, reserved ahead, seated and releasing', () => {
    expect(tableStatesAt(plan, book, '20:00')).toEqual({ t1: 'free', t2: 'free', t3: 'free' });
    // Half an hour before Ana arrives her table shows reserved.
    expect(tableStatesAt(plan, book, '20:30')['t1']).toBe('reserved');
    expect(tableStatesAt(plan, book, '21:15')).toEqual({
      t1: 'seated',
      t2: 'reserved',
      t3: 'free',
    });
    // Luis is due and not seated: still reserved.
    expect(tableStatesAt(plan, book, '22:00')['t2']).toBe('reserved');
    expect(tableStatesAt(plan, book, '22:15')['t1']).toBe('releasing');
    // Ana is still seated past her planned end: the table is not free until she is finished.
    expect(tableStatesAt(plan, book, '22:30')['t1']).toBe('releasing');
    // Luis has not arrived and his time is over: his table frees.
    expect(tableStatesAt(plan, book, '23:00')['t2']).toBe('free');
  });

  it('shows the party on its table', () => {
    expect(tableNotesAt(book, '21:15')).toEqual({ t1: 'Ana · 4', t2: 'Luis · 2' });
  });

  it('the party at the table wins over the next one', () => {
    const turn = [
      reservation({
        time: '20:00',
        durationMinutes: 120,
        status: 'seated',
        tableIds: ['t1'],
        name: 'Primero',
      }),
      reservation({ time: '22:00', status: 'confirmed', tableIds: ['t1'], name: 'Segundo' }),
    ];
    expect(tableNotesAt(turn, '21:45')['t1']).toBe('Primero · 4');
  });
});

describe('timeline', () => {
  it('one row per table in natural label order, bars in percent of the service', () => {
    const plan = planData({ tables: [table('t10', 1, 1), table('t2', 3, 3), table('t1', 5, 5)] });
    const rows = timelineRows(
      plan,
      [
        reservation({
          id: 'r1',
          time: '20:00',
          durationMinutes: 120,
          tableIds: ['t2', 't10'],
          name: 'Grupo',
          partySize: 8,
        }),
        reservation({
          id: 'r2',
          time: '23:00',
          durationMinutes: 120,
          tableIds: ['t1'],
          status: 'finished',
        }),
        reservation({ id: 'r3', time: '21:00', tableIds: ['t1'], status: 'no_show' }),
      ],
      { start: '20:00', end: '24:00'.replace('24:00', '23:59') },
    );
    expect(rows.map((r) => r.table.label)).toEqual(['1', '2', '10']);
    const group = rows[1]!.bars[0]!;
    expect(group.left).toBe(0);
    expect(group.width).toBeCloseTo((120 / 239) * 100);
    expect(group.joined).toBe('2+10');
    expect(rows[2]!.bars[0]!.reservationId).toBe('r1');
    // Clipped to the end of the service; no-shows are not drawn.
    expect(rows[0]!.bars).toHaveLength(1);
    expect(rows[0]!.bars[0]!.left + rows[0]!.bars[0]!.width).toBeCloseTo(100);
    expect(compareLabels('B', 'a')).toBeGreaterThan(0);
  });

  it('hour ticks and the position of a time', () => {
    expect(hourTicks({ start: '13:00', end: '16:30' }).map((t) => t.label)).toEqual([
      '13:00',
      '14:00',
      '15:00',
      '16:00',
    ]);
    expect(timePosition('14:45', { start: '13:00', end: '16:30' })).toBe(50);
    expect(timePosition('10:00', cena)).toBe(0);
  });

  it('slider times every 15 minutes and where it starts', () => {
    const times = sliderTimes({ start: '13:00', end: '14:00' });
    expect(times).toEqual(['13:00', '13:15', '13:30', '13:45', '14:00']);
    expect(initialTime(cena, '21:07', true)).toBe('21:00');
    expect(initialTime(cena, '21:07', false)).toBe('20:00');
    expect(initialTime(cena, '10:00', true)).toBe('20:00');
  });
});

describe('proposal diff', () => {
  const book = [
    reservation({ id: 'a', time: '21:00', tableIds: [] }),
    reservation({ id: 'b', time: '20:30', tableIds: ['t1'] }),
    reservation({ id: 'c', time: '20:00', tableIds: ['t2'] }),
    reservation({ id: 'd', time: '20:00', tableIds: ['t3'], locked: true }),
  ];

  it('marks new, changed, same and fixed, changes first', () => {
    const rows = proposalRows(book, {
      assignments: [
        { reservationId: 'c', tableIds: ['t2'], reason: 'Igual', fixed: false },
        { reservationId: 'd', tableIds: ['t3'], reason: 'Fijada', fixed: true },
        { reservationId: 'b', tableIds: ['t2', 't1'], reason: 'Junta', fixed: false },
        { reservationId: 'a', tableIds: ['t1'], reason: 'Encaja', fixed: false },
        { reservationId: 'gone', tableIds: ['t1'], reason: '', fixed: false },
      ],
    });
    expect(rows.map((r) => [r.reservation.id, r.change])).toEqual([
      ['a', 'new'],
      ['b', 'change'],
      ['c', 'same'],
      ['d', 'fixed'],
    ]);
    expect(proposalChanges(rows)).toBe(2);
    // The same tables in another order are not a change.
    expect(
      proposalRows([reservation({ id: 'x', tableIds: ['t1', 't2'] })], {
        assignments: [{ reservationId: 'x', tableIds: ['t2', 't1'], reason: '', fixed: false }],
      })[0]!.change,
    ).toBe('same');
  });
});

describe('layout suggestion', () => {
  it('ghosts each moved table where it stands now (its first position)', () => {
    const moves = [
      {
        tableId: 't7',
        from: { x: 1, y: 1, rotation: 0 },
        to: { x: 2, y: 1, rotation: 0 },
        kind: 'join' as const,
        reason: '',
      },
      {
        tableId: 't7',
        from: { x: 2, y: 1, rotation: 0 },
        to: { x: 3, y: 1, rotation: 90 },
        kind: 'relocate' as const,
        reason: '',
      },
    ];
    expect(suggestionGhosts({ moves })).toEqual([{ tableId: 't7', x: 1, y: 1, rotation: 0 }]);
  });

  it('compares the figures and says which way is better', () => {
    const before: AssignStatsDto = {
      coversSeated: 20,
      coversTotal: 30,
      seatsWastedAvg: 1.25,
      tablesUsed: 8,
      peakOccupancy: 0.5,
    };
    const after: AssignStatsDto = {
      coversSeated: 30,
      coversTotal: 30,
      seatsWastedAvg: 1.5,
      tablesUsed: 9,
      peakOccupancy: 0.75,
    };
    const lines = statLines(before, after);
    expect(lines[0]).toEqual({
      label: 'Comensales sentados',
      before: '20 de 30',
      after: '30 de 30',
      trend: 'better',
    });
    expect(lines[1]).toMatchObject({ before: '1,3', after: '1,5', trend: 'worse' });
    expect(lines[3]).toMatchObject({ before: '50 %', after: '75 %', trend: 'better' });
    expect(statLines(before, before).every((l) => l.trend === 'same')).toBe(true);
  });
});

describe('reservations left without a table', () => {
  const planned = reservation({ id: 'p', name: 'Marta', time: '21:30', tableIds: ['t3'] });
  const locked = reservation({
    id: 'l',
    name: 'Fija',
    time: '21:00',
    tableIds: ['t2'],
    locked: true,
  });
  const none = reservation({ id: 'n', name: 'Nadie', time: '20:00', tableIds: [] });
  const unseated = ['p', 'l', 'n'].map((id) => ({
    reservationId: id,
    reason: 'No cabe',
    alternatives: [],
  }));

  it('applying takes the tables of the unlocked ones: a «pierde la mesa» change', () => {
    const rows = proposalRows([planned, locked, none], { assignments: [], unseated });
    expect(rows.map((r) => [r.reservation.id, r.change, r.before, r.after])).toEqual([
      ['p', 'lose', ['t3'], []],
    ]);
    expect(proposalChanges(rows)).toBe(1);
  });

  it('names each one, in time order, with what it would lose', () => {
    const rows = unseatedRows([planned, locked, none], {
      unseated: [...unseated, { reservationId: 'gone', reason: 'x', alternatives: [] }],
    });
    expect(rows.map((r) => [r.reservation?.name ?? null, r.loses])).toEqual([
      [null, []],
      ['Nadie', []],
      ['Fija', []],
      ['Marta', ['t3']],
    ]);
  });
});
