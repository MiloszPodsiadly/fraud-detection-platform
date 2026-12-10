export type SecurityErrorKind = "expired" | "auth_error" | "forbidden" | "unauthorized" | "generic";

export function securityErrorKind(error: unknown): SecurityErrorKind {
  const details = record(error);
  const status = details?.status;
  const code = details?.error;
  const reason = securityReason(details?.details);

  if (status === 401 && code === "session_expired") {
    return "expired";
  }
  if (code === "auth_provider_error") {
    return "auth_error";
  }
  if (reason === "insufficient_authority" || status === 403) {
    return "forbidden";
  }
  if (
    reason === "missing_credentials"
    || reason === "invalid_demo_auth"
    || reason === "invalid_jwt"
    || status === 401
  ) {
    return "unauthorized";
  }
  return "generic";
}

export function securityErrorMessage(error: unknown): string {
  if (!error) {
    return "";
  }
  if (typeof error === "string") {
    return error;
  }
  if (error instanceof Error) return error.message;
  const details = record(error);
  if (!details) return "Request failed.";
  return typeof details.message === "string" && details.message
    ? details.message
    : `Request failed with status ${String(details.status ?? "unknown")}`;
}

function securityReason(details: unknown): string {
  if (!Array.isArray(details)) {
    return "";
  }
  const reasonEntry = details.find((detail) => typeof detail === "string" && detail.startsWith("reason:"));
  return reasonEntry ? reasonEntry.slice("reason:".length) : "";
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}
