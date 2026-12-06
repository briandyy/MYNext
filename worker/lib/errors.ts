import type { ErrorCode } from '../../shared/contracts';

/**
 * A typed failure that maps to the contract's error envelope. Provider messages, URLs and stack traces are
 * never put in `params` (PRD §12: safe error messages).
 */
export class ApiFailure extends Error {
  constructor(
    readonly code: ErrorCode,
    readonly retryable: boolean,
    readonly status = 502,
    readonly params?: Record<string, string | number>,
  ) {
    super(code);
  }
}

export const fail = (code: ErrorCode, retryable: boolean, status = 502, params?: Record<string, string | number>) => new ApiFailure(code, retryable, status, params);

/** HTTP status for each server-sent code (the envelope carries the code; status helps logs and caches). */
export const STATUS: Partial<Record<ErrorCode, number>> = {
  INVALID_REQUEST: 400,
  INVALID_DOCUMENT: 400,
  UNSUPPORTED_FILE_TYPE: 415,
  RATE_LIMITED: 429,
  BUDGET_EXHAUSTED: 429,
  PROVIDER_TIMEOUT: 504,
  NO_ROUTE: 404,
  UNSUPPORTED_COVERAGE: 422,
  NO_SERVICE: 404,
  STALE_DATA: 409,
  REVISION_CONFLICT: 409,
};
