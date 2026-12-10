import { ApiError } from '../../http/errors';

const MESSAGES = {
  self_action: 'No puedes desactivar, degradar ni eliminar tu propia cuenta',
  last_admin: 'Tiene que quedar al menos un administrador activo',
} as const;

/** Throws the 409 for `problem`, if any. */
export function assertAccountChange(problem: 'self_action' | 'last_admin' | null): void {
  if (problem) throw new ApiError(409, problem, MESSAGES[problem]);
}
