import type { Business, Product, Ticket, Voucher } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('vouchers (integration)', () => {
  const { call } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  const create = async (name: string, quantity: number, priceCents: number) =>
    (await call('POST', '/stock/products', { name, quantity, priceCents, costCents: 0 }))
      .body as Product;

  const quantityOf = async (id: string) =>
    ((await call('GET', '/stock/products')).body as Product[]).find((p) => p.id === id)?.quantity;

  /** Sells `price` and gives it back for nothing: a voucher worth `price`. */
  async function voucherOf(price: number): Promise<{ ticket: Ticket; code: string }> {
    const product = await create(`Vale ${price} ${Math.random()}`, 5, price);
    const sold = (
      await call('POST', '/tickets', {
        lines: [{ productId: product.id, quantity: 1 }],
      })
    ).body as Ticket;
    const res = await call('POST', '/tickets', {
      lines: [],
      exchange: {
        ticketId: sold.id,
        returns: [{ productId: product.id, quantity: 1, restock: true }],
      },
    });
    expect(res.status).toBe(201);
    const ticket = res.body as Ticket;
    return { ticket, code: ticket.voucherIssued!.code };
  }

  it('turns what is left in the customer favour into a voucher, never into money', async () => {
    const dear = await create('Abrigo', 5, 3000);
    const cheap = await create('Bufanda', 5, 500);
    const sold = (
      await call('POST', '/tickets', {
        lines: [{ productId: dear.id, quantity: 1 }],
      })
    ).body as Ticket;

    const res = await call('POST', '/tickets', {
      lines: [{ productId: cheap.id, quantity: 1 }],
      exchange: {
        ticketId: sold.id,
        returns: [{ productId: dear.id, quantity: 1, restock: true }],
      },
    });
    expect(res.status).toBe(201);
    const ticket = res.body as Ticket;
    expect(ticket.totalCents).toBe(-2500);
    expect(ticket.voucherIssued).toMatchObject({ amountCents: 2500 });
    expect(ticket.voucherIssued!.code).toMatch(/^VL-[A-HJKMNP-Z2-9]{6}$/);
    // 180 days by default.
    const days =
      (Date.parse(ticket.voucherIssued!.expiresAt!) - Date.parse(ticket.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(180);
    expect(await quantityOf(cheap.id)).toBe(4);
    expect(await quantityOf(dear.id)).toBe(5);

    const voucher = (await call('GET', `/vouchers/${ticket.voucherIssued!.code}`)).body as Voucher;
    expect(voucher).toMatchObject({
      amountCents: 2500,
      balanceCents: 2500,
      issuedBy: { ticketId: ticket.id, number: ticket.number },
      redemptions: [],
    });
  });

  it('takes a return with nothing new, but not an empty cart without one', async () => {
    const { ticket } = await voucherOf(1200);
    expect(ticket.lines).toEqual([]);
    expect(ticket.voucherIssued?.amountCents).toBe(1200);
    expect((await call('POST', '/tickets', { lines: [] })).status).toBe(400);
  });

  it('finds a voucher however its code is typed, and says when there is none', async () => {
    const { code } = await voucherOf(300);
    const loose = code.toLowerCase().replace('-', '');
    expect((await call('GET', `/vouchers/${loose}`)).status).toBe(200);
    expect((await call('GET', '/vouchers/VL-NOPE00')).status).toBe(404);
  });

  it('pays in full or in part and keeps the rest until it runs out', async () => {
    const { code } = await voucherOf(2500);
    const shirt = await create('Camisa', 9, 1000);
    const coat = await create('Chaqueta', 9, 2000);

    const first = (
      await call('POST', '/tickets', {
        lines: [{ productId: shirt.id, quantity: 1 }],
        voucher: { code },
      })
    ).body as Ticket;
    expect(first.totalCents).toBe(1000);
    expect(first.voucherPaid).toEqual({ code, amountCents: 1000, balanceCents: 1500 });

    const second = (
      await call('POST', '/tickets', {
        lines: [{ productId: coat.id, quantity: 1 }],
        voucher: { code },
      })
    ).body as Ticket;
    // The voucher pays 15 €; the other 5 € are paid in the till.
    expect(second.voucherPaid).toEqual({ code, amountCents: 1500, balanceCents: 0 });

    const voucher = (await call('GET', `/vouchers/${code}`)).body as Voucher;
    expect(voucher.balanceCents).toBe(0);
    expect(voucher.redemptions.map((r) => [r.number, r.amountCents])).toEqual([
      [first.number, 1000],
      [second.number, 1500],
    ]);

    const spent = await call('POST', '/tickets', {
      lines: [{ productId: shirt.id, quantity: 1 }],
      voucher: { code },
    });
    expect(spent.status).toBe(409);
    expect(await quantityOf(shirt.id)).toBe(8);
  });

  it('refuses an expired voucher unless the cashier accepts it', async () => {
    const { code } = await voucherOf(800);
    await h!.database.collections.vouchers.updateOne(
      { code },
      { $set: { expiresAt: new Date('2020-01-01T00:00:00.000Z') } },
    );
    const shirt = await create('Caducado', 9, 500);
    const sale = (acceptExpired?: boolean) =>
      call('POST', '/tickets', {
        lines: [{ productId: shirt.id, quantity: 1 }],
        voucher: { code, ...(acceptExpired && { acceptExpired }) },
      });
    const refused = await sale();
    expect(refused.status).toBe(409);
    expect((refused.body as { error: { code: string } }).error.code).toBe('voucher_expired');
    expect((await sale(true)).status).toBe(201);
  });

  it('does not let two sales spend the same balance', async () => {
    const { code } = await voucherOf(1000);
    const shirt = await create('Carrera vale', 9, 1000);
    const sale = () =>
      call('POST', '/tickets', {
        lines: [{ productId: shirt.id, quantity: 1 }],
        voucher: { code },
      });
    const statuses = (await Promise.all([sale(), sale()])).map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(((await call('GET', `/vouchers/${code}`)).body as Voucher).balanceCents).toBe(0);
    expect(await quantityOf(shirt.id)).toBe(8);
  });

  it('cannot pay with a voucher what is itself a voucher', async () => {
    const { code } = await voucherOf(500);
    const product = await create('Doble vale', 5, 900);
    const sold = (
      await call('POST', '/tickets', {
        lines: [{ productId: product.id, quantity: 1 }],
      })
    ).body as Ticket;
    const res = await call('POST', '/tickets', {
      lines: [],
      exchange: {
        ticketId: sold.id,
        returns: [{ productId: product.id, quantity: 1, restock: true }],
      },
      voucher: { code },
    });
    expect(res.status).toBe(400);
  });

  it('lasts what the shop set, with no limit at 0 days', async () => {
    const business = (await call('GET', '/business')).body as Business;
    await call('PUT', '/business', { ...business, voucherDays: 0 });
    const { ticket } = await voucherOf(100);
    expect(ticket.voucherIssued?.expiresAt).toBeNull();
    await call('PUT', '/business', { ...business, voucherDays: 30 });
    const { ticket: month } = await voucherOf(100);
    const days =
      (Date.parse(month.voucherIssued!.expiresAt!) - Date.parse(month.createdAt)) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    await call('PUT', '/business', business);
  });
});
