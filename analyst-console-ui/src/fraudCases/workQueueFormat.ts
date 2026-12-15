import { isCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import { ACTIVE_WORK_QUEUE_CASE_STATUSES, WORK_QUEUE_CASE_STATUSES } from "./workQueueContracts.js";
import type { WorkQueueItem } from "./workQueueContracts.js";

type SlaFields = Pick<WorkQueueItem, "status" | "caseAgeSeconds" | "slaStatus" | "slaDeadlineAt">;

export function formatDurationFromSeconds(seconds: unknown): string {
  if (seconds === null || seconds === undefined) {
    return "Unknown";
  }

  const totalSeconds = Number(seconds);
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) {
    return "Unknown";
  }

  if (totalSeconds < 60) {
    return "<1m";
  }

  const totalMinutes = Math.floor(totalSeconds / 60);
  const totalHours = Math.floor(totalMinutes / 60);
  const days = Math.floor(totalHours / 24);
  if (days >= 90) {
    return "90d+";
  }
  if (days > 0) {
    return `${days}d ${totalHours % 24}h`;
  }
  if (totalHours > 0) {
    return `${totalHours}h ${totalMinutes % 60}m`;
  }
  return `${totalMinutes}m`;
}

export function formatAgeAgo(seconds: unknown): string {
  const formatted = formatDurationFromSeconds(seconds);
  return formatted === "Unknown" ? formatted : `${formatted} ago`;
}

export function formatVerifiedCaseAge(status: unknown, createdAt: unknown, ageSeconds: unknown): string {
  const normalizedStatus = normalizeCaseStatus(status);
  if (!WORK_QUEUE_CASE_STATUSES.includes(normalizedStatus as (typeof WORK_QUEUE_CASE_STATUSES)[number])
    || !isCanonicalUtcTimestamp(createdAt)) {
    return "Unknown";
  }
  return formatDurationFromSeconds(ageSeconds);
}

export function workQueueSlaDeadline(item: SlaFields):
  | { state: "available"; timestamp: string }
  | { state: "not-applicable" }
  | { state: "unavailable" } {
  const status = normalizeCaseStatus(item.status);
  if (!WORK_QUEUE_CASE_STATUSES.includes(status as (typeof WORK_QUEUE_CASE_STATUSES)[number])) {
    return { state: "unavailable" };
  }

  if (item.slaStatus === "NOT_APPLICABLE") {
    return { state: ACTIVE_WORK_QUEUE_CASE_STATUSES.includes(status as (typeof ACTIVE_WORK_QUEUE_CASE_STATUSES)[number])
      ? "unavailable" : "not-applicable" };
  }

  const currentSlaStates = ["WITHIN_SLA", "NEAR_BREACH", "BREACHED"];
  if (!ACTIVE_WORK_QUEUE_CASE_STATUSES.includes(status as (typeof ACTIVE_WORK_QUEUE_CASE_STATUSES)[number])
    || !Number.isSafeInteger(item.caseAgeSeconds) || (item.caseAgeSeconds ?? -1) < 0
    || !currentSlaStates.includes(String(item.slaStatus))
    || !isCanonicalUtcTimestamp(item.slaDeadlineAt)) {
    return { state: "unavailable" };
  }
  return { state: "available", timestamp: item.slaDeadlineAt };
}

function normalizeCaseStatus(value: unknown): string {
  return typeof value === "string" ? value.trim().toUpperCase() : "";
}
