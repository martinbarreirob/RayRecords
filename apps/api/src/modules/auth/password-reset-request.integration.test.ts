import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  PASSWORD,
  createHarness,
  freshAddress,
  type Harness,
  type TestUser,
} from '../../test/harness';

const h = await createHarness();

const NEW_PASSWORD = 'otra contraseña bastante larga';

describe.skipIf(!h)('password reset requests (integration)', { timeout: 30_000 }, () => {
  const harness = h ?? ({} as Harness);
  const c = () => harness.database.collections;
  const docOf = async (username: string) => (await c().users.findOne({ username }))!;
  const idOf = async (username: string) => (await docOf(username))._id.toHexString();
  let root: TestUser;

  /**
   * The endpoint answers before it writes (so the timing does not tell whether the user exists):
   * the helper gives the writes a moment to land before the test reads them.
   */
  const request = async (username: string, remoteAddress = freshAddress()) => {
    const response = await harness.app.inject({
      method: 'POST',
      url: '/api/auth/password-reset-request',
      remoteAddress,
      payload: { username },
    });
    await new Promise((resolve) => setTimeout(resolve, 150));
    return response;
  };

  const auditsOf = async (username: string) =>
    c()
      .auditEvents.find({ action: 'password.reset_requested', targetUsername: username })
      .toArray();

  beforeAll(async () => {
    root = await harness.createUser('root', undefined, { role: 'admin' });
  });

  afterAll(async () => {
    await h?.close();
  });

  it('answers an unknown and an existing user the same way, and stores only the real one', async () => {
    await harness.createUser('ana', 'ana_');
    const unknown = await request('nobody');
    const known = await request('ANA');
    for (const response of [unknown, known]) {
      expect(response.statusCode).toBe(204);
      expect(response.body).toBe('');
    }

    const doc = await docOf('ana');
    expect(doc.passwordResetRequestedAt).toBeInstanceOf(Date);
    const [event, ...rest] = await auditsOf('ana');
    expect(rest).toHaveLength(0);
    expect(event).toMatchObject({ targetId: doc._id, targetUsername: 'ana' });
    // Anyone can type a username: the request is not attributed to the account.
    expect(event!.actorId).toBeUndefined();
    expect(await c().auditEvents.countDocuments({ action: 'password.reset_requested' })).toBe(1);
  });

  it('a repeated request refreshes the date and is audited at most once an hour', async () => {
    const before = (await docOf('ana')).passwordResetRequestedAt!;
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await request('ana')).statusCode).toBe(204);
    const after = (await docOf('ana')).passwordResetRequestedAt!;
    expect(after.getTime()).toBeGreaterThan(before.getTime());
    expect(await auditsOf('ana')).toHaveLength(1);

    // Two hours later it is audited again.
    await c().users.updateOne(
      { username: 'ana' },
      { $set: { passwordResetRequestedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
    );
    await request('ana');
    expect(await auditsOf('ana')).toHaveLength(2);
  });

  it('a disabled account stores nothing', async () => {
    await harness.createUser('off', 'off_');
    await c().users.updateOne({ username: 'off' }, { $set: { status: 'disabled' } });
    expect((await request('off')).statusCode).toBe(204);
    expect((await docOf('off')).passwordResetRequestedAt).toBeUndefined();
    expect(await auditsOf('off')).toHaveLength(0);
  });

  it('the admin sees the pending requests in the list, the users table and the detail', async () => {
    const id = await idOf('ana');
    const pending = await root.call('GET', '/admin/password-reset-requests');
    expect(pending.status).toBe(200);
    expect(pending.body).toEqual([{ id, username: 'ana', requestedAt: expect.any(String) }]);

    const users = await root.call('GET', '/admin/users');
    const row = users.body.find((u: { username: string }) => u.username === 'ana');
    expect(row.passwordResetRequestedAt).toBe(pending.body[0].requestedAt);
    expect((await root.call('GET', `/admin/users/${id}`)).body.passwordResetRequestedAt).toBe(
      pending.body[0].requestedAt,
    );

    // A request stored before the account was disabled stays hidden while it is disabled.
    await c().users.updateOne(
      { username: 'off' },
      { $set: { passwordResetRequestedAt: new Date() } },
    );
    expect((await root.call('GET', '/admin/password-reset-requests')).body).toHaveLength(1);
    const off = (await root.call('GET', '/admin/users')).body.find(
      (u: { username: string }) => u.username === 'off',
    );
    expect(off.passwordResetRequestedAt).toBeUndefined();

    // Only admins.
    const ana = await harness.signIn('ana');
    expect((await ana.call('GET', '/admin/password-reset-requests')).status).toBe(403);
  });

  it('creating a reset link resolves the request', async () => {
    const id = await idOf('ana');
    const link = await root.call('POST', `/admin/users/${id}/reset-link`);
    expect(link.status).toBe(200);
    // The answer carries the account without the request, for the admin screen to show.
    expect(link.body.user).toMatchObject({ id, username: 'ana' });
    expect(link.body.user.passwordResetRequestedAt).toBeUndefined();
    expect((await docOf('ana')).passwordResetRequestedAt).toBeUndefined();
    expect((await root.call('GET', '/admin/password-reset-requests')).body).toEqual([]);
  });

  it('using a password link resolves a request made after it', async () => {
    const id = await idOf('ana');
    const link = await root.call('POST', `/admin/users/${id}/reset-link`);
    await request('ana');
    expect((await docOf('ana')).passwordResetRequestedAt).toBeDefined();
    const token = new URL(link.body.url).searchParams.get('token')!;
    const used = await harness.app.inject({
      method: 'POST',
      url: `/api/auth/password-token/${token}`,
      remoteAddress: freshAddress(),
      payload: { password: NEW_PASSWORD },
    });
    expect(used.statusCode).toBe(204);
    expect((await docOf('ana')).passwordResetRequestedAt).toBeUndefined();
  });

  it('a temporary password from an admin resolves the request', async () => {
    await harness.createUser('bea', 'bea_');
    await request('bea');
    expect((await docOf('bea')).passwordResetRequestedAt).toBeDefined();
    const set = await root.call('POST', `/admin/users/${await idOf('bea')}/password`, {
      password: NEW_PASSWORD,
    });
    expect(set.status).toBe(200);
    expect(set.body.passwordResetRequestedAt).toBeUndefined();
    expect((await docOf('bea')).passwordResetRequestedAt).toBeUndefined();
  });

  it('the user changing their own password resolves the request', async () => {
    const carla = await harness.createUser('carla', 'carla_');
    await request('carla');
    expect((await docOf('carla')).passwordResetRequestedAt).toBeDefined();
    const changed = await carla.call('POST', '/account/password', {
      currentPassword: PASSWORD,
      newPassword: NEW_PASSWORD,
    });
    expect(changed.status).toBe(204);
    expect((await docOf('carla')).passwordResetRequestedAt).toBeUndefined();
  });

  it('rate-limits requests per IP (429)', async () => {
    const address = freshAddress();
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await request('nobody', address)).statusCode);
    expect(statuses.slice(0, 5)).toEqual([204, 204, 204, 204, 204]);
    expect(statuses).toContain(429);
  });
});
