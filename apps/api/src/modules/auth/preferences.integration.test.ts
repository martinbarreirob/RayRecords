import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

// Its own file (and so its own app): the login rate limit of the auth suite is not spent here.
const h = await createHarness();

describe.skipIf(!h)('user preferences (integration)', () => {
  const { call } = h ?? ({} as Harness);

  afterAll(async () => {
    await h?.close();
  });

  it('uses the light theme until the user picks one', async () => {
    const me = await call('GET', '/auth/me');
    expect(me.body).toMatchObject({ username: 'martin', theme: 'light' });
  });

  it('is a plain user until the role is granted from the CLI', async () => {
    expect((await call('GET', '/auth/me')).body).toMatchObject({ role: 'user' });

    // What `set-role` does: the role is a field of the user, read on every request.
    await h!.database.collections.users.updateOne(
      { username: 'martin' },
      { $set: { role: 'admin' } },
    );
    expect((await call('GET', '/auth/me')).body).toMatchObject({ role: 'admin' });
    expect((await call('PATCH', '/auth/me', { theme: 'light' })).body).toMatchObject({
      role: 'admin',
    });
  });

  it('saves the chosen theme in the account, for every session', async () => {
    const saved = await call('PATCH', '/auth/me', { theme: 'dark' });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ username: 'martin', theme: 'dark' });
    expect((await call('GET', '/auth/me')).body).toMatchObject({ theme: 'dark' });

    // It is on the user, not on the session: a login from another device gets it too.
    const user = await h!.database.collections.users.findOne({ username: 'martin' });
    expect(user?.theme).toBe('dark');
    const login = await h!.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'martin', password: 'a long test password' },
    });
    expect(login.json()).toMatchObject({ theme: 'dark' });
  });

  it('saves high contrast apart from the theme', async () => {
    expect((await call('GET', '/auth/me')).body).toMatchObject({ contrast: false });
    const on = await call('PATCH', '/auth/me', { contrast: true });
    expect(on.status).toBe(200);
    // Only the field sent changes: the theme stays as it was.
    expect(on.body).toMatchObject({ theme: 'dark', contrast: true });
    expect((await call('GET', '/auth/me')).body).toMatchObject({ theme: 'dark', contrast: true });
    const user = await h!.database.collections.users.findOne({ username: 'martin' });
    expect(user).toMatchObject({ theme: 'dark', contrast: true });
  });

  it('answers with both preferences when they change one right after the other', async () => {
    await call('PATCH', '/auth/me', { theme: 'light', contrast: false });
    const theme = await call('PATCH', '/auth/me', { theme: 'dark' });
    expect(theme.body).toMatchObject({ theme: 'dark', contrast: false });
    const contrast = await call('PATCH', '/auth/me', { contrast: true });
    expect(contrast.body).toMatchObject({ theme: 'dark', contrast: true });

    // Sent together, the one stored last carries both: neither answer goes back to the old ones.
    await call('PATCH', '/auth/me', { theme: 'light', contrast: false });
    const both = await Promise.all([
      call('PATCH', '/auth/me', { theme: 'dark' }),
      call('PATCH', '/auth/me', { contrast: true }),
    ]);
    expect(both.map((res) => res.status)).toEqual([200, 200]);
    expect(both.some((res) => res.body.theme === 'dark' && res.body.contrast === true)).toBe(true);
    expect(both[0]!.body.theme).toBe('dark');
    expect(both[1]!.body.contrast).toBe(true);
    expect((await call('GET', '/auth/me')).body).toMatchObject({ theme: 'dark', contrast: true });
  });

  it('rejects an empty change and a contrast that is not a boolean', async () => {
    expect((await call('PATCH', '/auth/me', {})).status).toBe(400);
    expect((await call('PATCH', '/auth/me', { contrast: 'yes' })).status).toBe(400);
  });

  it('still accepts the system theme saved by older accounts', async () => {
    const back = await call('PATCH', '/auth/me', { theme: 'system' });
    expect(back.body).toMatchObject({ theme: 'system' });
  });

  it('rejects a theme that does not exist and a request without a session', async () => {
    expect((await call('PATCH', '/auth/me', { theme: 'sepia' })).status).toBe(400);
    const anonymous = await h!.app.inject({
      method: 'PATCH',
      url: '/api/auth/me',
      payload: { theme: 'dark' },
    });
    expect(anonymous.statusCode).toBe(401);
  });
});
