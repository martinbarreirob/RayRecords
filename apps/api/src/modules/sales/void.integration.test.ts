import type {
  CashClose,
  CurrentCash,
  Product,
  ProductSales,
  Ticket,
  Voucher,
} from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('voided tickets (integration)', () => {
  const { call } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  const create = async (name: string, quantity: number, priceCents: number) =>
    (await call('POST', '/stock/products', { name, quantity, priceCents, costCents: 0 }))
      .body as Product;

  const quantityOf = async (id: string) =>
    ((await call('GET', '/stock/products')).body as Product[]).find((p) => p.id === id)?.quantity;

  const sell = async (productId: string, quantity: number, body: Record<string, unknown> = {}) =>
    (await call('POST', '/tickets', { lines: [{ productId, quantity }], ...body })).body as Ticket;

  const voidTicket = (ticket: Ticket, number = ticket.number) =>
    call('POST', `/tickets/${ticket.id}/void`, { number, reason: 'test' });

  it('asks for the ticket number again and refuses another one', async () => {
    const disc = await create('Anular disco', 10, 1000);
    const ticket = await sell(disc.id, 2);
    const wrong = await voidTicket(ticket, ticket.number + 1);
    expect(wrong.status).toBe(400);
    expect(await quantityOf(disc.id)).toBe(8);
  });

  it('marks the ticket, puts its units back and leaves it out of the till and the top sellers', async () => {
    const book = await create('Anular libro', 10, 1500);
    const kept = await sell(book.id, 1, { payment: 'card' });
    const voided = await sell(book.id, 3);
    const before = (await call('GET', '/cash/current')).body as CurrentCash;

    const res = await voidTicket(voided);
    expect(res.status).toBe(200);
    expect((res.body as Ticket).voidedAt).toEqual(expect.any(String));
    expect(await quantityOf(book.id)).toBe(9);

    // Still listed with its number, marked as voided.
    const [listed] = (await call('GET', `/tickets?number=${voided.number}`)).body as Ticket[];
    expect(listed?.voidedAt).toBeDefined();

    const after = (await call('GET', '/cash/current')).body as CurrentCash;
    expect(after.totals.tickets).toBe(before.totals.tickets - 1);
    expect(after.totals.cashCents).toBe(before.totals.cashCents - 3 * 1500);

    const top = (await call('GET', '/sales/top-products')).body as ProductSales[];
    expect(top.find((row) => row.productId === book.id)?.units).toBe(1);

    // Nothing more can be done with it: not again, not edited, not exchanged.
    expect((await voidTicket(voided)).status).toBe(409);
    expect((await call('PATCH', `/tickets/${voided.id}`, { gift: true })).status).toBe(409);
    const exchange = await call('POST', '/tickets', {
      lines: [],
      exchange: {
        ticketId: voided.id,
        returns: [{ productId: book.id, quantity: 1, restock: true }],
      },
    });
    expect(exchange.status).toBe(409);
    expect(kept.voidedAt).toBeUndefined();
  });

  it('gives a voucher back what it paid', async () => {
    const lamp = await create('Anular lámpara', 10, 2000);
    const original = await sell(lamp.id, 1);
    // Everything given back and nothing taken: the whole amount becomes a voucher.
    const exchange = (
      await call('POST', '/tickets', {
        lines: [],
        exchange: {
          ticketId: original.id,
          returns: [{ productId: lamp.id, quantity: 1, restock: true }],
        },
      })
    ).body as Ticket;
    const code = exchange.voucherIssued!.code;
    const paid = await sell(lamp.id, 1, { voucher: { code } });
    expect(paid.voucherPaid?.amountCents).toBe(2000);

    expect((await voidTicket(paid)).status).toBe(200);
    const voucher = (await call('GET', `/vouchers/${code}`)).body as Voucher;
    expect(voucher.balanceCents).toBe(2000);
    expect(voucher.redemptions).toEqual([]);

    // The exchange ticket and the one it changed cannot be voided.
    expect((await voidTicket(exchange)).status).toBe(409);
    expect((await voidTicket(original)).status).toBe(409);
  });

  it('leaves voided tickets out of a close, and voids one the close took in, keeping its number', async () => {
    const cup = await create('Anular taza', 10, 500);
    const voided = await sell(cup.id, 1);
    await voidTicket(voided);
    const closed = await sell(cup.id, 1);
    const current = (await call('GET', '/cash/current')).body as CurrentCash;
    const close = (
      await call('POST', '/cash-closes', {
        counts: [],
        keptCents: 0,
        note: 'Prueba',
      })
    ).body as CashClose;
    expect(close.totals.tickets).toBe(current.totals.tickets);

    const [stored] = (await call('GET', `/tickets?number=${voided.number}`)).body as Ticket[];
    expect(stored?.cashClose).toBeUndefined();
    const res = await voidTicket(closed);
    expect(res.status).toBe(200);
    expect((res.body as Ticket).cashClose).toBe(close.number);
  });

  const reopen = (ticket: Ticket) => call('POST', `/tickets/${ticket.id}/reopen`);

  it('reopens a voided ticket: it counts again and its units leave the stock again', async () => {
    const pen = await create('Reabrir boli', 10, 300);
    const ticket = await sell(pen.id, 2);
    const before = (await call('GET', '/cash/current')).body as CurrentCash;
    expect((await reopen(ticket)).status).toBe(409);

    await voidTicket(ticket);
    expect(await quantityOf(pen.id)).toBe(10);
    const res = await reopen(ticket);
    expect(res.status).toBe(200);
    expect((res.body as Ticket).voidedAt).toBeUndefined();
    expect(await quantityOf(pen.id)).toBe(8);
    const after = (await call('GET', '/cash/current')).body as CurrentCash;
    expect(after.totals).toEqual(before.totals);
  });

  it('refuses to reopen without the stock, changing nothing', async () => {
    const card = await create('Reabrir postal', 2, 150);
    const ticket = await sell(card.id, 2);
    await voidTicket(ticket);
    await sell(card.id, 1);
    expect((await reopen(ticket)).status).toBe(409);
    expect(await quantityOf(card.id)).toBe(1);
    const [stored] = (await call('GET', `/tickets?number=${ticket.number}`)).body as Ticket[];
    expect(stored?.voidedAt).toBeDefined();
  });

  it('refuses to reopen when a product of the ticket no longer exists', async () => {
    const mug = await create('Reabrir borrado', 5, 400);
    const ticket = await sell(mug.id, 1);
    await voidTicket(ticket);
    await call('DELETE', `/stock/products/${mug.id}`);
    const res = await reopen(ticket);
    expect(res.status).toBe(409);
    expect(JSON.stringify(res.body)).toContain('ya no existe');
  });

  it('charges the voucher again, or refuses when it no longer has the balance', async () => {
    const bag = await create('Reabrir bolsa', 10, 1000);
    const original = await sell(bag.id, 1);
    const exchange = (
      await call('POST', '/tickets', {
        lines: [],
        exchange: {
          ticketId: original.id,
          returns: [{ productId: bag.id, quantity: 1, restock: true }],
        },
      })
    ).body as Ticket;
    const code = exchange.voucherIssued!.code;
    const paid = await sell(bag.id, 1, { voucher: { code } });
    await voidTicket(paid);

    expect((await reopen(paid)).status).toBe(200);
    let voucher = (await call('GET', `/vouchers/${code}`)).body as Voucher;
    expect(voucher.balanceCents).toBe(0);
    expect(voucher.redemptions).toHaveLength(1);

    // Voided again and the voucher spent elsewhere: there is nothing left to charge.
    await voidTicket(paid);
    await sell(bag.id, 1, { voucher: { code } });
    const stock = await quantityOf(bag.id);
    expect((await reopen(paid)).status).toBe(409);
    expect(await quantityOf(bag.id)).toBe(stock);
    voucher = (await call('GET', `/vouchers/${code}`)).body as Voucher;
    expect(voucher.balanceCents).toBe(0);
  });
});
