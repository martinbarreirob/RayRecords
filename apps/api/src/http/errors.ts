import type { ApiErrorBody } from '@rayrecords/shared';
import type { FastifyInstance } from 'fastify';
import { hasZodFastifySchemaValidationErrors } from 'fastify-type-provider-zod';

/** Expected error with a stable code for the client. */
export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
    readonly details?: { path: string; message: string }[],
    /** The record in the way of a 409 (for example the reservation holding a table). */
    readonly conflict?: Record<string, unknown>,
  ) {
    super(message);
  }
}

const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
  409: 'conflict',
  413: 'payload_too_large',
  429: 'too_many_requests',
};

/** Every error (validation, 404, rate limit, unexpected) is returned in the same shape. */
export function registerErrorHandling(app: FastifyInstance): void {
  app.setErrorHandler((error, request, reply) => {
    let status = 500;
    let body: ApiErrorBody;

    if (hasZodFastifySchemaValidationErrors(error)) {
      status = 400;
      body = {
        error: {
          code: 'validation_error',
          message: 'Datos inválidos',
          details: error.validation.map((issue) => ({
            path: issue.instancePath.replace(/^\//, '').replaceAll('/', '.'),
            message: issue.message ?? 'Inválido',
          })),
        },
      };
    } else if (error instanceof ApiError) {
      status = error.statusCode;
      body = {
        error: {
          code: error.code,
          message: error.message,
          ...(error.details && { details: error.details }),
          ...(error.conflict && { conflict: error.conflict }),
        },
      };
    } else {
      const candidate = (error as { statusCode?: number }).statusCode;
      status = candidate && candidate >= 400 && candidate < 600 ? candidate : 500;
      if (status >= 500) {
        request.log.error(error);
        body = { error: { code: 'internal_error', message: 'Error interno' } };
      } else {
        body = {
          error: {
            code: STATUS_CODES[status] ?? 'error',
            message:
              status === 429 ? 'Demasiados intentos, espera un momento' : (error as Error).message,
          },
        };
      }
    }
    return reply.status(status).send(body);
  });

  app.setNotFoundHandler((request, reply) =>
    reply.status(404).send({
      error: { code: 'not_found', message: `No existe ${request.method} ${request.url}` },
    } satisfies ApiErrorBody),
  );
}
