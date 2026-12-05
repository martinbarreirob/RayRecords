import {
  CashCloseSchema,
  CashClosesQuerySchema,
  CashExportPreviewSchema,
  CashExportQuerySchema,
  CashMovementSchema,
  CreateCashCloseSchema,
  CreateCashMovementSchema,
  CurrentCashSchema,
  DEFAULT_TIME_ZONE,
  ObjectIdString,
  cashExportCsv,
  cashExportFileName,
  cashMovementTotals,
  cashTotals,
  closeFigures,
  countedCents,
  expectedCashCents,
  type CashClose,
  type CashMovement,
  type CashMovementTotals,
  type CashTotals,
  type CloseFigures,
  type DenominationCount,
} from '@rayrecords/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { ObjectId, type Filter } from 'mongodb';
import { z } from 'zod';
import type { CashCloseDoc, CashMovementDoc, TicketDoc } from '../../db/documents';
import { ApiError } from '../../http/errors';
import { dayRange, insertNumbered } from '../../http/mongo';
import { PREVIEW_ROWS, exportStats, exportTable, type ExportTicket } from './export';

/** The fields of a stored ticket the till adds up (`cashTotals`) and the close that took it in. */
const TOTALS_PROJECTION = {
  number: 1,
  'lines.quantity': 1,
  'lines.unitPriceCents': 1,
  'lines.vatRate': 1,
  'returns.quantity': 1,
  'returns.unitPriceCents': 1,
  'returns.vatRate': 1,
  totalCents: 1,
  payment: 1,
  'voucherPaid.amountCents': 1,
  'voucherPaid.compensation': 1,
  'voucherIssued.amountCents': 1,
  exchangeOf: 1,
  cashClose: 1,
  createdAt: 1,
} as const;

/** A stored ticket as `TOTALS_PROJECTION` reads it (a whole `TicketDoc` is one too). */
export type TotalsTicketDoc = Omit<ExportTicket, 'createdAt'> &
  Pick<TicketDoc, '_id' | 'createdAt'>;

function forTotals(doc: TotalsTicketDoc): ExportTicket {
  return { ...doc, createdAt: doc.createdAt.toISOString() };
}

/** What stored tickets add up to. */
export function ticketTotals(docs: readonly TotalsTicketDoc[]): CashTotals {
  return cashTotals(docs.map(forTotals));
}

/**
 * A close as it is stored: the totals of its tickets and movements, the float it started from,
 * the count and what stays, with the figures `closeFigures` works out (the caller checks them).
 */
export function closeDoc(input: {
  number: number;
  since: Date | null;
  totals: CashTotals;
  movements: CashMovementTotals;
  openingCents: number;
  counts: DenominationCount[];
  keptCents: number;
  note: string;
  createdAt: Date;
}): { doc: CashCloseDoc; figures: CloseFigures } {
  const { totals, movements, openingCents, counts, keptCents } = input;
  const expectedCents = expectedCashCents(openingCents, totals.cashCents, movements);
  const counted = countedCents(counts);
  const figures = closeFigures({ expectedCents, countedCents: counted, keptCents });
  return {
    figures,
    doc: {
      _id: new ObjectId(),
      number: input.number,
      since: input.since,
      totals: totalsDoc(totals),
      openingCents,
      movements,
      expectedCents,
      counts,
      countedCents: counted,
      differenceCents: figures.differenceCents,
      keptCents,
      withdrawnCents: figures.withdrawnCents,
      note: input.note,
      createdAt: input.createdAt,
    },
  };
}

function toCashClose(doc: CashCloseDoc): CashClose {
  return {
    id: doc._id.toHexString(),
    number: doc.number,
    since: doc.since?.toISOString() ?? null,
    totals: {
      ...doc.totals,
      firstAt: doc.totals.firstAt?.toISOString() ?? null,
      lastAt: doc.totals.lastAt?.toISOString() ?? null,
    },
    openingCents: doc.openingCents,
    movements: doc.movements,
    expectedCents: doc.expectedCents,
    counts: doc.counts,
    countedCents: doc.countedCents,
    differenceCents: doc.differenceCents,
    keptCents: doc.keptCents,
    withdrawnCents: doc.withdrawnCents,
    note: doc.note,
    createdAt: doc.createdAt.toISOString(),
  };
}

function toCashMovement(doc: CashMovementDoc): CashMovement {
  return {
    id: doc._id.toHexString(),
    type: doc.type,
    reason: doc.reason,
    amountCents: doc.amountCents,
    note: doc.note,
    ...(doc.cashClose !== undefined && { cashClose: doc.cashClose }),
    createdAt: doc.createdAt.toISOString(),
  };
}

function totalsDoc(totals: CashTotals): CashCloseDoc['totals'] {
  return {
    ...totals,
    firstAt: totals.firstAt ? new Date(totals.firstAt) : null,
    lastAt: totals.lastAt ? new Date(totals.lastAt) : null,
  };
}

/**
 * The till. There is no opening: it is always open, and a close takes in every ticket and every
 * cash movement made since the previous one. The float it starts from is what the previous close
 * left in the drawer.
 */
export const cashRoutes: FastifyPluginAsyncZod = async (app) => {
  const c = app.data;

  const openTickets = () =>
    c.tickets
      .find<TotalsTicketDoc>(
        // A voided ticket never enters a close.
        { cashClose: { $exists: false }, voidedAt: { $exists: false } },
        { projection: TOTALS_PROJECTION },
      )
      .toArray();
  const openMovements = () =>
    c.cashMovements
      .find({ cashClose: { $exists: false } })
      .sort({ createdAt: 1 })
      .toArray();
  const lastClose = () => c.cashCloses.findOne({}, { sort: { number: -1 } });

  /** What the tickets and movements since the last close add up to, and the float it left. */
  app.get('/cash/current', { schema: { response: { 200: CurrentCashSchema } } }, async () => {
    const [tickets, movements, last] = await Promise.all([
      openTickets(),
      openMovements(),
      lastClose(),
    ]);
    const totals = ticketTotals(tickets);
    const moved = cashMovementTotals(movements);
    const openingCents = last?.keptCents ?? 0;
    return {
      totals,
      openingCents,
      movements: moved,
      expectedCents: expectedCashCents(openingCents, totals.cashCents, moved),
      lastClose: last ? { number: last.number, createdAt: last.createdAt.toISOString() } : null,
    };
  });

  /** The cash movements still open (oldest first), or those a close took in with `close`. */
  app.get(
    '/cash-movements',
    {
      schema: {
        querystring: z.object({ close: z.coerce.number().int().positive().optional() }),
        response: { 200: z.array(CashMovementSchema) },
      },
    },
    async (request) => {
      const { close } = request.query;
      const docs =
        close === undefined
          ? await openMovements()
          : await c.cashMovements.find({ cashClose: close }).sort({ createdAt: 1 }).toArray();
      return docs.map(toCashMovement);
    },
  );

  app.post(
    '/cash-movements',
    { schema: { body: CreateCashMovementSchema, response: { 201: CashMovementSchema } } },
    async (request, reply) => {
      const { type, reason, amountCents, note } = request.body;
      const doc: CashMovementDoc = {
        _id: new ObjectId(),
        type,
        reason,
        amountCents,
        note: note ?? '',
        createdAt: new Date(),
      };
      await c.cashMovements.insertOne(doc);
      return reply.status(201).send(toCashMovement(doc));
    },
  );

  /** Only while the till is open: once a close took a movement in, it stays. */
  app.delete(
    '/cash-movements/:id',
    { schema: { params: z.object({ id: ObjectIdString }), response: { 204: z.null() } } },
    async (request, reply) => {
      const _id = new ObjectId(request.params.id);
      const result = await c.cashMovements.deleteOne({ _id, cashClose: { $exists: false } });
      if (result.deletedCount === 0) {
        const existing = await c.cashMovements.findOne({ _id });
        if (!existing) throw new ApiError(404, 'not_found', 'El movimiento no existe');
        throw new ApiError(
          409,
          'conflict',
          `El movimiento está en el cierre de caja n.º ${existing.cashClose}: ya no se puede quitar`,
        );
      }
      return reply.status(204).send(null);
    },
  );

  /**
   * The closes, newest first: `limit` of them, those numbered below `before` for the next page,
   * and only those made between the days `from` and `to` when given.
   */
  app.get(
    '/cash-closes',
    {
      schema: {
        querystring: CashClosesQuerySchema,
        response: { 200: z.array(CashCloseSchema) },
      },
    },
    async (request) => {
      const { limit, before, from, to } = request.query;
      const createdAt = dayRange(from, to);
      const filter: Filter<CashCloseDoc> = {
        ...(before !== undefined && { number: { $lt: before } }),
        ...(createdAt && { createdAt }),
      };
      // By date when a range is given (its index), by number for a page: the same order.
      const docs = await c.cashCloses
        .find(filter)
        .sort(createdAt ? { createdAt: -1 } : { number: -1 })
        .limit(limit)
        .toArray();
      return docs.map(toCashClose);
    },
  );

  /**
   * The closes of the days asked for, oldest first, and their tickets with what they add up to
   * (only the fields the till adds up; none when `withTickets` is false).
   */
  const exportData = async (from: string, to: string, withTickets: boolean) => {
    const createdAt = dayRange(from, to)!;
    const [closes, tickets] = await Promise.all([
      c.cashCloses.find({ createdAt }).sort({ createdAt: 1 }).toArray(),
      withTickets
        ? c.tickets
            .find<TotalsTicketDoc>(
              { createdAt, voidedAt: { $exists: false } },
              { projection: TOTALS_PROJECTION },
            )
            .sort({ createdAt: 1 })
            .toArray()
        : [],
    ]);
    const exported = tickets.map(forTotals);
    return { closes: closes.map(toCashClose), tickets: exported, totals: cashTotals(exported) };
  };

  /**
   * An export as CSV for a Spanish spreadsheet (`;`, comma decimals, UTF-8 with a byte order mark):
   * the closes, the VAT by day and rate, or the tickets of the days `from` to `to`.
   */
  app.get(
    '/cash-closes/export',
    { schema: { querystring: CashExportQuerySchema } },
    async (request, reply) => {
      const { kind, from, to } = request.query;
      const data = await exportData(from, to, kind !== 'closes');
      const table = exportTable(kind, data, DEFAULT_TIME_ZONE);
      const name = cashExportFileName(kind, `${from}_${to}`);
      return reply
        .header('Content-Type', 'text/csv; charset=utf-8')
        .header('Content-Disposition', `attachment; filename="${name}"`)
        .send(cashExportCsv(table));
    },
  );

  /** What an export holds: its first rows, its totals and the figures of the period. */
  app.get(
    '/cash-closes/export/preview',
    { schema: { querystring: CashExportQuerySchema, response: { 200: CashExportPreviewSchema } } },
    async (request) => {
      const { kind, from, to } = request.query;
      const data = await exportData(from, to, true);
      const { columns, rows, rowCount, footer } = exportTable(
        kind,
        data,
        DEFAULT_TIME_ZONE,
        PREVIEW_ROWS,
      );
      return { columns, rows, rowCount, footer, stats: exportStats(data) };
    },
  );

  app.get(
    '/cash-closes/:id',
    {
      schema: {
        params: z.object({ id: ObjectIdString }),
        response: { 200: CashCloseSchema },
      },
    },
    async (request) => {
      const doc = await c.cashCloses.findOne({ _id: new ObjectId(request.params.id) });
      if (!doc) throw new ApiError(404, 'not_found', 'El cierre de caja no existe');
      return toCashClose(doc);
    },
  );

  /**
   * Closes the till: adds up the tickets and cash movements still open, compares the cash counted
   * with the float plus the cash taken plus what went in minus what went out, and marks those
   * tickets and movements with the close's number, so how the tickets were paid can no longer
   * change and the movements can no longer be removed. Anything made while the close is being
   * saved stays for the next one. A difference over the threshold needs a note saying why.
   *
   * What the close stores is what it actually marked: a ticket whose payment changed between the
   * reading and the marking, or one another close took first, is added up as it ended. Another
   * close saved after this one started reading is a conflict, since both counted the same drawer.
   */
  app.post(
    '/cash-closes',
    { schema: { body: CreateCashCloseSchema, response: { 201: CashCloseSchema } } },
    async (request, reply) => {
      const { keptCents } = request.body;
      const note = request.body.note?.trim() ?? '';
      const counts = request.body.counts
        .filter((row) => row.quantity > 0)
        .sort((a, b) => b.valueCents - a.valueCents);

      // The last close before reading what is open: if another one is saved after it, both read
      // the same tickets and the same drawer.
      const previous = await lastClose();
      const [tickets, movements] = await Promise.all([openTickets(), openMovements()]);
      const now = new Date();
      let since: Date | null = null;
      let openingCents = 0;
      const build = (number: number, totals: CashTotals, moved: CashMovementTotals) =>
        closeDoc({
          number,
          since,
          totals,
          movements: moved,
          openingCents,
          counts,
          keptCents,
          note,
          createdAt: now,
        });

      const read = { totals: ticketTotals(tickets), movements: cashMovementTotals(movements) };
      const doc = await insertNumbered(
        c.cashCloses,
        (last) => {
          if ((last?.number ?? 0) !== (previous?.number ?? 0)) {
            throw new ApiError(
              409,
              'conflict',
              'Otra persona acaba de cerrar la caja; vuelve a cargarla',
            );
          }
          // The float is what the previous close left; the first one starts from an empty drawer.
          since = last?.createdAt ?? null;
          openingCents = last?.keptCents ?? 0;
          const { doc, figures } = build((last?.number ?? 0) + 1, read.totals, read.movements);
          if (!figures.keptValid) {
            throw new ApiError(
              400,
              'validation_error',
              'No se puede dejar en caja más de lo que se ha contado',
            );
          }
          if (figures.noteNeeded && !note) {
            throw new ApiError(
              400,
              'validation_error',
              'El arqueo no cuadra: escribe el motivo del descuadre',
            );
          }
          return doc;
        },
        { fields: ['keptCents', 'createdAt'] },
      );

      await Promise.all([
        tickets.length &&
          c.tickets.updateMany(
            {
              _id: { $in: tickets.map((ticket) => ticket._id) },
              cashClose: { $exists: false },
              // Voided between the reading and the marking: left out, and the totals are redone.
              voidedAt: { $exists: false },
            },
            { $set: { cashClose: doc.number } },
          ),
        movements.length &&
          c.cashMovements.updateMany(
            { _id: { $in: movements.map((m) => m._id) }, cashClose: { $exists: false } },
            { $set: { cashClose: doc.number } },
          ),
      ]);

      // The totals of what was marked: a payment changed meanwhile (it can only change while the
      // ticket is open) or a ticket another close took first leave the read ones stale.
      const [marked, markedMovements] = await Promise.all([
        c.tickets
          .find<TotalsTicketDoc>({ cashClose: doc.number }, { projection: TOTALS_PROJECTION })
          .toArray(),
        c.cashMovements.find({ cashClose: doc.number }).toArray(),
      ]);
      const taken = {
        totals: ticketTotals(marked),
        movements: cashMovementTotals(markedMovements),
      };
      if (JSON.stringify(taken) === JSON.stringify(read)) {
        return reply.status(201).send(toCashClose(doc));
      }
      const fixed = { ...build(doc.number, taken.totals, taken.movements).doc, _id: doc._id };
      await c.cashCloses.updateOne(
        { _id: doc._id },
        {
          $set: {
            totals: fixed.totals,
            movements: fixed.movements,
            expectedCents: fixed.expectedCents,
            differenceCents: fixed.differenceCents,
            withdrawnCents: fixed.withdrawnCents,
          },
        },
      );
      return reply.status(201).send(toCashClose(fixed));
    },
  );
};
