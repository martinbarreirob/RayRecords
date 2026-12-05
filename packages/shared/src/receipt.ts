import type { Ticket, TicketLine } from './schemas/sales';
import { DEFAULT_VAT_RATE, vatSplit, type VatRow } from './vat';
import {
  changeCents,
  ticketDueCents,
  ticketPayment,
  ticketVatRows,
  type PaymentMethod,
} from './cash';

/*
 * The receipt of a ticket, as data: what is printed, with no layout. Every way of printing (the
 * HTML of the browser today, ESC/POS bytes for a thermal printer later) draws from this one model.
 * No Zod here, so the web can import it without pulling Zod into its bundle.
 */

/** Who issues the receipt: every field is optional text and a blank one is not printed. */
export interface ReceiptShop {
  /** An image at the top (a data URL, already small and in grey tones); empty for none. */
  logo: string;
  /** The title: the name of the business. */
  name: string;
  address: string;
  taxId: string;
  /** A closing line ("Gracias por su compra"). */
  footer: string;
  /** Days after the sale during which a gift receipt is accepted for an exchange; 0 for no limit. */
  giftDays: number;
  /** A note of the gift receipt ("Cambios con este ticket"), in Markdown; blank is not printed. */
  giftNote: string;
  /** Days a voucher can be spent after it is issued; 0 for no limit. */
  voucherDays: number;
  /** A note of the voucher ("No canjeable por dinero"), in Markdown; blank is not printed. */
  voucherNote: string;
}

/** How long a voucher lasts until the shop sets its own period: about six months. */
export const DEFAULT_VOUCHER_DAYS = 180;

/** The longest a voucher can be set to last: five years. */
export const MAX_VOUCHER_DAYS = 1825;

/** How long the free texts of a receipt (address, footer, notes) can be, in Markdown. */
export const RECEIPT_TEXT_MAX = 1000;

/** The exchange period a shop starts with, until it sets its own. */
export const DEFAULT_GIFT_DAYS = 15;

/** The longest exchange period a gift receipt can be given: a year. */
export const MAX_GIFT_DAYS = 365;

export const EMPTY_SHOP: ReceiptShop = {
  logo: '',
  name: '',
  address: '',
  taxId: '',
  footer: '',
  giftDays: DEFAULT_GIFT_DAYS,
  giftNote: '',
  voucherDays: DEFAULT_VOUCHER_DAYS,
  voucherNote: '',
};

/** A logo is only ever an inline image: anything else is dropped before it reaches a page. */
export const LOGO_PATTERN = /^data:image\/(?:png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$/;

/**
 * What the server keeps of a logo: a PNG at most this many pixels on each side and this many bytes
 * (the web scales and re-encodes before sending; the server only refuses what goes past these).
 */
export const LOGO_MAX_PIXELS = 384;
export const LOGO_MAX_STORED_BYTES = 48 * 1024;

/** Paper widths of thermal rolls, in millimetres. */
export const PAPER_WIDTHS = [58, 80] as const;
export type PaperWidth = (typeof PAPER_WIDTHS)[number];

export interface ReceiptLine {
  name: string;
  /** The product's reference; empty when it has none. */
  sku: string;
  quantity: number;
  /** VAT included, like every amount of a line but `vatCents`. */
  unitPriceCents: number;
  /** The VAT rate, as a whole percentage. */
  vatRate: number;
  /** The VAT inside `totalCents`. */
  vatCents: number;
  totalCents: number;
}

/** Who the receipt is made out to, when the customer asked for an invoice. */
export interface ReceiptCustomer {
  name: string;
  taxId: string;
  address: string;
}

export interface Receipt {
  shop: ReceiptShop;
  number: number;
  /** The issue date: an ISO instant the printer formats in the app's time zone. */
  createdAt: string;
  lines: ReceiptLine[];
  /** What the customer gave back in an exchange (quantities positive, they are taken off); empty otherwise. */
  returns: ReceiptLine[];
  /** The ticket the returns come from; `null` when this is not an exchange. */
  exchangeOf: { number: number } | null;
  /** The lines' total and the returns' total, before the one is taken off the other. */
  newCents: number;
  returnedCents: number;
  /** Units over every line. */
  units: number;
  /** Base and VAT by rate, highest rate first; they add up to the total. */
  vat: VatRow[];
  /** The total before VAT. */
  baseCents: number;
  vatCents: number;
  totalCents: number;
  /** `null` on a plain receipt. */
  customer: ReceiptCustomer | null;
  /**
   * Set on the receipts of a ticket sold as a gift: its code and the last instant it is accepted for
   * an exchange (`null` when the shop sets no limit).
   */
  gift: { code: string; until: string | null } | null;
  /** The voucher an exchange left in the customer's favour; `null` otherwise. */
  voucherIssued: { code: string; amountCents: number; expiresAt: string | null } | null;
  /** The voucher that paid (part of) the sale and what it kept; `null` otherwise. */
  voucherPaid: { code: string; amountCents: number; balanceCents: number } | null;
  /** What was paid in the till: the total minus the voucher, never below zero. */
  dueCents: number;
  /**
   * How `dueCents` was paid, with what the customer handed over and the change when the cashier
   * worked it out; `null` when nothing was due or the ticket predates recorded payments.
   */
  payment: { method: PaymentMethod; givenCents: number | null; changeCents: number | null } | null;
}

export const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The end of a period of `days` that starts at `from` (a voucher's validity, a gift receipt's
 * exchange period). `null` for 0: no limit.
 */
export function expiryAfter(from: Date, days: number): Date | null {
  if (days <= 0) return null;
  return new Date(from.getTime() + days * DAY_MS);
}

/** "000042": the ticket number as it is printed, padded so the numbers line up and sort. */
export function ticketNumberLabel(number: number): string {
  return String(number).padStart(6, '0');
}

/**
 * The ticket number a search names exactly ("51", "#51" or "000051"), or null when it is not just a
 * number.
 */
export function exactTicketNumber(query: string): number | null {
  const match = /^#?\s*(\d{1,9})$/.exec(query.trim());
  if (!match) return null;
  const number = Number(match[1]);
  return number > 0 ? number : null;
}

/**
 * A gift (`RG`) or voucher (`VL`) code as it is stored, from however it was typed: upper case, and
 * the dash put back when it was left out ("vl7k3q9x" is `VL-7K3Q9X`).
 */
export function normalizeCode(text: string, prefix: 'RG' | 'VL'): string {
  const value = text
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  const body = value.startsWith(prefix) ? value.slice(prefix.length) : value;
  return `${prefix}-${body}`;
}

/** Units of a ticket line that have not been given back yet. */
export function unitsLeft(line: Pick<TicketLine, 'quantity' | 'returnedQuantity'>): number {
  return Math.max(0, line.quantity - (line.returnedQuantity ?? 0));
}

/**
 * Why a ticket cannot be voided, or `null` when it can: one already voided, one a cash close took
 * in (the close printed it), an exchange ticket, or one with units given back in an exchange.
 */
export function voidBlock(
  ticket: Pick<Ticket, 'voidedAt' | 'cashClose' | 'exchangeOf' | 'lines'>,
): string | null {
  if (ticket.voidedAt) return 'El ticket ya está anulado';
  if (ticket.cashClose !== undefined) {
    return `El ticket está en el cierre de caja n.º ${ticket.cashClose}: ya no se puede anular`;
  }
  if (ticket.exchangeOf) return 'Un ticket de cambio no se puede anular';
  if (ticket.lines.some((line) => (line.returnedQuantity ?? 0) > 0)) {
    return 'Ya se devolvió parte de este ticket en un cambio: no se puede anular';
  }
  return null;
}

/** Whether a voucher can pay: it has balance left and, unless the cashier accepts it, is in date. */
export function voucherState(
  voucher: { balanceCents: number; expiresAt: string | Date | null },
  now: number,
): 'ok' | 'expired' | 'spent' {
  if (voucher.balanceCents <= 0) return 'spent';
  if (voucher.expiresAt && new Date(voucher.expiresAt).getTime() < now) return 'expired';
  return 'ok';
}

function toReceiptLine(line: {
  name: string;
  sku?: string | undefined;
  quantity: number;
  unitPriceCents: number;
  vatRate?: number | undefined;
}): ReceiptLine {
  const totalCents = line.quantity * line.unitPriceCents;
  const vatRate = line.vatRate ?? DEFAULT_VAT_RATE;
  return {
    name: line.name.trim(),
    sku: line.sku?.trim() ?? '',
    quantity: line.quantity,
    unitPriceCents: line.unitPriceCents,
    vatRate,
    vatCents: vatSplit(totalCents, vatRate).vatCents,
    totalCents,
  };
}

/** The receipt of a ticket: the shop's texts trimmed, each line with its own total. */
export function buildReceipt(ticket: Ticket, shop: ReceiptShop): Receipt {
  const lines = ticket.lines.map(toReceiptLine);
  const returns = (ticket.returns ?? []).map(toReceiptLine);
  // A returned line weighs negative: the VAT of each rate is the new sales minus what came back.
  const vat = ticketVatRows(ticket);
  const { customer } = ticket;
  const dueCents = ticketDueCents(ticket);
  return {
    shop: {
      logo: LOGO_PATTERN.test(shop.logo) ? shop.logo : '',
      name: shop.name.trim(),
      address: shop.address.trim(),
      taxId: shop.taxId.trim(),
      footer: shop.footer.trim(),
      giftDays: shop.giftDays,
      giftNote: shop.giftNote.trim(),
      voucherDays: shop.voucherDays,
      voucherNote: shop.voucherNote.trim(),
    },
    number: ticket.number,
    createdAt: ticket.createdAt,
    lines,
    returns,
    exchangeOf: ticket.exchangeOf ? { number: ticket.exchangeOf.number } : null,
    newCents: lines.reduce((sum, line) => sum + line.totalCents, 0),
    returnedCents: returns.reduce((sum, line) => sum + line.totalCents, 0),
    units: lines.reduce((sum, line) => sum + line.quantity, 0),
    vat,
    baseCents: vat.reduce((sum, row) => sum + row.baseCents, 0),
    vatCents: vat.reduce((sum, row) => sum + row.vatCents, 0),
    totalCents: ticket.totalCents,
    customer: customer
      ? {
          name: customer.name.trim(),
          taxId: customer.taxId.trim(),
          address: customer.address.trim(),
        }
      : null,
    gift: ticket.giftCode
      ? {
          code: ticket.giftCode,
          until: expiryAfter(new Date(ticket.createdAt), shop.giftDays)?.toISOString() ?? null,
        }
      : null,
    voucherIssued: ticket.voucherIssued ?? null,
    voucherPaid: ticket.voucherPaid ?? null,
    dueCents,
    // A ticket made before payments were recorded prints no method: it would be a guess.
    payment:
      dueCents > 0 && ticket.payment
        ? {
            method: ticketPayment(ticket),
            givenCents: ticket.cashGivenCents ?? null,
            changeCents:
              ticket.cashGivenCents !== undefined
                ? changeCents(ticket.cashGivenCents, dueCents)
                : null,
          }
        : null,
  };
}
