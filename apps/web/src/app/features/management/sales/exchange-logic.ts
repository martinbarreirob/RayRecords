import {
  DAY_MS,
  DEFAULT_TIME_ZONE,
  exactTicketNumber,
  expiryAfter,
  normalizeCode,
  todayIn,
  type Ticket,
} from '@rayrecords/shared';

/*
 * The pure part of an exchange in Ventas: how a ticket is looked up, what is left to return of it
 * and what the customer pays or is owed once the returns are taken off the new cart.
 */

/** What the cashier typed to find the ticket: its number, or the code printed on a gift copy. */
export type Lookup = { number: number } | { giftCode: string };

/**
 * "12" and "#12" are a ticket number; anything with letters is a gift code, with or without the
 * "RG-" and the dash ("7k3q9x", "rg7k3q9x" and "RG-7K3Q9X" are the same). Nothing typed is no lookup.
 */
export function parseLookup(text: string): Lookup | null {
  if (/^#?\s*\d+$/.test(text.trim())) {
    const number = exactTicketNumber(text);
    return number === null ? null : { number };
  }
  const giftCode = normalizeCode(text, 'RG');
  return giftCode.length > 'RG-'.length ? { giftCode } : null;
}

/** Whole days between the sale and `now` (0 on the day itself). */
export function ticketAgeDays(ticket: Pick<Ticket, 'createdAt'>, now: number): number {
  return Math.max(0, Math.floor((now - Date.parse(ticket.createdAt)) / DAY_MS));
}

/**
 * Past the exchange period: only a warning, the cashier decides (a special case, a good customer).
 * With no period (0 days) nothing is ever late.
 */
export function isPastPeriod(
  ticket: Pick<Ticket, 'createdAt'>,
  periodDays: number,
  now: number,
): boolean {
  // The same deadline the gift receipt prints ("Cambios hasta el …"): late from the day after it.
  const until = expiryAfter(new Date(ticket.createdAt), periodDays);
  return !!until && todayIn(DEFAULT_TIME_ZONE, new Date(now)) > todayIn(DEFAULT_TIME_ZONE, until);
}

/** A line chosen to be given back. */
export interface ReturnPick {
  productId: string;
  name: string;
  quantity: number;
  /** What the customer paid per unit: the value the units are given back at. */
  unitPriceCents: number;
  /** The units go back on the shelf; false for a defective one. */
  restock: boolean;
}

/** The returns of one ticket, waiting in the cart for the new products. */
export interface ExchangeDraft {
  ticketId: string;
  ticketNumber: number;
  returns: ReturnPick[];
}

export function returnedCents(returns: readonly ReturnPick[]): number {
  return returns.reduce((sum, pick) => sum + pick.quantity * pick.unitPriceCents, 0);
}

/**
 * What is left once the returns are taken off the new products: the customer pays `payCents`, or
 * the returns are worth more and `owedCents` is left in their favour, which is given as a voucher
 * (never as money).
 */
export function exchangeBalance(
  newCents: number,
  returned: number,
): { payCents: number; owedCents: number } {
  return {
    payCents: Math.max(0, newCents - returned),
    owedCents: Math.max(0, returned - newCents),
  };
}
