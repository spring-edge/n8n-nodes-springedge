/**
 * What happened to a request that did not succeed.
 * - invalid: stopped here before anything was sent (bad input or settings).
 * - refused: SpringEdge or WhatsApp refused it. Nothing was sent or charged.
 * - retry:   too many calls (HTTP 429). Nothing was sent; try later with the same Idempotency-Key.
 * - unknown: no clear answer (timeout, 409, 5xx). It MAY have been sent: check the status, never resend blindly.
 */
export type ErrorKind = 'invalid' | 'refused' | 'retry' | 'unknown';

export class SpringEdgeWhatsAppError extends Error {
  readonly kind: ErrorKind;
  readonly code: number | null;
  readonly httpStatus: number | null;
  readonly details: string | null;
  readonly retryAfter: number | null;

  constructor(
    message: string,
    kind: ErrorKind,
    opts: { code?: number | null; httpStatus?: number | null; details?: string | null; retryAfter?: number | null } = {},
  ) {
    super(message);
    this.name = 'SpringEdgeWhatsAppError';
    this.kind = kind;
    this.code = opts.code ?? null;
    this.httpStatus = opts.httpStatus ?? null;
    this.details = opts.details ?? null;
    this.retryAfter = opts.retryAfter ?? null;
  }

  /** True when the message was certainly not sent, so sending an SMS instead cannot double up. */
  get canFallBackToSms(): boolean {
    return this.kind !== 'unknown';
  }
}

export class ValidationError extends SpringEdgeWhatsAppError {
  constructor(message: string) {
    super(message, 'invalid', { details: message });
    this.name = 'ValidationError';
  }
}
