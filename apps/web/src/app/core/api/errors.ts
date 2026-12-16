import { HttpErrorResponse } from '@angular/common/http';

/** Readable message for an API error (shape `{ error: { message, details? } }`). */
export function apiErrorMessage(error: unknown, fallback = 'Ha ocurrido un error'): string {
  if (error instanceof HttpErrorResponse) {
    const body = error.error as
      { error?: { message?: string; details?: { path: string; message: string }[] } } | undefined;
    const details = body?.error?.details?.map((d) => `${d.path}: ${d.message}`).join('; ');
    if (body?.error?.message)
      return details ? `${body.error.message} (${details})` : body.error.message;
    if (error.status === 0) return 'No se puede conectar con el servidor';
  }
  return fallback;
}

/** The `code` of an API error (`{ error: { code } }`), or `null`. */
export function apiErrorCode(error: unknown): string | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const code = (error.error as { error?: { code?: unknown } } | null)?.error?.code;
  return typeof code === 'string' ? code : null;
}

/** The field a 409 «already in use» is about: the username or the email; `null` for other errors. */
export function takenField(error: unknown): 'username' | 'email' | null {
  const code = apiErrorCode(error);
  if (code === 'username_taken') return 'username';
  if (code === 'email_taken') return 'email';
  return null;
}

/** The record in the way of a 409 (`{ error: { conflict } }`), such as the reservation holding a table. */
export function apiErrorConflict<T extends object = Record<string, unknown>>(
  error: unknown,
): T | null {
  if (!(error instanceof HttpErrorResponse)) return null;
  const conflict = (error.error as { error?: { conflict?: unknown } } | null)?.error?.conflict;
  return conflict && typeof conflict === 'object' ? (conflict as T) : null;
}

/** The `details` of an API error (`{ path, message }` each), empty when there are none. */
export function apiErrorDetails(error: unknown): { path: string; message: string }[] {
  if (!(error instanceof HttpErrorResponse)) return [];
  const details = (error.error as { error?: { details?: unknown } } | null)?.error?.details;
  return Array.isArray(details) ? (details as { path: string; message: string }[]) : [];
}

/**
 * The message of an API error followed by the messages of its details, without their paths (which
 * name ids, not things a person recognises): «El plano tiene errores: La mesa 1 se sale de la sala».
 */
export function apiErrorSummary(error: unknown, fallback = 'Ha ocurrido un error'): string {
  const details = apiErrorDetails(error).map((d) => d.message);
  if (details.length === 0) return apiErrorMessage(error, fallback);
  const message =
    error instanceof HttpErrorResponse
      ? (error.error as { error?: { message?: string } } | null)?.error?.message
      : undefined;
  return `${message ?? fallback}: ${details.join('; ')}`;
}
