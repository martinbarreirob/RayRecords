import {
  SMALLEST_NOTE_CENTS,
  countedCents,
  salesCents,
  ticketNumberLabel,
  type CashClose,
  type PaperWidth,
  type ReceiptShop,
} from '@rayrecords/shared';
import { denominationLabel } from '../format';
import {
  DEFAULT_RECEIPT_TEXT,
  rollStyles,
  sumsRow as row,
  type ReceiptFormat,
  type ReceiptText,
} from './receipt-html';
import { escapeHtml } from './receipt-markdown';

/** The title of a close on paper: the end-of-day report shops call «Z». */
const CASH_CLOSE_TITLE = 'Cierre de caja (Z)';

/**
 * A difference with its sign: "+1,20 €", "−0,50 €", or the amount alone when it is zero. The
 * screens use `formatSignedCents`; the paper takes the printer's own money formatter.
 */
export function signedMoney(cents: number, money: (cents: number) => string): string {
  if (cents === 0) return money(0);
  return `${cents > 0 ? '+' : '−'}${money(Math.abs(cents))}`;
}

/**
 * The report of a cash close as a standalone HTML page for the receipt roll: who issues it, the
 * period and its tickets, what was sold and how it was paid, exchanges and vouchers, the VAT by
 * rate, and the count of the drawer against what it should hold. Every text from the user is
 * escaped; nothing depends on the app's styles.
 */
export function cashCloseHtml(
  close: CashClose,
  shop: Pick<ReceiptShop, 'name' | 'taxId'>,
  width: PaperWidth,
  format: ReceiptFormat,
  text: ReceiptText = DEFAULT_RECEIPT_TEXT,
): string {
  const money = (cents: number) => escapeHtml(format.money(cents));
  const { totals } = close;
  const range =
    totals.firstNumber !== null && totals.lastNumber !== null
      ? `${ticketNumberLabel(totals.firstNumber)} – ${ticketNumberLabel(totals.lastNumber)}`
      : 'ninguno';
  const vat = totals.vat
    .map(
      (r) =>
        `\n    <tr><td>${r.rate} %</td><td>${money(r.baseCents)}</td><td>${money(r.vatCents)}</td></tr>`,
    )
    .join('');
  const counts = close.counts
    .map((c) =>
      row(
        `${c.quantity} × ${escapeHtml(denominationLabel(c.valueCents))}`,
        money(c.quantity * c.valueCents),
      ),
    )
    .join('');
  const notes = countedCents(close.counts.filter((c) => c.valueCents >= SMALLEST_NOTE_CENTS));

  // What compensation vouchers paid: given away, not sold, so apart and only when there was some.
  const compensationCents = totals.compensationCents ?? 0;
  const compensationRow = compensationCents
    ? `
${row('Compensaciones (no son ventas)', money(compensationCents))}`
    : '';

  // Cash put in or taken out by hand: a row each, only when there was some.
  const moved = close.movements;
  const movementRows =
    (moved.inCents
      ? `
${row('Entradas de caja', `+${money(moved.inCents)}`)}`
      : '') +
    (moved.outCents
      ? `
${row('Salidas de caja', `−${money(moved.outCents)}`)}`
      : '');

  return `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<title>${CASH_CLOSE_TITLE} n.º ${close.number}</title>
<style>${rollStyles(width, text)}
  .sub { text-transform: uppercase; }
  .sums { gap: 2mm; }
  .sums.strong { font-weight: bold; }
  .sums.rule { margin-top: 1mm; padding-top: 1mm; border-top: 1px dashed #000; }
  .sums.big { font-size: 15px; font-weight: bold; }
  .note { margin: 3mm 0 0; overflow-wrap: anywhere; }
</style>
</head>
<body>
<header>${shop.name.trim() ? `<h1>${escapeHtml(shop.name.trim())}</h1>` : ''}${
    shop.taxId.trim() ? `<p>NIF ${escapeHtml(shop.taxId.trim())}</p>` : ''
  }</header>
<div class="meta">
  <p class="kind">${CASH_CLOSE_TITLE}</p>
  <p>N.º ${ticketNumberLabel(close.number)}</p>
  <p>Fecha: ${escapeHtml(format.date(close.createdAt))}</p>
  <p>Desde: ${close.since ? escapeHtml(format.date(close.since)) : 'el primer ticket'}</p>
  <p>Tickets: ${totals.tickets} (${range})</p>
</div>
<p class="sub">Ventas</p>
${row('Efectivo', money(totals.cashCents))}
${row('Tarjeta', money(totals.cardCents))}
${row('Pagado con vales', money(totals.voucherPaidCents))}
${row('Total ventas', money(salesCents(totals)), 'strong rule')}${compensationRow}
<p class="sub">Cambios y vales</p>
${row(`Cambios (${totals.exchanges})`, `−${money(totals.returnedCents)}`)}
${row(`Vales emitidos (${totals.vouchersIssued})`, money(totals.vouchersIssuedCents))}
<p class="sub">IVA</p>
<table>
  <thead><tr><th scope="col">IVA</th><th scope="col">Base</th><th scope="col">Cuota</th></tr></thead>
  <tbody>${vat}
  </tbody>
</table>${
    totals.compensationCents
      ? '\n<p class="note">El IVA incluye lo pagado con vales de compensación.</p>'
      : ''
  }
<p class="sub">Arqueo</p>
${row('Fondo inicial', money(close.openingCents))}
${row('Efectivo cobrado', money(totals.cashCents))}${movementRows}
${row('Esperado en caja', money(close.expectedCents), 'strong rule')}
${counts}
${row('Billetes', money(notes))}
${row('Monedas', money(close.countedCents - notes))}
${row('Contado', money(close.countedCents), 'strong rule')}
${row('Descuadre', escapeHtml(signedMoney(close.differenceCents, format.money)), 'big')}
${row('Se deja en caja', money(close.keptCents), 'rule')}
${row('Retirado', money(close.withdrawnCents))}
${close.note ? `<p class="note">${escapeHtml(close.note)}</p>` : ''}
</body>
</html>`;
}
