import {
  DENOMINATIONS_CENTS,
  cashMovementTotals,
  expectedCashCents,
  needsDifferenceNote,
  type DenominationCount,
} from '@rayrecords/shared';
import { ObjectId } from 'mongodb';
import type { CashCloseDoc, CashMovementDoc, TicketDoc } from '../db/documents';
import { closeDoc, ticketTotals } from '../modules/cash/routes';

/** The float the sample shop leaves in the drawer every night. */
const FLOAT_CENTS = 150_00;

/** When the shop counts the drawer: after its last sale of the day (it closes at 20:00). */
const CLOSE_HOUR = 20;
const CLOSE_MINUTE = 35;

/** The largest note the drawer of a small shop holds; the count is broken down from it. */
const LARGEST_COUNTED_CENTS = 50_00;

/**
 * How far each close is from what the drawer should hold, in turn: most days it matches, some are
 * a few cents off, one is over and one is short enough to need its reason.
 */
const DIFFERENCES_CENTS = [0, 0, -40, 0, 0, 150, 0, 0, -520, 0, -20];
const SHORT_NOTE = 'Cambio mal dado a un cliente habitual; lo trae esta semana.';

/** Cash moved by hand on the day of a close, by the position of the close. */
const MOVEMENTS: {
  every: number;
  at: number;
  hour: number;
  movement: Pick<CashMovementDoc, 'type' | 'reason' | 'amountCents' | 'note'>;
}[] = [
  {
    every: 4,
    at: 1,
    hour: 12,
    movement: { type: 'out', reason: 'courier', amountCents: 12_50, note: 'Envío a un cliente' },
  },
  {
    every: 7,
    at: 3,
    hour: 11,
    movement: { type: 'out', reason: 'supplier', amountCents: 45_00, note: '' },
  },
  {
    every: 9,
    at: 5,
    hour: 10,
    movement: { type: 'in', reason: 'bank_change', amountCents: 50_00, note: 'Monedas' },
  },
  {
    every: 6,
    at: 4,
    hour: 17,
    movement: { type: 'out', reason: 'shop', amountCents: 6_80, note: 'Bolsas y celo' },
  },
];

/** The movement still open today, so the till of the demo has one to show. */
const OPEN_MOVEMENT: Pick<CashMovementDoc, 'type' | 'reason' | 'amountCents' | 'note'> = {
  type: 'out',
  reason: 'courier',
  amountCents: 8_90,
  note: 'Correos',
};

export interface SeededCash {
  closes: CashCloseDoc[];
  /** Those of the closes and the one still open. */
  movements: CashMovementDoc[];
}

/** The local day a moment falls on, as the sales were generated (the machine's time). */
function dayOf(date: Date): string {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

/** A moment of the day of `date`, at `hour:minute`. */
function at(date: Date, hour: number, minute: number): Date {
  const time = new Date(date);
  time.setHours(hour, minute, 0, 0);
  return time;
}

/** An amount as the notes and coins that make it up, from 50 € down. */
export function breakDown(cents: number): DenominationCount[] {
  const counts: DenominationCount[] = [];
  let rest = Math.max(0, cents);
  for (const valueCents of DENOMINATIONS_CENTS) {
    if (valueCents > LARGEST_COUNTED_CENTS) continue;
    const quantity = Math.floor(rest / valueCents);
    if (quantity > 0) counts.push({ valueCents, quantity });
    rest -= quantity * valueCents;
  }
  return counts;
}

/**
 * The till of the sample shop: one close per past day with sales, each taking in the tickets of
 * its day (they get their `cashClose`, so `tickets` is changed) and the cash moved by hand that
 * day. Today's tickets stay open, with one movement, so there is a till to close. Nothing here is
 * random: the closes follow from the tickets, and the differences and movements from the position
 * of each close.
 */
export function buildCash(tickets: TicketDoc[], now: Date): SeededCash {
  const today = dayOf(now);
  const days = new Map<string, TicketDoc[]>();
  for (const ticket of [...tickets].sort((a, b) => a.number - b.number)) {
    const day = dayOf(ticket.createdAt);
    if (day === today) continue;
    const list = days.get(day);
    if (list) list.push(ticket);
    else days.set(day, [ticket]);
  }

  const closes: CashCloseDoc[] = [];
  const movements: CashMovementDoc[] = [];
  let openingCents = FLOAT_CENTS;
  let since: Date | null = null;

  [...days.values()].forEach((dayTickets, index) => {
    const number = index + 1;
    const first = dayTickets[0]!;
    const createdAt = at(first.createdAt, CLOSE_HOUR, CLOSE_MINUTE + (index % 20));

    const dayMovements: CashMovementDoc[] = MOVEMENTS.filter(
      ({ every, at: position }) => index % every === position % every,
    ).map(({ hour, movement }) => ({
      _id: new ObjectId(),
      ...movement,
      cashClose: number,
      createdAt: at(first.createdAt, hour, 10),
    }));
    movements.push(...dayMovements);

    for (const ticket of dayTickets) ticket.cashClose = number;
    const totals = ticketTotals(dayTickets);
    const moved = cashMovementTotals(dayMovements);
    // The drawer is counted this far from what it should hold; the close works out the rest.
    const expectedCents = expectedCashCents(openingCents, totals.cashCents, moved);
    const countedCents = Math.max(
      0,
      expectedCents + DIFFERENCES_CENTS[index % DIFFERENCES_CENTS.length]!,
    );
    const keptCents = Math.min(FLOAT_CENTS, countedCents);
    const { doc } = closeDoc({
      number,
      since,
      totals,
      movements: moved,
      openingCents,
      counts: breakDown(countedCents),
      keptCents,
      note: needsDifferenceNote(countedCents - expectedCents) ? SHORT_NOTE : '',
      createdAt,
    });
    closes.push(doc);
    openingCents = keptCents;
    since = createdAt;
  });

  // Still open: taken out a while ago, never after now nor before today's first minute.
  const anHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  movements.push({
    _id: new ObjectId(),
    ...OPEN_MOVEMENT,
    createdAt: dayOf(anHourAgo) === today ? anHourAgo : now,
  });

  return { closes, movements };
}
