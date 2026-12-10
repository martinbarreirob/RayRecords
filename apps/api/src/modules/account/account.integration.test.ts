import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PASSWORD, createHarness, type Harness, type TestUser } from '../../test/harness';
import { LOCKOUT_MS, MAX_FAILED_LOGINS } from '../auth/lockout';
import { hashToken } from '../auth/sessions';

const h = await createHarness();

const NEW_PASSWORD = 'otra clave bastante larga';

// Each test signs users in (scrypt) and opens their collections: slow when every suite runs at once.
describe.skipIf(!h)('own account and sign-in security (integration)', { timeout: 30_000 }, () => {
  const harness = h ?? ({} as Harness);
  const users = () => harness.database.collections.users;
  const userDoc = (username: string) => users().findOne({ username });
  let admin: TestUser;

  beforeAll(async () => {
    admin = await harness.createUser('jefa', undefined, { role: 'admin' });
  });

  afterAll(async () => {
    await h?.close();
  });

  describe('profile', () => {
    it('shows the own profile without the internal note', async () => {
      await users().updateOne({ username: 'martin' }, { $set: { notes: 'internal only' } });
      const profile = await harness.call('GET', '/account');
      expect(profile.status).toBe(200);
      expect(profile.body).toMatchObject({ username: 'martin', role: 'user' });
      expect(profile.body).not.toHaveProperty('notes');
      expect(JSON.stringify(profile.body)).not.toContain('internal only');
    });

    it('edits the contact data, lowercases the email and clears a field with null', async () => {
      const saved = await harness.call('PATCH', '/account', {
        displayName: 'Martín',
        email: 'Martin@Example.COM',
        phone: '+34 600 000 000',
        address: {
          line1: 'Calle Real 1',
          postalCode: '15001',
          city: 'A Coruña',
          country: 'España',
        },
      });
      expect(saved.status).toBe(200);
      expect(saved.body).toMatchObject({ displayName: 'Martín', email: 'martin@example.com' });
      expect((await harness.call('GET', '/auth/me')).body).toMatchObject({
        displayName: 'Martín',
        email: 'martin@example.com',
      });

      const cleared = await harness.call('PATCH', '/account', { phone: null });
      expect(cleared.body).not.toHaveProperty('phone');
      expect((await userDoc('martin'))!.updatedAt).toBeInstanceOf(Date);
    });

    it('cannot set the internal note, the role or the services', async () => {
      await harness.call('PATCH', '/account', {
        displayName: 'Martín',
        notes: 'hacked',
        role: 'admin',
        services: ['personal'],
      });
      const doc = await userDoc('martin');
      expect(doc!.notes).toBe('internal only');
      expect(doc!.role).toBeUndefined();
      expect(doc!.services).toBeUndefined();
    });

    it('refuses an email already used by another account (409) and invalid data (400)', async () => {
      await admin.call('PATCH', '/account', { email: 'jefa@example.com' });
      const taken = await harness.call('PATCH', '/account', { email: 'JEFA@example.com' });
      expect(taken.status).toBe(409);
      expect(taken.body.error.code).toBe('email_taken');
      expect((await harness.call('PATCH', '/account', { phone: 'abc' })).status).toBe(400);
      expect((await harness.call('PATCH', '/account', {})).status).toBe(400);
    });
  });

  describe('changing the own password', () => {
    it('refuses a wrong current password and weak new ones', async () => {
      const wrong = await harness.call('POST', '/account/password', {
        currentPassword: 'not it at all',
        newPassword: NEW_PASSWORD,
      });
      expect(wrong.status).toBe(400);
      expect(wrong.body.error.code).toBe('invalid_password');

      for (const weak of ['short', 'martin para siempre', 'password1234', PASSWORD]) {
        const response = await harness.call('POST', '/account/password', {
          currentPassword: PASSWORD,
          newPassword: weak,
        });
        expect(response.status, weak).toBe(400);
        expect(response.body.error.code).toBe('weak_password');
        expect(response.body.error.details[0].path).toBe('newPassword');
      }
    });

    it('changes it, keeps the current session and closes the others', async () => {
      const other = await harness.createUser('cambia');
      const second = await harness.signIn('cambia');
      const changed = await other.call('POST', '/account/password', {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      });
      expect(changed.status).toBe(204);
      expect((await other.call('GET', '/auth/me')).status).toBe(200);
      expect((await second.call('GET', '/auth/me')).status).toBe(401);
      expect((await harness.login('cambia', PASSWORD)).statusCode).toBe(401);
      expect((await harness.login('cambia', NEW_PASSWORD)).statusCode).toBe(200);
      expect((await userDoc('cambia'))!.passwordChangedAt).toBeInstanceOf(Date);
    });
  });

  describe('sessions', () => {
    it('lists the own sessions with a public id that is not the token hash', async () => {
      const user = await harness.createUser('sesiones');
      await harness.signIn('sesiones');
      const list = await user.call('GET', '/account/sessions');
      expect(list.status).toBe(200);
      expect(list.body).toHaveLength(2);
      expect(list.body.filter((s: { current: boolean }) => s.current)).toHaveLength(1);
      const stored = await harness.database.collections.sessions
        .find({ userId: (await userDoc('sesiones'))!._id })
        .toArray();
      const hashes = stored.map((s) => s._id);
      for (const session of list.body) expect(hashes).not.toContain(session.id);
      expect(hashes).toContain(hashToken(user.cookie.split('=')[1]!));
    });

    it('closes another session but not the current one', async () => {
      const user = await harness.createUser('cierra');
      const other = await harness.signIn('cierra');
      const list = (await user.call('GET', '/account/sessions')).body;
      const current = list.find((s: { current: boolean }) => s.current);
      const notCurrent = list.find((s: { current: boolean }) => !s.current);

      const refused = await user.call('DELETE', `/account/sessions/${current.id}`);
      expect(refused.status).toBe(400);
      expect(refused.body.error.code).toBe('current_session');
      expect((await user.call('DELETE', '/account/sessions/nope')).status).toBe(404);

      expect((await user.call('DELETE', `/account/sessions/${notCurrent.id}`)).status).toBe(204);
      expect((await other.call('GET', '/auth/me')).status).toBe(401);
      expect((await user.call('GET', '/auth/me')).status).toBe(200);
    });

    it('cannot close the sessions of another user', async () => {
      const victim = await harness.createUser('victima');
      const victimSession = (await victim.call('GET', '/account/sessions')).body[0];
      expect((await harness.call('DELETE', `/account/sessions/${victimSession.id}`)).status).toBe(
        404,
      );
      expect((await victim.call('GET', '/auth/me')).status).toBe(200);
    });

    it('closes all the other sessions at once', async () => {
      const user = await harness.createUser('todas');
      const a = await harness.signIn('todas');
      const b = await harness.signIn('todas');
      const closed = await user.call('POST', '/account/sessions/revoke-others');
      expect(closed.body).toEqual({ closed: 2 });
      expect((await a.call('GET', '/auth/me')).status).toBe(401);
      expect((await b.call('GET', '/auth/me')).status).toBe(401);
      expect((await user.call('GET', '/auth/me')).status).toBe(200);
    });
  });

  describe('lockout', () => {
    it(`locks the account after ${MAX_FAILED_LOGINS} failures, without telling, until it expires`, async () => {
      await harness.createUser('torpe');
      for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
        expect((await harness.login('torpe', 'wrong password!!')).statusCode).toBe(401);
      }
      expect((await userDoc('torpe'))!.failedLogins).toBe(MAX_FAILED_LOGINS - 1);
      const fifth = await harness.login('torpe', 'wrong password!!');
      const doc = await userDoc('torpe');
      expect(doc!.lockedUntil!.getTime()).toBeGreaterThan(Date.now() + LOCKOUT_MS - 60_000);

      // The right password now gets the same generic answer.
      const locked = await harness.login('torpe', PASSWORD);
      expect(locked.statusCode).toBe(401);
      expect(locked.json()).toEqual(fifth.json());

      const actions = await harness.database.collections.auditEvents
        .find({ targetUsername: 'torpe' })
        .map((e) => e.action)
        .toArray();
      expect(actions).toContain('login.locked');

      await users().updateOne(
        { username: 'torpe' },
        { $set: { lockedUntil: new Date(Date.now() - 1) } },
      );
      expect((await harness.login('torpe', PASSWORD)).statusCode).toBe(200);
    });

    it('accepts the username in another case when the stored one is lowercase', async () => {
      await harness.createUser('minusculas');
      expect((await harness.login('Minusculas', PASSWORD)).statusCode).toBe(200);
    });

    it('resets the counter on a successful login and sets lastLoginAt', async () => {
      await harness.createUser('olvidadizo');
      await harness.login('olvidadizo', 'wrong password!!');
      await harness.login('olvidadizo', 'wrong password!!');
      expect((await userDoc('olvidadizo'))!.failedLogins).toBe(2);
      expect((await harness.login('olvidadizo', PASSWORD)).statusCode).toBe(200);
      const doc = await userDoc('olvidadizo');
      expect(doc!.failedLogins).toBeUndefined();
      expect(doc!.lastLoginAt).toBeInstanceOf(Date);
    });

    it('counts wrong current passwords of the password change and closes every session on lock', async () => {
      const user = await harness.createUser('robada');
      const other = await harness.signIn('robada');
      const wrong = { currentPassword: 'no es la actual pero larga', newPassword: NEW_PASSWORD };
      for (let i = 0; i < MAX_FAILED_LOGINS - 1; i++) {
        const response = await user.call('POST', '/account/password', wrong);
        expect(response.status).toBe(400);
        expect(response.body.error.code).toBe('invalid_password');
      }
      const last = await user.call('POST', '/account/password', wrong);
      expect(last.status).toBe(401);
      expect(last.body.error.code).toBe('account_locked');
      const doc = await userDoc('robada');
      expect(doc!.lockedUntil).toBeInstanceOf(Date);
      expect(await harness.database.collections.sessions.countDocuments({ userId: doc!._id })).toBe(
        0,
      );
      expect((await user.call('GET', '/auth/me')).status).toBe(401);
      expect((await other.call('GET', '/auth/me')).status).toBe(401);
      expect((await harness.login('robada', PASSWORD)).statusCode).toBe(401);
      expect(
        await harness.database.collections.auditEvents.countDocuments({
          action: 'login.locked',
          targetUsername: 'robada',
        }),
      ).toBe(1);
    });

    it('resets the count when the current password is right', async () => {
      const user = await harness.createUser('acierta');
      await user.call('POST', '/account/password', {
        currentPassword: 'no es la actual pero larga',
        newPassword: NEW_PASSWORD,
      });
      expect((await userDoc('acierta'))!.failedLogins).toBe(1);
      await user.call('POST', '/account/password', {
        currentPassword: PASSWORD,
        newPassword: NEW_PASSWORD,
      });
      expect((await userDoc('acierta'))!.failedLogins).toBeUndefined();
    });

    it('ignores X-Forwarded-For from a client that is not a trusted proxy', async () => {
      const statuses: number[] = [];
      for (let i = 0; i < 12; i++) {
        const response = await harness.app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: '203.0.113.50',
          headers: { 'x-forwarded-for': `198.51.100.${i + 1}` },
          payload: { username: 'nadie', password: 'cualquiera' },
        });
        statuses.push(response.statusCode);
      }
      expect(statuses).toContain(429);
      // Behind a trusted proxy (a private peer), the forwarded address is the client.
      const proxied = await harness.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: '172.18.0.5',
        headers: { 'x-forwarded-for': '198.51.100.99' },
        payload: { username: 'nadie', password: 'cualquiera' },
      });
      expect(proxied.statusCode).toBe(401);
    });

    it('can be lifted by an admin', async () => {
      await harness.createUser('bloqueado');
      for (let i = 0; i < MAX_FAILED_LOGINS; i++)
        await harness.login('bloqueado', 'wrong password!!');
      const id = (await userDoc('bloqueado'))!._id.toHexString();
      expect((await admin.call('GET', `/admin/users/${id}`)).body.locked).toBe(true);
      const unlocked = await admin.call('POST', `/admin/users/${id}/unlock`);
      expect(unlocked.status).toBe(200);
      expect(unlocked.body).toMatchObject({ locked: false, failedLogins: 0 });
      expect((await harness.login('bloqueado', PASSWORD)).statusCode).toBe(200);
    });
  });

  describe('disabled accounts', () => {
    it('answer 403 only after the right password, and 401 otherwise', async () => {
      const user = await harness.createUser('inactiva');
      const id = (await userDoc('inactiva'))!._id.toHexString();
      expect((await admin.call('PATCH', `/admin/users/${id}`, { status: 'disabled' })).status).toBe(
        200,
      );
      // Disabling closed the session.
      expect((await user.call('GET', '/auth/me')).status).toBe(401);

      const right = await harness.login('inactiva', PASSWORD);
      expect(right.statusCode).toBe(403);
      expect(right.json().error.code).toBe('account_disabled');
      expect(right.cookies).toHaveLength(0);
      const wrong = await harness.login('inactiva', 'wrong password!!');
      expect(wrong.statusCode).toBe(401);
      expect(wrong.json().error.code).toBe('invalid_credentials');

      expect((await admin.call('PATCH', `/admin/users/${id}`, { status: 'active' })).status).toBe(
        200,
      );
      expect((await harness.login('inactiva', PASSWORD)).statusCode).toBe(200);
    });

    it('refuse a session that survived the disabling', async () => {
      const user = await harness.createUser('superviviente');
      await users().updateOne({ username: 'superviviente' }, { $set: { status: 'disabled' } });
      expect((await user.call('GET', '/auth/me')).status).toBe(401);
    });
  });

  describe('forced password change', () => {
    it('blocks everything but /auth/me, logout and the change until it is done', async () => {
      const user = await harness.createUser('temporal');
      const id = (await userDoc('temporal'))!._id.toHexString();
      const set = await admin.call('POST', `/admin/users/${id}/password`, {
        password: 'clave provisional larga',
      });
      expect(set.status).toBe(200);
      // Every session was closed: sign in with the temporary password.
      expect((await user.call('GET', '/auth/me')).status).toBe(401);
      const temp = await harness.signIn('temporal', 'clave provisional larga');

      const me = await temp.call('GET', '/auth/me');
      expect(me.status).toBe(200);
      expect(me.body.mustChangePassword).toBe(true);
      for (const [method, url] of [
        ['GET', '/lists'],
        ['GET', '/account'],
        ['GET', '/account/sessions'],
        ['POST', '/capture'],
      ] as const) {
        const response = await temp.call(
          method,
          url,
          method === 'POST' ? { text: 'x' } : undefined,
        );
        expect(response.status, url).toBe(403);
        expect(response.body.error.code).toBe('password_change_required');
      }

      const changed = await temp.call('POST', '/account/password', {
        currentPassword: 'clave provisional larga',
        newPassword: NEW_PASSWORD,
      });
      expect(changed.status).toBe(204);
      expect((await temp.call('GET', '/auth/me')).body.mustChangePassword).toBe(false);
      expect((await temp.call('GET', '/lists')).status).toBe(200);
    });

    it('still lets the user sign out', async () => {
      await harness.createUser('saliente');
      await users().updateOne({ username: 'saliente' }, { $set: { mustChangePassword: true } });
      const user = await harness.signIn('saliente');
      expect((await user.call('POST', '/auth/logout')).status).toBe(204);
    });
  });

  describe('one-time password links', () => {
    const tokenOf = (url: string) => new URL(url).searchParams.get('token')!;
    const publicCall = async (method: 'GET' | 'POST', token: string, payload?: object) => {
      const response = await harness.app.inject({
        method,
        url: `/api/auth/password-token/${token}`,
        ...(payload && { payload }),
      });
      return {
        status: response.statusCode,
        body: response.body ? JSON.parse(response.body) : null,
      };
    };

    it('resets the password with a link, closes the sessions and does not sign in', async () => {
      const user = await harness.createUser('reset');
      const id = (await userDoc('reset'))!._id.toHexString();
      const link = await admin.call('POST', `/admin/users/${id}/reset-link`);
      expect(link.status).toBe(200);
      expect(link.body.url).toContain('/restablecer?token=');
      const expiresIn = new Date(link.body.expiresAt).getTime() - Date.now();
      expect(expiresIn).toBeGreaterThan(23 * 60 * 60 * 1000);
      expect(expiresIn).toBeLessThanOrEqual(24 * 60 * 60 * 1000);

      const token = tokenOf(link.body.url);
      // Only the hash is stored.
      expect(await harness.database.collections.passwordTokens.findOne({ _id: token })).toBeNull();
      expect(
        await harness.database.collections.passwordTokens.findOne({ _id: hashToken(token) }),
      ).not.toBeNull();

      const info = await publicCall('GET', token);
      expect(info.status).toBe(200);
      expect(info.body).toMatchObject({ purpose: 'reset', username: 'reset' });

      const weak = await publicCall('POST', token, { password: 'reset reset reset' });
      expect(weak.status).toBe(400);
      expect(weak.body.error.code).toBe('weak_password');

      const used = await harness.app.inject({
        method: 'POST',
        url: `/api/auth/password-token/${token}`,
        payload: { password: NEW_PASSWORD },
      });
      expect(used.statusCode).toBe(204);
      expect(used.cookies).toHaveLength(0);
      expect((await user.call('GET', '/auth/me')).status).toBe(401);
      expect((await harness.login('reset', NEW_PASSWORD)).statusCode).toBe(200);

      // A link works once.
      const again = await publicCall('POST', token, { password: 'y otra clave más larga' });
      expect(again.status).toBe(410);
      expect(again.body.error.code).toBe('token_used');
      expect((await publicCall('GET', token)).status).toBe(410);
    });

    it('voids the earlier unused link when a new one is made', async () => {
      await harness.createUser('dos-enlaces');
      const id = (await userDoc('dos-enlaces'))!._id.toHexString();
      const first = tokenOf((await admin.call('POST', `/admin/users/${id}/reset-link`)).body.url);
      const second = tokenOf((await admin.call('POST', `/admin/users/${id}/reset-link`)).body.url);
      expect((await publicCall('GET', first)).status).toBe(404);
      expect((await publicCall('GET', second)).status).toBe(200);
    });

    it('refuses an expired link (410) and an unknown one (404)', async () => {
      await harness.createUser('caducado');
      const id = (await userDoc('caducado'))!._id.toHexString();
      const token = tokenOf((await admin.call('POST', `/admin/users/${id}/reset-link`)).body.url);
      await harness.database.collections.passwordTokens.updateOne(
        { _id: hashToken(token) },
        { $set: { expiresAt: new Date(Date.now() - 1000) } },
      );
      const expired = await publicCall('POST', token, { password: NEW_PASSWORD });
      expect(expired.status).toBe(410);
      expect(expired.body.error.code).toBe('token_expired');
      expect((await publicCall('GET', 'no-such-token')).status).toBe(404);
      expect((await harness.login('caducado', PASSWORD)).statusCode).toBe(200);
    });

    it('lifts a forced change and a lockout when the link sets the password', async () => {
      await harness.createUser('ambos');
      await users().updateOne(
        { username: 'ambos' },
        { $set: { mustChangePassword: true, lockedUntil: new Date(Date.now() + LOCKOUT_MS) } },
      );
      const id = (await userDoc('ambos'))!._id.toHexString();
      const token = tokenOf((await admin.call('POST', `/admin/users/${id}/reset-link`)).body.url);
      expect((await publicCall('POST', token, { password: NEW_PASSWORD })).status).toBe(204);
      const doc = await userDoc('ambos');
      expect(doc!.mustChangePassword).toBeUndefined();
      expect(doc!.lockedUntil).toBeUndefined();
    });
  });
});
