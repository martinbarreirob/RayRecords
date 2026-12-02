import { LOGO_MAX_PIXELS, LOGO_MAX_STORED_BYTES } from '@rayrecords/shared';
import { afterAll, describe, expect, it } from 'vitest';
import { demoBusiness } from '../../seed/business';
import { createHarness, type Harness } from '../../test/harness';
import { pngToDataUrl } from './png';

const h = await createHarness();

/** A PNG header with the given size, padded to `bytes`: enough for the checks of the route. */
function fakePng(width: number, height: number, bytes = 64): string {
  const buffer = Buffer.alloc(Math.max(bytes, 33));
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
  buffer.writeUInt32BE(13, 8);
  buffer.write('IHDR', 12, 'latin1');
  buffer.writeUInt32BE(width, 16);
  buffer.writeUInt32BE(height, 20);
  return pngToDataUrl(buffer);
}

describe.skipIf(!h)('business of the account (integration)', () => {
  const { call } = h ?? ({} as Harness);
  const texts = {
    name: ' Ray ',
    address: 'C/ Mayor 1',
    taxId: 'B123',
    footer: 'Gracias',
    giftDays: 15,
    giftNote: '',
    voucherDays: 180,
    voucherNote: '',
  };
  const logo = pngToDataUrl(Buffer.from(demoBusiness().logo!.buffer));

  afterAll(async () => {
    await h?.close();
  });

  it('starts empty', async () => {
    const res = await call('GET', '/business');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      name: '',
      address: '',
      taxId: '',
      footer: '',
      giftDays: 15,
      giftNote: '',
      voucherDays: 180,
      voucherNote: '',
      logo: '',
    });
  });

  it('saves the texts trimmed and the logo, and gives them back', async () => {
    const saved = await call('PUT', '/business', { ...texts, logo });
    expect(saved.status).toBe(200);
    expect(saved.body).toEqual({ ...texts, name: 'Ray', logo });
    expect((await call('GET', '/business')).body).toEqual({ ...texts, name: 'Ray', logo });

    // On the user as bytes, not as base64.
    const user = await h!.database.collections.users.findOne({ username: 'martin' });
    expect(user?.business?.logo?.buffer.length).toBeLessThan(logo.length);
  });

  it('removes the logo when it is saved empty, keeping the texts', async () => {
    const saved = await call('PUT', '/business', { ...texts, logo: '' });
    expect(saved.body).toMatchObject({ name: 'Ray', logo: '' });
  });

  it('saves the gift receipt settings and refuses a period out of range', async () => {
    const gift = { ...texts, giftDays: 30, giftNote: ' Cambios con este ticket ', logo: '' };
    const saved = await call('PUT', '/business', gift);
    expect(saved.body).toMatchObject({ giftDays: 30, giftNote: 'Cambios con este ticket' });
    expect((await call('GET', '/business')).body).toMatchObject({ giftDays: 30 });
    for (const giftDays of [-1, 366, 1.5]) {
      expect((await call('PUT', '/business', { ...gift, giftDays })).status).toBe(400);
    }
    await call('PUT', '/business', { ...texts, logo: '' });
  });

  it('keeps texts of several lines in Markdown and the voucher period in days', async () => {
    const footer = '**Gracias**\n\nCambios en 15 días\n- con ticket';
    const saved = await call('PUT', '/business', {
      ...texts,
      address: 'Calle 1\n28013 Madrid',
      footer,
      voucherDays: 90,
      logo: '',
    });
    expect(saved.body).toMatchObject({ address: 'Calle 1\n28013 Madrid', footer, voucherDays: 90 });
    for (const voucherDays of [-1, 1826, 2.5]) {
      expect((await call('PUT', '/business', { ...texts, voucherDays, logo: '' })).status).toBe(
        400,
      );
    }
    await call('PUT', '/business', { ...texts, logo: '' });
  });

  it('refuses what is not a PNG, is too heavy or too big, and a request without a session', async () => {
    const notPng = `data:image/png;base64,${Buffer.from('hello, I am not a picture').toString('base64')}`;
    expect((await call('PUT', '/business', { ...texts, logo: notPng })).status).toBe(400);
    expect(
      (await call('PUT', '/business', { ...texts, logo: 'data:image/jpeg;base64,AAAA' })).status,
    ).toBe(400);
    expect(
      (await call('PUT', '/business', { ...texts, logo: fakePng(LOGO_MAX_PIXELS + 1, 10) })).status,
    ).toBe(400);
    expect(
      (
        await call('PUT', '/business', {
          ...texts,
          logo: fakePng(10, 10, LOGO_MAX_STORED_BYTES + 1),
        })
      ).status,
    ).toBeGreaterThanOrEqual(400);

    const anonymous = await h!.app.inject({ method: 'GET', url: '/api/business' });
    expect(anonymous.statusCode).toBe(401);
  });
});
