import { describe, expect, it } from 'vitest';
import {
  COMMON_PASSWORDS,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  checkPasswordRules,
  passwordProblems,
} from './password-rules';

const ctx = { username: 'ana' };

describe('passwordProblems', () => {
  it('accepts a long, unusual password', () => {
    expect(passwordProblems('caballo grapa bateria', ctx)).toEqual([]);
  });

  it('enforces the length bounds', () => {
    expect(passwordProblems('x'.repeat(MIN_PASSWORD_LENGTH - 1), ctx)).toEqual(['length']);
    expect(passwordProblems('x'.repeat(MIN_PASSWORD_LENGTH), ctx)).toEqual([]);
    expect(passwordProblems('x'.repeat(MAX_PASSWORD_LENGTH), ctx)).toEqual([]);
    expect(passwordProblems('x'.repeat(MAX_PASSWORD_LENGTH + 1), ctx)).toEqual(['length']);
  });

  it('refuses a password containing the username, in any case', () => {
    expect(passwordProblems('soy la ANA de siempre', ctx)).toEqual(['username']);
    expect(passwordProblems('luis.garcia2026!', { username: 'Luis.Garcia' })).toEqual(['username']);
  });

  it('refuses common passwords, in any case', () => {
    expect(passwordProblems('Password1234', ctx)).toEqual(['common']);
    expect(passwordProblems('CONTRASEÑA123', { username: 'x' })).toEqual(['common']);
    for (const common of COMMON_PASSWORDS) {
      expect(passwordProblems(common, { username: 'zz' })).toContain('common');
    }
  });

  it('only compares with the current password when it is known', () => {
    const same = 'caballo grapa bateria';
    expect(passwordProblems(same, { ...ctx, currentPassword: same })).toEqual(['different']);
    expect(passwordProblems(same, { ...ctx, currentPassword: 'otra cosa larga' })).toEqual([]);
  });

  it('reports every broken rule at once', () => {
    expect(passwordProblems('ana', { ...ctx, currentPassword: 'ana' })).toEqual([
      'length',
      'username',
      'different',
    ]);
  });
});

describe('checkPasswordRules', () => {
  it('lists every rule with its state and Spanish label, for the live checklist', () => {
    const checks = checkPasswordRules('corta', ctx);
    expect(checks.map((c) => c.id)).toEqual(['length', 'username', 'common']);
    expect(checks[0]).toMatchObject({ ok: false, label: expect.stringContaining('caracteres') });
    expect(checks[1]!.ok).toBe(true);
  });

  it('adds the "different" rule only with a current password', () => {
    const checks = checkPasswordRules('corta', { ...ctx, currentPassword: '' });
    expect(checks.map((c) => c.id)).toContain('different');
  });
});
