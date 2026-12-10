import { isCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";

const TEXT_FIELDS = [
  "transactionId", "sourceEventId", "correlationId", "customerId", "accountId", "riskLevel", "detectionSource",
  "evidenceStatus", "evidenceProjectionState", "linkedAlertId", "status", "scoreDecisionId", "scoringStrategy",
  "modelName", "modelVersion"
] as const;
const TIMESTAMP_FIELDS = ["detectedAt", "createdAt", "updatedAt"] as const;

export type SuspiciousTransaction = {
  suspiciousTransactionId: string;
  riskScore?: number | null;
  reasonCodes?: string[] | null;
  evidenceSnapshotItemCount?: number | null;
} & Partial<Record<(typeof TEXT_FIELDS)[number], string | null>>
  & Partial<Record<(typeof TIMESTAMP_FIELDS)[number], CanonicalUtcTimestamp | null>>;

export type SuspiciousTransactionSlice = { content: SuspiciousTransaction[]; size: number } & (
  | { hasNext: true; nextCursor: string }
  | { hasNext: false; nextCursor: null }
);

export function parseSuspiciousTransactionSlice(value: unknown): SuspiciousTransactionSlice | null {
  if (!isRecord(value) || typeof value.size !== "number" || !Number.isSafeInteger(value.size)
      || value.size < 1 || value.size > 100 || !Array.isArray(value.content) || value.content.length > value.size
      || !value.content.every(isSuspiciousTransaction)) {
    return null;
  }
  const { content, size, hasNext, nextCursor } = value;
  if (hasNext === false && nextCursor == null) {
    return { content, size, hasNext, nextCursor: null };
  }
  if (hasNext === true && typeof nextCursor === "string" && nextCursor.trim()) {
    return { content, size, hasNext, nextCursor };
  }
  return null;
}

export function isSuspiciousTransaction(value: unknown): value is SuspiciousTransaction {
  if (!isRecord(value) || typeof value.suspiciousTransactionId !== "string" || !value.suspiciousTransactionId.trim()) {
    return false;
  }
  const { riskScore, reasonCodes, evidenceSnapshotItemCount } = value;
  return TEXT_FIELDS.every((key) => value[key] == null || typeof value[key] === "string")
    && TIMESTAMP_FIELDS.every((key) => value[key] == null || isCanonicalUtcTimestamp(value[key]))
    && (riskScore == null || (typeof riskScore === "number" && Number.isFinite(riskScore)
      && riskScore >= 0 && riskScore <= 1))
    && (reasonCodes == null || (Array.isArray(reasonCodes)
      && reasonCodes.every((code: unknown) => typeof code === "string")))
    && (evidenceSnapshotItemCount == null || (typeof evidenceSnapshotItemCount === "number"
      && Number.isSafeInteger(evidenceSnapshotItemCount) && evidenceSnapshotItemCount >= 0));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
