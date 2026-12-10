import type { UserRole } from '@rayrecords/shared';

/*
 * How a person and their role are named on screen. Pure functions with no Angular and no Zod, so the shell, the
 * account screens and the administration can all use them.
 */

/** What a name is shown from: an account, a summary of one, or the server's info about it. */
export interface Named {
  displayName?: string | null;
  username: string;
}

/** The name to show for an account: its display name, or the username when it has none. */
export function shownName(user: Named): string {
  return user.displayName || user.username;
}

/**
 * The letters of the avatar: the first letter of the first two words of the name («Ana García» is
 * «AG»), or the first two letters of a one-word name.
 */
export function initialsOf(name: string): string {
  const words = name
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  if (!words.length) return '?';
  const letters =
    words.length === 1 ? [...words[0]].slice(0, 2) : [[...words[0]][0], [...words[1]][0]];
  return letters.join('').toLocaleUpperCase('es');
}

/** The role as the screens name it. */
export const ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  admin: 'Administrador',
  user: 'Usuario',
};
