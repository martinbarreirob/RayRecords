import { afterAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from '../../test/harness';

/*
 * The change of the own password is rate limited (spec §5) so a stolen session cannot be used to
 * guess the current password. A failing test here is a bug report.
 */

const h = await createHarness();

describe.skipIf(!h)(
  'own password change rate limit (tester, integration)',
  { timeout: 60_000 },
  () => {
    const harness = h ?? ({} as Harness);

    afterAll(async () => {
      await h?.close();
    });

    // A remote client (a public socket address, not a trusted proxy) that may write its own header.
    const CLIENT = '203.0.113.200';
    const attempt = (cookie: string, forwardedFor?: string, client = CLIENT) =>
      harness.app.inject({
        method: 'POST',
        url: '/api/account/password',
        remoteAddress: client,
        headers: { cookie, ...(forwardedFor && { 'x-forwarded-for': forwardedFor }) },
        payload: {
          currentPassword: 'no es la actual pero larga',
          newPassword: 'nueva clave muy larga',
        },
      });

    // Wrong current passwords also count toward the account lockout (5 in a row close the sessions),
    // so the 10 attempts that reach the per-address limit come from three accounts on one address.
    it('answers 429 after 10 wrong attempts from one address', async () => {
      const users = [
        await harness.createUser('limite', 'limite_'),
        await harness.createUser('limite2', 'limite2_'),
        await harness.createUser('limite3', 'limite3_'),
      ];
      const statuses: number[] = [];
      for (const [user, times] of [
        [users[0]!, 4],
        [users[1]!, 4],
        [users[2]!, 3],
      ] as const) {
        for (let i = 0; i < times; i++) statuses.push((await attempt(user.cookie)).statusCode);
      }
      expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
      expect(statuses[10]).toBe(429);
    });

    // The client address comes from X-Forwarded-For only when the peer is a trusted proxy: a remote
    // client writing a new value per request must still be limited. Same for the login and the links.
    it('cannot be escaped by sending a different X-Forwarded-For each time', async () => {
      const users = [
        await harness.createUser('spoof', 'spoof_'),
        await harness.createUser('spoof2', 'spoof2_'),
        await harness.createUser('spoof3', 'spoof3_'),
        await harness.createUser('spoof4', 'spoof4_'),
      ];
      const statuses: number[] = [];
      for (let i = 0; i < 15; i++) {
        const user = users[Math.floor(i / 4)]!;
        statuses.push(
          (await attempt(user.cookie, `198.51.100.${i + 1}`, '203.0.113.201')).statusCode,
        );
      }
      expect(statuses).toContain(429);
    });
  },
);
