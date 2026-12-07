import type { CurrentCash, Product, Ticket, Voucher } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('compensation vouchers (integration)', () => {
  const { call } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  it('issues a voucher with no ticket behind it and nothing in the till', async () => {
    const before = (await call('GET', '/cash/current')).body as CurrentCash;
    const res = await call('POST', '/vouchers', {
      amountCents: 1500,
      reason: 'Retraso del pedido',
    });
    expect(res.status).toBe(201);
    const voucher = res.body as Voucher;
    expect(voucher.code).toMatch(/^VL-[A-HJKMNP-Z2-9]{6}$/);
    expect(voucher).toMatchObject({
      amountCents: 1500,
      balanceCents: 1500,
      issuedBy: null,
      compensation: { reason: 'Retraso del pedido' },
      redemptions: [],
    });
    expect(voucher.expiresAt).toEqual(expect.any(String));

    const found = (await call('GET', `/vouchers/${voucher.code}`)).body as Voucher;
    expect(found.id).toBe(voucher.id);
    const after = (await call('GET', '/cash/current')).body as CurrentCash;
    expect(after.totals).toEqual(before.totals);
  });

  it('refuses an amount of zero, below zero or over the limit', async () => {
    expect((await call('POST', '/vouchers', { amountCents: 0 })).status).toBe(400);
    expect((await call('POST', '/vouchers', { amountCents: -100 })).status).toBe(400);
    expect((await call('POST', '/vouchers', { amountCents: 1_000_01 })).status).toBe(400);
  });

  it('counts what it pays for apart from the sales of the close', async () => {
    const product = (
      await call('POST', '/stock/products', { name: 'Compensado', quantity: 10, priceCents: 2000 })
    ).body as Product;
    const voucher = (await call('POST', '/vouchers', { amountCents: 500 })).body as Voucher;
    const before = (await call('GET', '/cash/current')).body as CurrentCash;

    const ticket = (
      await call('POST', '/tickets', {
        lines: [{ productId: product.id, quantity: 1 }],
        voucher: { code: voucher.code },
        payment: 'card',
      })
    ).body as Ticket;
    expect(ticket.voucherPaid).toMatchObject({ amountCents: 500, compensation: true });

    const after = (await call('GET', '/cash/current')).body as CurrentCash;
    expect(after.totals.compensationCents).toBe((before.totals.compensationCents ?? 0) + 500);
    expect(after.totals.voucherPaidCents).toBe(before.totals.voucherPaidCents);
    expect(after.totals.cardCents).toBe(before.totals.cardCents + 1500);
    expect(after.expectedCents).toBe(before.expectedCents);
  });

  it('lists the vouchers newest first, by kind', async () => {
    const all = (await call('GET', '/vouchers')).body as Voucher[];
    expect(all.length).toBeGreaterThanOrEqual(2);
    const times = all.map((v) => v.createdAt);
    expect([...times].sort().reverse()).toEqual(times);

    const compensation = (await call('GET', '/vouchers?kind=compensation')).body as Voucher[];
    expect(compensation.length).toBe(all.length);
    expect(compensation.every((v) => v.compensation)).toBe(true);
  });
});
