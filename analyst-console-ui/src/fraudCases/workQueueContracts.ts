import { isCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";

type QueueTextField = "caseNumber" | "status" | "priority" | "riskLevel" | "assignedInvestigatorId" | "slaStatus";
type QueueTimeField = "createdAt" | "updatedAt" | "slaDeadlineAt";
type QueueCountField = "caseAgeSeconds" | "lastUpdatedAgeSeconds" | "linkedAlertCount";

export type WorkQueueItem = { caseId: string }
  & Partial<Record<QueueTextField, string | null>>
  & Partial<Record<QueueTimeField, CanonicalUtcTimestamp | null>>
  & Partial<Record<QueueCountField, number | null>>;

export const WORK_QUEUE_CASE_STATUSES = [
  "OPEN", "IN_REVIEW", "ESCALATED", "RESOLVED", "REOPENED", "CONFIRMED_FRAUD", "FALSE_POSITIVE", "CLOSED"
] as const;

export const ACTIVE_WORK_QUEUE_CASE_STATUSES = ["OPEN", "IN_REVIEW", "ESCALATED", "REOPENED"] as const;

export interface WorkQueueSlice {
  content: WorkQueueItem[];
  size: number;
  hasNext: boolean;
  nextCursor?: string | null;
  sort?: string | null;
}

export interface WorkQueueSummary {
  totalFraudCases: number;
  generatedAt: CanonicalUtcTimestamp | null;
  scope: "GLOBAL_FRAUD_CASES";
  snapshotConsistentWithWorkQueue: boolean | null;
}

export const EMPTY_WORK_QUEUE_SUMMARY: WorkQueueSummary = {
  totalFraudCases: 0,
  generatedAt: null,
  scope: "GLOBAL_FRAUD_CASES",
  snapshotConsistentWithWorkQueue: null
};

const TEXT_FIELDS: readonly QueueTextField[] = [
  "caseNumber", "status", "priority", "riskLevel", "assignedInvestigatorId", "slaStatus"
];
const TIMESTAMP_FIELDS: readonly QueueTimeField[] = ["createdAt", "updatedAt", "slaDeadlineAt"];
const COUNT_FIELDS: readonly QueueCountField[] = ["caseAgeSeconds", "lastUpdatedAgeSeconds", "linkedAlertCount"];

export function isWorkQueueSlice(value: unknown): value is WorkQueueSlice {
  if (!isRecord(value) || !isNonnegativeInteger(value.size) || value.size < 1 || value.size > 100
    || !Array.isArray(value.content) || value.content.length > value.size || typeof value.hasNext !== "boolean") {
    return false;
  }
  if ((value.nextCursor != null && typeof value.nextCursor !== "string")
    || (value.sort != null && typeof value.sort !== "string")) {
    return false;
  }
  return value.content.every(isWorkQueueItem);
}

function isWorkQueueItem(value: unknown): value is WorkQueueItem {
  return isRecord(value)
    && typeof value.caseId === "string" && value.caseId.trim().length > 0
    && TEXT_FIELDS.every((key) => value[key] == null || typeof value[key] === "string")
    && TIMESTAMP_FIELDS.every((key) => value[key] == null || isCanonicalUtcTimestamp(value[key]))
    && COUNT_FIELDS.every((key) => value[key] == null || isNonnegativeInteger(value[key]));
}

export function parseWorkQueueSummary(value: unknown): WorkQueueSummary | null {
  if (!isRecord(value) || !isNonnegativeInteger(value.totalFraudCases)) {
    return null;
  }
  const { generatedAt, scope, snapshotConsistentWithWorkQueue } = value;
  if ((generatedAt != null && !isCanonicalUtcTimestamp(generatedAt))
    || (scope !== undefined && scope !== EMPTY_WORK_QUEUE_SUMMARY.scope)
    || (snapshotConsistentWithWorkQueue !== undefined && typeof snapshotConsistentWithWorkQueue !== "boolean")) {
    return null;
  }
  return {
    totalFraudCases: value.totalFraudCases,
    generatedAt: generatedAt ?? null,
    scope: EMPTY_WORK_QUEUE_SUMMARY.scope,
    snapshotConsistentWithWorkQueue: snapshotConsistentWithWorkQueue ?? null
  };
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
