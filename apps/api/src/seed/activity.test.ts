import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';
import { buildActivity } from './activity';
import { SAMPLE_USERS } from './user';

const now = new Date('2026-12-10T10:00:00Z');
const admin = { id: new ObjectId(), username: 'demo' };
const users = SAMPLE_USERS.map((user) => ({ id: new ObjectId(), username: user.username }));

describe('sample activity', () => {
  it('is two weeks of history before the seed, oldest first, about the sample users', () => {
    const events = buildActivity(admin, users, now);
    expect(events.length).toBeGreaterThan(20);
    const times = events.map((event) => event.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => a - b));
    expect(times[0]).toBeGreaterThanOrEqual(now.getTime() - 15 * 86_400_000);
    expect(times.at(-1)).toBeLessThan(now.getTime());
    const ids = new Set([admin.id, ...users.map((user) => user.id)].map(String));
    for (const event of events) {
      if (event.actorId) expect(ids.has(String(event.actorId))).toBe(true);
      if (event.targetId) expect(ids.has(String(event.targetId))).toBe(true);
    }
  });

  it('covers the states the admin screens show', () => {
    const actions = new Set(buildActivity(admin, users, now).map((event) => event.action));
    for (const action of [
      'user.create',
      'login.success',
      'login.failed',
      'login.locked',
      'user.unlock',
      'user.disable',
      'user.services',
      'password.set_by_admin',
    ] as const) {
      expect(actions).toContain(action);
    }
  });

  it('leaves out events about users the seeder did not create', () => {
    const onlyAna = users.filter((user) => user.username === 'ana');
    const events = buildActivity(admin, onlyAna, now);
    const named = events.flatMap((event) => [event.actorUsername, event.targetUsername]);
    expect(new Set(named.filter(Boolean))).toEqual(new Set(['demo', 'ana']));
  });

  it('matches the sample users: the disabled one is marta, the temporary password is jorge', () => {
    const byName = new Map(SAMPLE_USERS.map((user) => [user.username, user]));
    expect(byName.get('marta')?.status).toBe('disabled');
    expect(byName.get('jorge')?.mustChangePassword).toBe(true);
    expect(byName.get('carmen')?.notes).toBeTruthy();
    // Every sample user has a prefix of their own: none points at the unprefixed data.
    expect(SAMPLE_USERS.every((user) => user.dataPrefix?.endsWith('_'))).toBe(true);
  });
});
