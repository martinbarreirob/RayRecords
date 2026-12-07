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

/** How many closes the demo has, and how many of the last tickets stay open after them. */
const CLOSES = 3;
export const OPEN_TICKETS = 30;

/** The largest note the drawer of a small shop holds; the count is broken down from it. */
const LARGEST_COUNTED_CENTS = 50_00;

type SeedMovement = Pick<CashMovementDoc, 'type' | 'reason' | 'amountCents' | 'note'>;

/**
 * Each close in turn: how far its count is from what the drawer should hold (one matches, one is
 * over, one is short enough to need its reason) and the cash moved by hand while it was open.
 */
const PLAN: { differenceCents: number; movements: SeedMovement[] }[] = [
  {
    differenceCents: 0,
    movements: [
      { type: 'out', reason: 'courier', amountCents: 12_50, note: 'Envío a un cliente' },
      { type: 'in', reason: 'bank_change', amountCents: 50_00, note: 'Monedas' },
    ],
  },
  {
    differenceCents: 150,
    movements: [{ type: 'out', reason: 'supplier', amountCents: 45_00, note: '' }],
  },
  {
    differenceCents: -520,
    movements: [{ type: 'out', reason: 'shop', amountCents: 6_80, note: 'Bolsas y celo' }],
  },
];
const SHORT_NOTE = 'Cambio mal dado a un cliente habitual; lo trae esta semana.';

/** The movement still open today, so the till of the demo has one to show. */
const OPEN_MOVEMENT: SeedMovement = {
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

/** The moment halfway between two others. */
function between(a: Date, b: Date): Date {
  return new Date(Math.floor((a.getTime() + b.getTime()) / 2));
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
 * The till of the sample shop: the tickets in order, but for the last `OPEN_TICKETS`, split into
 * `CLOSES` closes of about the same size (each taking in its tickets, which get their
 * `cashClose`, so `tickets` is changed, and its share of cash moved by hand). The days do not
 * matter: a close lands between its last ticket and the next one. The last tickets stay open, with
 * one movement, so the demo always has a full till to close. Nothing here is random: the closes
 * follow from the tickets, and the differences and movements from the plan.
 */
export function buildCash(tickets: TicketDoc[], now: Date): SeededCash {
  const ordered = [...tickets].sort((a, b) => a.number - b.number);
  const closed = ordered.slice(0, Math.max(0, ordered.length - OPEN_TICKETS));
  const size = Math.ceil(closed.length / CLOSES);

  const closes: CashCloseDoc[] = [];
  const movements: CashMovementDoc[] = [];
  let openingCents = FLOAT_CENTS;
  let since: Date | null = null;

  for (let index = 0; index * size < closed.length; index++) {
    const own = closed.slice(index * size, (index + 1) * size);
    const number = index + 1;
    const first = own[0]!;
    const last = own.at(-1)!;
    // `closed` starts `ordered`: the ticket after this close's last one.
    const next = ordered[index * size + own.length];
    const createdAt = next ? between(last.createdAt, next.createdAt) : now;
    const plan = PLAN[index % PLAN.length]!;

    const ownMovements: CashMovementDoc[] = plan.movements.map((movement, position) => ({
      _id: new ObjectId(),
      ...movement,
      cashClose: number,
      // Halfway through the tickets of the close, a minute apart.
      createdAt: new Date(between(first.createdAt, last.createdAt).getTime() + position * 60_000),
    }));
    movements.push(...ownMovements);

    for (const ticket of own) ticket.cashClose = number;
    const totals = ticketTotals(own);
    const moved = cashMovementTotals(ownMovements);
    // The drawer is counted this far from what it should hold; the close works out the rest.
    const expectedCents = expectedCashCents(openingCents, totals.cashCents, moved);
    const countedCents = Math.max(0, expectedCents + plan.differenceCents);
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
  }

  // Still open: taken out a while ago, after the last close and never after now.
  const anHourAgo = new Date(now.getTime() - 60 * 60 * 1000);
  movements.push({
    _id: new ObjectId(),
    ...OPEN_MOVEMENT,
    createdAt: since && anHourAgo <= since ? now : anHourAgo,
  });

  return { closes, movements };
}
