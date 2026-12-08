import { timelineEventDescription, timelineEventTitle } from "./fraudCaseTimelineCopy.js";

const TIMELINE_EVENT_TYPES = new Set([
  "FRAUD_CASE_CREATED",
  "LINKED_ALERT_CONTEXT",
  "LINKED_ALERT_CONTEXT_UNAVAILABLE",
  "ALERT_EVIDENCE_SNAPSHOT_AVAILABLE",
  "ALERT_EVIDENCE_SNAPSHOT_PARTIAL",
  "ALERT_EVIDENCE_SNAPSHOT_UNAVAILABLE"
]);

const TIMELINE_SOURCES = new Set([
  "FEATURE_ENRICHER",
  "FRAUD_SCORING_SERVICE",
  "ML_INFERENCE_SERVICE",
  "ALERT_SERVICE"
]);

const TIMELINE_EVIDENCE_STATUSES = new Set([
  "AVAILABLE",
  "PARTIAL",
  "UNAVAILABLE",
  "STALE",
  "ERROR",
  "NOT_APPLICABLE",
  "LEGACY",
  "UNKNOWN"
]);

const TIMELINE_LINKED_ENTITY_TYPES = new Set([
  "FRAUD_CASE",
  "FRAUD_ALERT",
  "EVIDENCE_SNAPSHOT",
  "UNKNOWN"
]);

export function safeTimelineArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function normalizeTimelineEventType(value: unknown): string {
  return normalizeAllowedTimelineValue(value, TIMELINE_EVENT_TYPES);
}

export function normalizeTimelineSource(value: unknown): string {
  return normalizeAllowedTimelineValue(value, TIMELINE_SOURCES);
}

export function normalizeTimelineEvidenceStatus(value: unknown): string {
  return normalizeAllowedTimelineValue(value, TIMELINE_EVIDENCE_STATUSES);
}

export function normalizeTimelineLinkedEntityType(value: unknown): string {
  return normalizeAllowedTimelineValue(value, TIMELINE_LINKED_ENTITY_TYPES);
}

function normalizeAllowedTimelineValue(value: unknown, allowedValues: ReadonlySet<string>): string {
  const normalized = typeof value === "string" ? value.trim() : "";
  if (!normalized) {
    return "UNKNOWN";
  }

  return allowedValues.has(normalized) ? normalized : "UNKNOWN";
}

export function safeTruncationReason(value: unknown): string {
  return value === "TIMELINE_EVENT_LIMIT_EXCEEDED"
    ? "TIMELINE_EVENT_LIMIT_EXCEEDED"
    : "Bounded timeline window reached";
}

export interface TimelineTime {
  label: string;
  qualifier: string | null;
}

export function formatTimelineTime(occurredAt: unknown, approximateTime: unknown): TimelineTime {
  const date = typeof occurredAt === "string" || occurredAt instanceof Date ? new Date(occurredAt) : null;
  const validDate = date && Number.isFinite(date.getTime());
  if (!validDate) {
    return {
      label: "Time unavailable",
      qualifier: approximateTime === true ? "Approximate time" : null
    };
  }

  return {
    label: new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short"
    }).format(date),
    qualifier: approximateTime === true ? "Approximate time" : null
  };
}

export interface TimelineEventView {
  renderKey: string;
  eventType: string;
  source: string;
  evidenceStatus: string;
  linkedEntityType: string;
  time: TimelineTime;
  title: string;
  description: string;
}

export function toTimelineEvent(item: unknown): TimelineEventView {
  const record = isRecord(item) ? item : {};
  const eventType = normalizeTimelineEventType(record.eventType);
  return {
    renderKey: typeof record.eventKey === "string" && record.eventKey.trim() ? record.eventKey : `${eventType}-fallback`,
    eventType,
    source: normalizeTimelineSource(record.source),
    evidenceStatus: normalizeTimelineEvidenceStatus(record.evidenceStatus),
    linkedEntityType: normalizeTimelineLinkedEntityType(record.linkedEntityType),
    time: formatTimelineTime(record.occurredAt, record.approximateTime === true),
    title: timelineEventTitle(eventType),
    description: timelineEventDescription(eventType)
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
