export function safeArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function normalizeEvidenceCode(value: unknown): string {
  const normalized = normalizeText(value);
  if (!normalized) {
    return "UNKNOWN";
  }

  return /^[A-Z0-9_:-]{1,80}$/.test(normalized) ? normalized : "UNKNOWN";
}

export function safeTruncationReason(value: unknown): string {
  return normalizeEvidenceCode(value) === "LINKED_ALERT_LIMIT_EXCEEDED"
    ? "LINKED_ALERT_LIMIT_EXCEEDED"
    : "Bounded summary limit reached";
}

export function formatCount(value: unknown): string {
  const numeric = Number(value);
  return Number.isFinite(numeric) && numeric >= 0 ? String(numeric) : "0";
}

export function toCountItem(item: unknown, labelKey: string): { label: string; count: string } {
  if (!isRecord(item)) {
    return { label: "UNKNOWN", count: "0" };
  }

  return {
    label: normalizeEvidenceCode(item[labelKey]),
    count: formatCount(item.count)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeText(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}
