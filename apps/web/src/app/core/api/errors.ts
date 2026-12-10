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
