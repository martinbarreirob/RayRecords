import type { CashClose, Ticket, Voucher } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { ensureIndexes, LEGACY_TICKET_NUMBER_INDEX } from '../../db/indexes';
import { createHarness, type Harness } from '../../test/harness';

const h = await createHarness();

afterAll(async () => {
  await h?.close();
});

describe.skipIf(!h)('rectifying invoices (integration)', () => {
  const {
    call,
    createProduct: create,
    quantityOf,
    sell,
    currentCash,
    closeTill,
  } = h ?? ({} as Harness);

  const rectify = (
    original: Ticket,
    returns: { productId: string; quantity: number; restock?: boolean }[],
    lines: { productId: string; quantity: number; unitPriceCents?: number }[] = [],
    body: Record<string, unknown> = {},
  ) =>
    call('POST', '/tickets', {
      lines,
      rectify: {
        ticketId: original.id,
        returns: returns.map((ret) => ({ restock: true, ...ret })),
      },
      ...body,
    });

  const byId = async (id: string) =>
    ((await call('GET', '/tickets?limit=200')).body as Ticket[]).find((t) => t.id === id)!;

  const voidTicket = (ticket: Ticket) =>
    call('POST', `/tickets/${ticket.id}/void`, { number: ticket.number, reason: 'test' });

  it('charges an item that was not rung, in its own R series, leaving the original as it was', async () => {
    const disc = await create('Rect disco', 10, 4000);
    const bag = await create('Rect bolsa', 10, 1500);
    const original = await sell(disc.id, 1, {
      customer: { name: 'Ana', taxId: '12345678Z', address: 'Calle Mayor 1' },
    });

    const res = await rectify(original, [], [{ productId: bag.id, quantity: 1 }], {
      payment: 'card',
    });
    expect(res.status).toBe(201);
    const r = res.body as Ticket;
    expect(r.series).toBe('R');
    expect(r.totalCents).toBe(1500);
    expect(r.payment).toBe('card');
    expect(r.rectifies).toEqual({
      ticketId: original.id,
      number: original.number,
      createdAt: original.createdAt,
    });
    // The invoice data travel with it: the rectification is made out to the same customer.
    expect(r.customer?.taxId).toBe('12345678Z');
    expect(await quantityOf(bag.id)).toBe(9);

    const after = await byId(original.id);
    expect(after.totalCents).toBe(original.totalCents);
    expect(after.lines).toEqual(original.lines);
    expect(after.rectifiedBy).toEqual([{ ticketId: r.id, number: r.number, series: 'R' }]);
  });

  it('numbers rectifications on their own, apart from the tickets', async () => {
    const pen = await create('Rect boli', 10, 100);
    const a = await sell(pen.id, 2);
    const first = (await rectify(a, [{ productId: pen.id, quantity: 1 }])).body as Ticket;
    const plain = await sell(pen.id, 1);
    const second = (await rectify(plain, [{ productId: pen.id, quantity: 1 }])).body as Ticket;
    expect(second.number).toBe(first.number + 1);
    expect(plain.number).toBe(a.number + 1);

    // A number names a plain ticket unless the series is asked for.
    const found = (await call('GET', `/tickets?number=${first.number}&series=R`)).body as Ticket[];
    expect(found.map((t) => t.id)).toEqual([first.id]);
    const plainFound = (await call('GET', `/tickets?number=${first.number}`)).body as Ticket[];
    expect(plainFound.every((t) => !t.series)).toBe(true);
  });

  it('refunds in cash: the drawer expects that much less', async () => {
    const cup = await create('Rect taza', 10, 800);
    const original = await sell(cup.id, 3);
    const before = await currentCash();

    const res = await rectify(original, [{ productId: cup.id, quantity: 2 }], [], {
      payment: 'cash',
    });
    expect(res.status).toBe(201);
    const r = res.body as Ticket;
    expect(r.totalCents).toBe(-1600);
    expect(r.payment).toBe('cash');
    expect(r.voucherIssued).toBeUndefined();
    expect(await quantityOf(cup.id)).toBe(9);

    const after = await currentCash();
    expect(after.totals.cashCents).toBe(before.totals.cashCents - 1600);
    expect(after.expectedCents).toBe(before.expectedCents - 1600);
    expect(after.totals.rectifications).toBe((before.totals.rectifications ?? 0) + 1);
    expect((await byId(original.id)).lines[0]?.returnedQuantity).toBe(2);
  });

  it('refunds by card without touching the drawer', async () => {
    const hat = await create('Rect gorro', 10, 2500);
    const original = await sell(hat.id, 1, { payment: 'card' });
    const before = await currentCash();
    const r = (
      await rectify(original, [{ productId: hat.id, quantity: 1, restock: false }], [], {
        payment: 'card',
      })
    ).body as Ticket;
    expect(r.totalCents).toBe(-2500);
    expect(r.payment).toBe('card');
    // Marked as defective: it does not go back on the shelf.
    expect(await quantityOf(hat.id)).toBe(9);
    const after = await currentCash();
    expect(after.totals.cardCents).toBe(before.totals.cardCents - 2500);
    expect(after.expectedCents).toBe(before.expectedCents);
  });

  it('corrects a wrong price: the line off at what was charged, on again at the right one', async () => {
    const lamp = await create('Rect lámpara', 1, 3000);
    const original = await sell(lamp.id, 1);
    expect(await quantityOf(lamp.id)).toBe(0);
    // The last unit was sold: the correction does not need another one on the shelf.
    const res = await rectify(
      original,
      [{ productId: lamp.id, quantity: 1 }],
      [{ productId: lamp.id, quantity: 1, unitPriceCents: 2400 }],
    );
    expect(res.status).toBe(201);
    const r = res.body as Ticket;
    expect(r.totalCents).toBe(-600);
    expect(r.lines[0]?.unitPriceCents).toBe(2400);
    expect(r.payment).toBe('cash');
    expect(await quantityOf(lamp.id)).toBe(0);

    // Only a rectification may set a price.
    const sale = await call('POST', '/tickets', {
      lines: [{ productId: lamp.id, quantity: 1, unitPriceCents: 1 }],
    });
    expect(sale.status).toBe(400);
  });

  it('swaps a wrong item for the right one at the same price, with nothing to pay', async () => {
    const red = await create('Rect rojo', 5, 1000);
    const blue = await create('Rect azul', 5, 1000);
    const original = await sell(red.id, 1);
    const r = (
      await rectify(
        original,
        [{ productId: red.id, quantity: 1 }],
        [{ productId: blue.id, quantity: 1 }],
      )
    ).body as Ticket;
    expect(r.totalCents).toBe(0);
    expect(r.payment).toBeUndefined();
    expect(await quantityOf(red.id)).toBe(5);
    expect(await quantityOf(blue.id)).toBe(4);
  });

  it('rectifies a ticket already in a cash close: the rectification goes to the next one', async () => {
    const book = await create('Rect libro', 10, 2000);
    const original = await sell(book.id, 2);
    const closed = await closeTill();
    expect(closed.status).toBe(201);

    const r = (
      await rectify(original, [{ productId: book.id, quantity: 1 }], [], {
        payment: 'cash',
      })
    ).body as Ticket;
    expect(r.cashClose).toBeUndefined();
    const open = await currentCash();
    expect(open.totals.tickets).toBe(1);
    expect(open.totals.cashCents).toBe(-2000);
    expect(open.totals.firstNumber).toBeNull();

    // A refund bigger than the float is still closed: the drawer just holds less.
    const next = await call('POST', '/cash-closes', {
      counts: [{ valueCents: 5000, quantity: 1 }],
      keptCents: 0,
      note: 'Fondo de prueba',
    });
    expect(next.status).toBe(201);
    const close = next.body as CashClose;
    expect(close.totals.rectifications).toBe(1);
    expect(close.totals.rectificationsCents).toBe(-2000);
    expect((await byId(r.id)).cashClose).toBe(close.number);
  });

  it('takes several rectifications, each against what is left', async () => {
    const mug = await create('Rect jarra', 10, 500);
    const original = await sell(mug.id, 3);
    expect((await rectify(original, [{ productId: mug.id, quantity: 2 }])).status).toBe(201);
    expect((await rectify(original, [{ productId: mug.id, quantity: 1 }])).status).toBe(201);
    const over = await rectify(original, [{ productId: mug.id, quantity: 1 }]);
    expect(over.status).toBe(409);
    expect(over.body.error.message).toMatch(/solo quedan 0/);
    expect((await byId(original.id)).rectifiedBy).toHaveLength(2);
  });

  it('refuses taking off more than is left, a line not on it, an R document and a voided ticket', async () => {
    const cap = await create('Rect gorra', 10, 700);
    const other = await create('Rect otra', 10, 700);
    const original = await sell(cap.id, 1);
    expect((await rectify(original, [{ productId: cap.id, quantity: 2 }])).status).toBe(409);
    expect((await rectify(original, [{ productId: other.id, quantity: 1 }])).status).toBe(400);
    const r = (await rectify(original, [], [{ productId: other.id, quantity: 1 }])).body as Ticket;
    expect((await rectify(r, [], [{ productId: other.id, quantity: 1 }])).status).toBe(409);

    const voided = await sell(cap.id, 1);
    expect((await voidTicket(voided)).status).toBe(200);
    expect((await rectify(voided, [], [{ productId: other.id, quantity: 1 }])).status).toBe(409);
  });

  it('does not void a ticket with rectifications', async () => {
    const tie = await create('Rect corbata', 10, 900);
    const original = await sell(tie.id, 2);
    expect((await rectify(original, [{ productId: tie.id, quantity: 1 }])).status).toBe(201);
    const res = await voidTicket(original);
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/rectificativas/);
  });

  it('voids an open rectification, undoing its stock, its marks and its voucher', async () => {
    const sock = await create('Rect calcetín', 10, 600);
    const belt = await create('Rect cinturón', 10, 2000);
    const voucher = (await call('POST', '/vouchers', { amountCents: 5000 })).body as Voucher;
    const original = await sell(sock.id, 2);
    const r = (
      await rectify(
        original,
        [{ productId: sock.id, quantity: 1 }],
        [{ productId: belt.id, quantity: 1 }],
        { voucher: { code: voucher.code } },
      )
    ).body as Ticket;
    expect(r.voucherPaid?.amountCents).toBe(1400);
    expect(await quantityOf(sock.id)).toBe(9);
    expect(await quantityOf(belt.id)).toBe(9);

    const res = await voidTicket(r);
    expect(res.status).toBe(200);
    expect(await quantityOf(sock.id)).toBe(8);
    expect(await quantityOf(belt.id)).toBe(10);
    const after = await byId(original.id);
    expect(after.lines[0]?.returnedQuantity).toBe(0);
    expect(after.rectifiedBy).toBeUndefined();
    const v = (await call('GET', `/vouchers/${voucher.code}`)).body as Voucher;
    expect(v.balanceCents).toBe(5000);
    expect(v.redemptions).toEqual([]);

    // Free again: the original can be voided, and a voided rectification is not reopened.
    expect((await call('POST', `/tickets/${r.id}/reopen`)).status).toBe(409);
    expect((await voidTicket(original)).status).toBe(200);
  });

  it('does not void a rectification once its units went back out of the shelf', async () => {
    const one = await create('Rect única', 1, 1000);
    const original = await sell(one.id, 1);
    const r = (await rectify(original, [{ productId: one.id, quantity: 1 }])).body as Ticket;
    await sell(one.id, 1);
    const res = await voidTicket(r);
    expect(res.status).toBe(409);
    expect((await byId(r.id)).voidedAt).toBeUndefined();
  });

  it('copies the gift status with a code of its own', async () => {
    const toy = await create('Rect juguete', 10, 1200);
    const original = await sell(toy.id, 1, { gift: true });
    const r = (await rectify(original, [], [{ productId: toy.id, quantity: 1 }])).body as Ticket;
    expect(r.giftCode).toMatch(/^RG-/);
    expect(r.giftCode).not.toBe(original.giftCode);
  });

  it('refuses a refund with cash handed over, and a voucher with nothing to pay', async () => {
    const ring = await create('Rect anillo', 10, 3000);
    const original = await sell(ring.id, 1);
    const handed = await rectify(original, [{ productId: ring.id, quantity: 1 }], [], {
      cashGivenCents: 500,
    });
    expect(handed.status).toBe(400);
    const voucher = (await call('POST', '/vouchers', { amountCents: 500 })).body as Voucher;
    const withVoucher = await rectify(original, [{ productId: ring.id, quantity: 1 }], [], {
      voucher: { code: voucher.code },
    });
    expect(withVoucher.status).toBe(400);
  });
});

describe.skipIf(!h)('the ticket number index (integration)', () => {
  it('drops the old unique index on the number alone, keeping one per series', async () => {
    const second = await createHarness();
    const tickets = second!.database.collections.tickets;
    await tickets.dropIndex('series_number_unique');
    await tickets.createIndex({ number: 1 }, { unique: true, name: LEGACY_TICKET_NUMBER_INDEX });

    await ensureIndexes(second!.database.collections);
    const names = (await tickets.indexes()).map((index) => index.name);
    expect(names).toContain('series_number_unique');
    expect(names).not.toContain(LEGACY_TICKET_NUMBER_INDEX);
    // Idempotent: a second start finds nothing to drop.
    await ensureIndexes(second!.database.collections);

    const pen = await second!.createProduct('Índice boli', 5, 100);
    const ticket = await second!.sell(pen.id, 2);
    const r = await second!.call('POST', '/tickets', {
      lines: [],
      rectify: {
        ticketId: ticket.id,
        returns: [{ productId: pen.id, quantity: 1, restock: true }],
      },
    });
    expect(r.status).toBe(201);
    expect((r.body as Ticket).number).toBe(ticket.number);
    await second!.close();
    // A second harness builds every index twice: slow when the whole suite runs at once.
  }, 20_000);
});

describe.skipIf(!h)('a voucher forgotten at the till (integration)', () => {
  const { call, createProduct: create, sell, currentCash, closeTill } = h ?? ({} as Harness);

  const applyVoucher = (ticket: Ticket, code: string, acceptExpired?: boolean) =>
    call('PATCH', `/tickets/${ticket.id}`, {
      voucher: { code, ...(acceptExpired !== undefined && { acceptExpired }) },
    });

  const newVoucher = async (amountCents: number) =>
    (await call('POST', '/vouchers', { amountCents })).body as Voucher;

  it('pays part of a cash sale: the drawer expects that much less, the total stays', async () => {
    const coat = await create('Vale abrigo', 10, 4000);
    const ticket = await sell(coat.id, 1, { cashGivenCents: 5000 });
    const voucher = await newVoucher(2000);
    const before = await currentCash();

    const res = await applyVoucher(ticket, voucher.code.toLowerCase().replace('-', ''));
    expect(res.status).toBe(200);
    const after = res.body as Ticket;
    expect(after.totalCents).toBe(4000);
    expect(after.number).toBe(ticket.number);
    expect(after.voucherPaid).toEqual({
      code: voucher.code,
      amountCents: 2000,
      balanceCents: 0,
      compensation: true,
    });
    expect(after.payment).toBe('cash');
    expect(after.cashGivenCents).toBeUndefined();

    const cash = await currentCash();
    expect(cash.expectedCents).toBe(before.expectedCents - 2000);
    const v = (await call('GET', `/vouchers/${voucher.code}`)).body as Voucher;
    expect(v.redemptions.map((r) => r.ticketId)).toEqual([ticket.id]);
  });

  it('takes only what is due from a voucher worth more, leaving nothing to pay', async () => {
    const scarf = await create('Vale bufanda', 10, 1500);
    const ticket = await sell(scarf.id, 1, { payment: 'card' });
    const voucher = await newVoucher(4000);
    const after = (await applyVoucher(ticket, voucher.code)).body as Ticket;
    expect(after.voucherPaid?.amountCents).toBe(1500);
    expect(after.voucherPaid?.balanceCents).toBe(2500);
    expect(after.payment).toBeUndefined();
  });

  it('refuses a spent voucher, and an expired one unless the cashier accepts it', async () => {
    const shoe = await create('Vale zapato', 10, 1000);
    const spent = await newVoucher(500);
    await sell(shoe.id, 1, { voucher: { code: spent.code } });
    const ticket = await sell(shoe.id, 1);
    expect((await applyVoucher(ticket, spent.code)).status).toBe(409);

    const old = await newVoucher(500);
    await h!.database.collections.vouchers.updateOne(
      { code: old.code },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const expired = await applyVoucher(ticket, old.code);
    expect(expired.status).toBe(409);
    expect(expired.body.error.code).toBe('voucher_expired');
    expect((await applyVoucher(ticket, old.code, true)).status).toBe(200);
  });

  it('refuses a closed ticket, one already paid with a voucher, and one with nothing due', async () => {
    const pin = await create('Vale broche', 10, 1000);
    const twice = await sell(pin.id, 1);
    expect((await applyVoucher(twice, (await newVoucher(300)).code)).status).toBe(200);
    expect((await applyVoucher(twice, (await newVoucher(300)).code)).status).toBe(409);

    const covered = await newVoucher(5000);
    const free = await sell(pin.id, 1, { voucher: { code: covered.code } });
    const none = await applyVoucher(free, (await newVoucher(300)).code);
    expect(none.status).toBe(409);

    const zero = await create('Vale regalo gratis', 10, 0);
    const nothing = await sell(zero.id, 1);
    expect((await applyVoucher(nothing, (await newVoucher(300)).code)).status).toBe(400);

    const closed = await sell(pin.id, 1);
    expect((await closeTill()).status).toBe(201);
    const late = await applyVoucher(closed, (await newVoucher(300)).code);
    expect(late.status).toBe(409);
    expect(late.body.error.message).toMatch(/cierre de caja/);
    expect(
      (await call('PATCH', `/tickets/${closed.id}`, { voucher: { code: 'VL-NOPE00' } })).status,
    ).toBe(409);
  });

  it('answers 404 for a voucher that does not exist', async () => {
    const bag = await create('Vale bolso', 10, 1000);
    const ticket = await sell(bag.id, 1);
    expect((await applyVoucher(ticket, 'VL-ZZZZZZ')).status).toBe(404);
  });

  it('marks a sale voucher as a plain voucher, not a compensation', async () => {
    const shirt = await create('Vale camisa', 10, 3000);
    const dress = await create('Vale vestido', 10, 1000);
    const original = await sell(shirt.id, 1);
    const exchange = (
      await call('POST', '/tickets', {
        lines: [{ productId: dress.id, quantity: 1 }],
        exchange: {
          ticketId: original.id,
          returns: [{ productId: shirt.id, quantity: 1, restock: true }],
        },
      })
    ).body as Ticket;
    const code = exchange.voucherIssued!.code;
    const later = await sell(dress.id, 1);
    const paid = (await applyVoucher(later, code)).body as Ticket;
    expect(paid.voucherPaid?.amountCents).toBe(1000);
    expect(paid.voucherPaid?.compensation).toBeUndefined();
  });
});
