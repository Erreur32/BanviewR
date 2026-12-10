import type { ApiErrorCode } from '../shared/api.ts';

// Expected failures thrown by routes and hooks, answered as { ok: false, code, error }.
// On its own, away from the Fastify error handler: the agent binary throws it without a web server.
export class AppError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}
