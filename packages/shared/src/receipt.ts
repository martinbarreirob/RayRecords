import type { Ticket } from './schemas/sales';
import { DEFAULT_VAT_RATE, vatBreakdown, vatSplit, type VatRow } from './vat';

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
}

export const EMPTY_SHOP: ReceiptShop = { logo: '', name: '', address: '', taxId: '', footer: '' };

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
}

/** "000042": the ticket number as it is printed, padded so the numbers line up and sort. */
export function ticketNumberLabel(number: number): string {
  return String(number).padStart(6, '0');
}

/** The receipt of a ticket: the shop's texts trimmed, each line with its own total. */
export function buildReceipt(ticket: Ticket, shop: ReceiptShop): Receipt {
  const lines = ticket.lines.map((line) => {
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
  });
  const vat = vatBreakdown(
    lines.map((line) => ({ rate: line.vatRate, grossCents: line.totalCents })),
  );
  const { customer } = ticket;
  return {
    shop: {
      logo: LOGO_PATTERN.test(shop.logo) ? shop.logo : '',
      name: shop.name.trim(),
      address: shop.address.trim(),
      taxId: shop.taxId.trim(),
      footer: shop.footer.trim(),
    },
    number: ticket.number,
    createdAt: ticket.createdAt,
    lines,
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
  };
}
