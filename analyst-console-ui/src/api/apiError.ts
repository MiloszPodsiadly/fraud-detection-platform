interface ApiErrorOptions {
  status: number;
  error?: unknown;
  message?: string;
  details?: unknown;
  retryAfter?: string | null;
}

export class ApiError extends Error {
  status: number;
  error: unknown;
  details: unknown;
  reasonCode: string | null;
  retryAfter: string | null;

  constructor({ status, error, message, details, retryAfter = null }: ApiErrorOptions) {
    super(message || `Request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.error = error;
    this.details = details || [];
    this.reasonCode = stableReasonCode(this.details);
    this.retryAfter = retryAfter;
  }

  get isUnauthorized() {
    return this.status === 401;
  }

  get isForbidden() {
    return this.status === 403;
  }
}

function stableReasonCode(details: unknown): string | null {
  if (!Array.isArray(details)) {
    return null;
  }
  const entries: unknown[] = details;
  const codes = entries
    .filter((detail): detail is string => typeof detail === "string" && /^reason:[A-Z][A-Z0-9_]{0,95}$/.test(detail))
    .map((detail) => detail.slice("reason:".length));
  return codes.length === 1 ? codes[0] ?? null : null;
}
