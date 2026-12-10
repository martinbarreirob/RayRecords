/**
 * Password rules, with no dependencies: the API enforces them and the web app shows them live while
 * the user types, so both read the same function and cannot drift apart.
 */

/** Minimum length when creating or changing a password (not applied at login). */
export const MIN_PASSWORD_LENGTH = 12;
/** Upper bound: scrypt is fed the whole password, so an unbounded one is a cheap way to load the CPU. */
export const MAX_PASSWORD_LENGTH = 256;

/**
 * Passwords long enough to pass the length rule that still top every leaked-password list (and the
 * obvious Spanish ones). Small on purpose: it catches the worst choices without shipping a
 * dictionary to the browser. Compared lowercased.
 */
export const COMMON_PASSWORDS: readonly string[] = [
  '123456789012',
  '1234567890123',
  '12345678901234',
  '123456789123',
  '111111111111',
  '000000000000',
  '123123123123',
  'qwertyuiopas',
  'qwertyuiop12',
  'qwertyuiop123',
  'qwerty123456',
  '1q2w3e4r5t6y',
  '1qaz2wsx3edc',
  'password1234',
  'password12345',
  'password123456',
  'passwordpassword',
  'iloveyou1234',
  'administrator',
  'administrador',
  'admin1234567',
  'adminadminadmin',
  'welcome12345',
  'letmein12345',
  'contraseña123',
  'contraseña1234',
  'contrasena123',
  'contrasena1234',
  'micontraseña',
  'micontrasena1',
  'abcdefghijkl',
  'abc123456789',
  'aaaaaaaaaaaa',
  'holahola1234',
  'superman1234',
  'football1234',
  'baseball1234',
  'princess1234',
  'sunshine1234',
  'trustno11234',
];

export type PasswordRuleId = 'length' | 'username' | 'common' | 'different';

/** Spanish text of each rule, for the live checklist and for the API error. */
export const PASSWORD_RULE_LABELS: Readonly<Record<PasswordRuleId, string>> = {
  length: `Entre ${MIN_PASSWORD_LENGTH} y ${MAX_PASSWORD_LENGTH} caracteres`,
  username: 'No contiene el nombre de usuario',
  common: 'No es una contraseña habitual',
  different: 'Es distinta de la actual',
};

export interface PasswordContext {
  /** The account's username: the password must not contain it (case-insensitive). */
  username: string;
  /** The current password, when the user typed it: the new one must differ. */
  currentPassword?: string;
}

export interface PasswordRuleCheck {
  id: PasswordRuleId;
  label: string;
  ok: boolean;
}

/**
 * Every rule that applies with whether `password` meets it, in a fixed order. `different` is only
 * listed when the current password is known.
 */
export function checkPasswordRules(
  password: string,
  context: PasswordContext,
): PasswordRuleCheck[] {
  const lower = password.toLowerCase();
  const username = context.username.trim().toLowerCase();
  const checks: [PasswordRuleId, boolean][] = [
    ['length', password.length >= MIN_PASSWORD_LENGTH && password.length <= MAX_PASSWORD_LENGTH],
    ['username', username === '' || !lower.includes(username)],
    ['common', !COMMON_PASSWORDS.includes(lower)],
  ];
  if (context.currentPassword !== undefined) {
    checks.push(['different', password !== context.currentPassword]);
  }
  return checks.map(([id, ok]) => ({ id, label: PASSWORD_RULE_LABELS[id], ok }));
}

/** The rules `password` breaks (empty when it is acceptable). */
export function passwordProblems(password: string, context: PasswordContext): PasswordRuleId[] {
  return checkPasswordRules(password, context)
    .filter((check) => !check.ok)
    .map((check) => check.id);
}
