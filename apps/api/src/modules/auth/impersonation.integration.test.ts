import { IMPERSONATION_MINUTES, SESSION_VIEW_HEADER } from '@rayrecords/shared';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness, type TestUser } from '../../test/harness';

const h = await createHarness();

describe.skipIf(!h)('viewing the app as another user (integration)', { timeout: 30_000 }, () => {
  const harness = h ?? ({} as Harness);
  const c = () => harness.database.collections;
  const idOf = async (username: string) =>
    (await c().users.findOne({ username }))!._id.toHexString();

  let admin: TestUser;
  let adminId: string;
  let ana: TestUser;
  let anaId: string;

  beforeAll(async () => {
    admin = await harness.createUser('boss', 'boss_', { role: 'admin' });
    adminId = await idOf('boss');
    ana = await harness.createUser('ana', 'ana_', { services: ['personal'] });
    anaId = await idOf('ana');
    await ana.call('POST', '/lists', { name: 'De Ana', kind: 'free' });
    await admin.call('POST', '/lists', { name: 'Del admin', kind: 'free' });
  });

  afterAll(async () => {
    await h?.close();
  });

  // Every test starts as the admin, with nothing being viewed.
  beforeEach(async () => {
    await admin.call('DELETE', '/auth/impersonation');
    await c().users.updateOne(
      { username: 'ana' },
      { $unset: { status: '' }, $set: { role: 'user' } },
    );
  });

  const start = (id: string, allowWrites?: boolean) =>
    admin.call(
      'POST',
      `/admin/users/${id}/impersonate`,
      allowWrites === undefined ? {} : { allowWrites },
    );
  const listNames = async (user: TestUser) =>
    ((await user.call('GET', '/lists')).body as { name: string }[]).map((list) => list.name);

  it('answers as the user, with their data and services, read-only by default', async () => {
    const started = await start(anaId);
    expect(started.status).toBe(200);
    expect(started.body).toMatchObject({
      id: anaId,
      username: 'ana',
      role: 'user',
      services: ['personal'],
      impersonation: { by: { id: adminId, username: 'boss' }, allowWrites: false },
    });
    const minutes =
      (Date.parse(started.body.impersonation.expiresAt) -
        Date.parse(started.body.impersonation.startedAt)) /
      60_000;
    expect(minutes).toBe(IMPERSONATION_MINUTES);

    expect((await admin.call('GET', '/auth/me')).body).toMatchObject({
      id: anaId,
      impersonation: { allowWrites: false },
    });
    expect(await listNames(admin)).toEqual(['De Ana']);
    // Her services, not the admin's.
    expect((await admin.call('GET', '/stock/products')).status).toBe(403);

    const write = await admin.call('POST', '/lists', { name: 'Intruso', kind: 'free' });
    expect(write.status).toBe(403);
    expect(write.body.error.code).toBe('impersonation_read_only');
    expect(await listNames(ana)).toEqual(['De Ana']);
  });

  it('lets the admin change the data when allowed, and logs each change', async () => {
    await start(anaId, true);
    const created = await admin.call('POST', '/lists', { name: 'Arreglada', kind: 'free' });
    expect(created.status).toBe(201);
    expect(await listNames(ana)).toContain('Arreglada');

    const writes = await c()
      .auditEvents.find({ action: 'impersonation.write' })
      .sort({ _id: -1 })
      .limit(1)
      .toArray();
    expect(writes[0]).toMatchObject({
      actorUsername: 'boss',
      targetUsername: 'ana',
      details: { method: 'POST', route: '/api/lists', httpStatus: 201 },
    });
    // A refused change is not logged as one.
    const before = await c().auditEvents.countDocuments({ action: 'impersonation.write' });
    await admin.call('POST', '/lists', { name: '' });
    expect(await c().auditEvents.countDocuments({ action: 'impersonation.write' })).toBe(before);
  });

  it('never reaches the administration or the account of the user', async () => {
    await start(anaId, true);
    const adminArea = await admin.call('GET', '/admin/users');
    expect(adminArea.status).toBe(403);
    expect(adminArea.body.error.code).toBe('impersonation_forbidden');
    // Not even to view a third account from inside this one.
    expect((await admin.call('POST', `/admin/users/${adminId}/impersonate`, {})).status).toBe(403);

    for (const [method, url, body] of [
      ['PATCH', '/auth/me', { theme: 'dark' }],
      ['POST', '/account/password', { currentPassword: 'x', newPassword: 'y' }],
      ['POST', '/account/sessions/revoke-others', {}],
    ] as const) {
      const response = await admin.call(method, url, body);
      expect(response.status, `${method} ${url}`).toBe(403);
      expect(response.body.error.code).toBe('impersonation_forbidden');
    }
    // Reading is what she sees.
    expect((await admin.call('GET', '/account')).status).toBe(200);
  });

  it('says in every answer whose app the session shows, refusals included', async () => {
    expect((await admin.call('GET', '/lists')).headers[SESSION_VIEW_HEADER]).toBe(adminId);
    await start(anaId);
    const viewed = `${anaId} as-viewed-by ${adminId}`;
    expect((await admin.call('GET', '/lists')).headers[SESSION_VIEW_HEADER]).toBe(viewed);
    const refused = await admin.call('GET', '/admin/users');
    expect(refused.status).toBe(403);
    expect(refused.headers[SESSION_VIEW_HEADER]).toBe(viewed);
    // Her own session says only her.
    expect((await ana.call('GET', '/lists')).headers[SESSION_VIEW_HEADER]).toBe(anaId);
  });

  it('ends by hand: the session is the admin again and both ends are logged', async () => {
    await start(anaId);
    const ended = await admin.call('DELETE', '/auth/impersonation');
    expect(ended.status).toBe(200);
    expect(ended.body).toMatchObject({ id: adminId, role: 'admin' });
    expect(ended.body.impersonation).toBeUndefined();
    expect(await listNames(admin)).toEqual(['Del admin']);

    const [end, begin] = await c()
      .auditEvents.find({ action: { $in: ['impersonation.start', 'impersonation.end'] } })
      .sort({ _id: -1 })
      .limit(2)
      .toArray();
    expect(begin).toMatchObject({
      action: 'impersonation.start',
      actorUsername: 'boss',
      targetUsername: 'ana',
      details: { allowWrites: false, minutes: IMPERSONATION_MINUTES },
    });
    expect(end).toMatchObject({
      action: 'impersonation.end',
      actorUsername: 'boss',
      targetUsername: 'ana',
      details: { reason: 'stopped' },
    });
    // Ending again is harmless.
    expect((await admin.call('DELETE', '/auth/impersonation')).body).toMatchObject({ id: adminId });
  });

  it('ends on its own when it expires, refusing a request meant for the user', async () => {
    await start(anaId, true);
    await c().sessions.updateMany(
      { 'impersonation.userId': { $exists: true } },
      { $set: { 'impersonation.expiresAt': new Date(Date.now() - 1000) } },
    );
    // Several requests find it ended at once: one end in the log.
    const before = await c().auditEvents.countDocuments({ action: 'impersonation.end' });
    const [late] = await Promise.all([
      admin.call('POST', '/lists', { name: 'Tarde', kind: 'free' }),
      admin.call('GET', '/lists'),
      admin.call('GET', '/calendar'),
    ]);
    expect(late.status).toBe(409);
    expect(late.body.error.code).toBe('impersonation_ended');
    // The answer already says the session is the admin's again, so the page opens their app.
    expect(late.headers[SESSION_VIEW_HEADER]).toBe(adminId);
    expect(await c().auditEvents.countDocuments({ action: 'impersonation.end' })).toBe(before + 1);
    // It did not land on the admin's data either.
    expect(await listNames(admin)).toEqual(['Del admin']);
    expect(await listNames(ana)).not.toContain('Tarde');
    const end = await c().auditEvents.findOne(
      { action: 'impersonation.end' },
      { sort: { _id: -1 } },
    );
    expect(end).toMatchObject({ actorUsername: 'boss', details: { reason: 'expired' } });
  });

  it('ends when the user is disabled meanwhile, while /auth/me answers the admin', async () => {
    await start(anaId);
    await c().users.updateOne({ username: 'ana' }, { $set: { status: 'disabled' } });
    const me = await admin.call('GET', '/auth/me');
    expect(me.status).toBe(200);
    expect(me.body).toMatchObject({ id: adminId });
    expect(me.body.impersonation).toBeUndefined();
  });

  it('refuses oneself, other admins and disabled accounts', async () => {
    expect((await start(adminId)).body.error.code).toBe('cannot_impersonate_self');
    await harness.createUser('other-admin', 'admin2_', { role: 'admin' });
    expect((await start(await idOf('other-admin'))).body.error.code).toBe(
      'cannot_impersonate_admin',
    );
    await c().users.updateOne({ username: 'ana' }, { $set: { status: 'disabled' } });
    const disabled = await start(anaId);
    expect(disabled.status).toBe(409);
    expect(disabled.body.error.code).toBe('cannot_impersonate_disabled');
  });

  it('is only for admins', async () => {
    const response = await ana.call('POST', `/admin/users/${adminId}/impersonate`, {});
    expect(response.status).toBe(403);
    expect(response.body.error.code).toBe('admin_only');
  });

  it('hides a pending password change of the user from the view', async () => {
    await c().users.updateOne({ username: 'ana' }, { $set: { mustChangePassword: true } });
    try {
      await start(anaId);
      expect((await admin.call('GET', '/auth/me')).body.mustChangePassword).toBe(false);
      expect((await admin.call('GET', '/lists')).status).toBe(200);
    } finally {
      await c().users.updateOne({ username: 'ana' }, { $unset: { mustChangePassword: '' } });
    }
  });

  it('logging out closes the admin session, logged as the admin', async () => {
    const second = await harness.signIn('boss');
    await second.call('POST', `/admin/users/${anaId}/impersonate`, {});
    expect((await second.call('POST', '/auth/logout')).status).toBe(204);
    const logout = await c().auditEvents.findOne({ action: 'logout' }, { sort: { _id: -1 } });
    expect(logout).toMatchObject({ actorUsername: 'boss', targetUsername: 'boss' });
    expect((await second.call('GET', '/auth/me')).status).toBe(401);
  });
});
