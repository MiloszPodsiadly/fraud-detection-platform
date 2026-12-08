import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "../governance/canonicalUtcTimestamp.js";

type DataStatus = "AVAILABLE" | "PARTIAL" | "UNAVAILABLE";
export type GovernanceAuditDecision = "ACKNOWLEDGED" | "NEEDS_FOLLOW_UP" | "DISMISSED_AS_NOISE";
type AdvisoryLifecycleStatus = GovernanceAuditDecision | "OPEN" | "UNKNOWN";

const ADVISORY_TEXT_FIELDS = [
  "event_type", "severity", "drift_status", "confidence", "advisory_confidence_context",
  "model_name", "model_version", "explanation"
] as const;
const AUDIT_TEXT_FIELDS = [
  "actor_id", "actor_display_name", "note", "model_name", "model_version", "advisory_severity",
  "advisory_confidence", "advisory_confidence_context"
] as const;

interface LifecycleContext {
  current_model_version?: string | null;
  model_loaded_at?: string | null;
  model_changed_recently?: boolean | null;
  recent_lifecycle_event_count?: number | null;
}

type AdvisoryEvent = Partial<Record<(typeof ADVISORY_TEXT_FIELDS)[number], string | null>> & {
  event_id: string;
  created_at?: string | null;
  lifecycle_status?: AdvisoryLifecycleStatus | null;
  lifecycle_context?: LifecycleContext | null;
  recommended_actions?: string[] | null;
};

type AuditEvent = Partial<Record<(typeof AUDIT_TEXT_FIELDS)[number], string | null>> & {
  audit_id: string;
  advisory_event_id?: string | null;
  decision: GovernanceAuditDecision;
  created_at?: CanonicalUtcTimestamp | null;
  actor_roles?: string[] | null;
};

export interface GovernanceAdvisoryQueue {
  status: DataStatus;
  count: number;
  retention_limit?: number | null;
  reason_code?: string | null;
  advisory_events: AdvisoryEvent[];
}

export interface GovernanceAuditHistory {
  advisory_event_id: string;
  status: "AVAILABLE" | "UNAVAILABLE";
  audit_events: AuditEvent[];
  error?: string;
}

export interface GovernanceAnalytics {
  status: DataStatus;
  reason_code?: string | null;
  window: { from?: CanonicalUtcTimestamp | null; to?: CanonicalUtcTimestamp | null; days: number };
  totals: { advisories: number; reviewed: number; open: number; resolved?: number; unknown?: number };
  decision_distribution: Record<string, number>;
  lifecycle_distribution: Record<string, number>;
  reporting_metadata: {
    generated_at: CanonicalUtcTimestamp | null;
    advisory_sample_count: number;
    audit_sample_count: number;
    review_timeliness_sample_count: number;
    interval_semantics: "UTC_HALF_OPEN";
    display_timezone: "UTC";
    source_freshness: "UNKNOWN";
    freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED";
  };
  review_timeliness: {
    status: "AVAILABLE" | "LOW_CONFIDENCE";
    time_to_first_review_p50_minutes?: number;
    time_to_first_review_p95_minutes?: number;
  };
}

export function isGovernanceAdvisoryQueue(value: unknown, limit: number): value is GovernanceAdvisoryQueue {
  if (!isRecord(value) || !isDataStatus(value.status) || !optionalString(value.reason_code)
      || (value.retention_limit != null && !isCount(value.retention_limit))
      || !Array.isArray(value.advisory_events) || value.advisory_events.length > limit
      || value.count !== value.advisory_events.length || !value.advisory_events.every(isAdvisoryEvent)) {
    return false;
  }
  const ids = new Set(value.advisory_events.map((event) => event.event_id));
  return ids.size === value.advisory_events.length;
}

export function isGovernanceAuditHistory(value: unknown, eventId: string): value is GovernanceAuditHistory {
  return isRecord(value) && value.advisory_event_id === eventId
    && (value.status === "AVAILABLE" || value.status === "UNAVAILABLE")
    && (value.error === undefined || typeof value.error === "string")
    && Array.isArray(value.audit_events)
    && (value.status === "AVAILABLE" || value.audit_events.length === 0)
    && value.audit_events.every((event: unknown) => isAuditEvent(event, eventId));
}

export function isGovernanceAnalytics(value: unknown, windowDays: number): value is GovernanceAnalytics {
  if (!isRecord(value) || !isDataStatus(value.status) || !optionalString(value.reason_code)) {
    return false;
  }
  const { window, totals, reporting_metadata: metadata, review_timeliness: timeliness } = value;
  return isRecord(window) && window.days === windowDays && isCount(window.days) && window.days >= 1 && window.days <= 30
    && (window.from == null || isCanonicalUtcTimestamp(window.from))
    && (window.to == null || isCanonicalUtcTimestamp(window.to))
    && (window.from == null || window.to == null || isOrderedCanonicalUtcTimestamp(window.from, window.to))
    && isRecord(totals) && isCount(totals.advisories) && isCount(totals.reviewed) && isCount(totals.open)
    && totals.reviewed <= totals.advisories && totals.open <= totals.advisories
    && (totals.resolved === undefined || isCount(totals.resolved))
    && (totals.unknown === undefined || isCount(totals.unknown))
    && isGovernanceAnalyticsReportingMetadata(metadata, value.status)
    && metadata.advisory_sample_count === totals.advisories
    && metadata.review_timeliness_sample_count <= metadata.advisory_sample_count
    && isDistribution(value.decision_distribution) && isDistribution(value.lifecycle_distribution)
    && isRecord(timeliness) && (timeliness.status === "AVAILABLE" || timeliness.status === "LOW_CONFIDENCE")
    && optionalDuration(timeliness.time_to_first_review_p50_minutes)
    && optionalDuration(timeliness.time_to_first_review_p95_minutes);
}

function isGovernanceAnalyticsReportingMetadata(
  value: unknown,
  status: DataStatus
): value is GovernanceAnalytics["reporting_metadata"] {
  return isRecord(value)
    && (isCanonicalUtcTimestamp(value.generated_at) || (status === "UNAVAILABLE" && value.generated_at === null))
    && isCount(value.advisory_sample_count)
    && isCount(value.audit_sample_count)
    && isCount(value.review_timeliness_sample_count)
    && value.interval_semantics === "UTC_HALF_OPEN"
    && value.display_timezone === "UTC"
    && value.source_freshness === "UNKNOWN"
    && value.freshness_reason_code === "SOURCE_WATERMARK_NOT_REPORTED";
}

function isAdvisoryEvent(value: unknown): value is AdvisoryEvent {
  if (!isRecord(value) || typeof value.event_id !== "string" || !/^[A-Za-z0-9._:-]{1,120}$/.test(value.event_id)) {
    return false;
  }
  const { created_at, lifecycle_status, lifecycle_context, recommended_actions } = value;
  return ADVISORY_TEXT_FIELDS.every((field) => optionalString(value[field]))
    && isOptionalAdvisoryTimestamp(created_at)
    && (lifecycle_status == null || lifecycle_status === "OPEN" || lifecycle_status === "UNKNOWN" || isDecision(lifecycle_status))
    && (lifecycle_context == null || isLifecycleContext(lifecycle_context))
    && optionalStringArray(recommended_actions);
}

function isAuditEvent(value: unknown, eventId: string): value is AuditEvent {
  return isRecord(value) && typeof value.audit_id === "string" && value.audit_id.trim().length > 0
    && (value.advisory_event_id == null || value.advisory_event_id === eventId)
    && isDecision(value.decision) && (value.created_at == null || isCanonicalUtcTimestamp(value.created_at))
    && AUDIT_TEXT_FIELDS.every((field) => optionalString(value[field])) && optionalStringArray(value.actor_roles);
}

function isLifecycleContext(value: unknown): value is LifecycleContext {
  return isRecord(value) && optionalString(value.current_model_version) && isOptionalAdvisoryTimestamp(value.model_loaded_at)
    && (value.model_changed_recently == null || typeof value.model_changed_recently === "boolean")
    && (value.recent_lifecycle_event_count == null || isCount(value.recent_lifecycle_event_count));
}

function isOptionalAdvisoryTimestamp(value: unknown): boolean {
  return value == null || (typeof value === "string" && isCanonicalUtcTimestamp(value.replace(/\+00:00$/, "Z")));
}

function isDecision(value: unknown): value is GovernanceAuditDecision {
  return value === "ACKNOWLEDGED" || value === "NEEDS_FOLLOW_UP" || value === "DISMISSED_AS_NOISE";
}

function isDataStatus(value: unknown): value is DataStatus {
  return value === "AVAILABLE" || value === "PARTIAL" || value === "UNAVAILABLE";
}

function isDistribution(value: unknown): value is Record<string, number> {
  return isRecord(value) && Object.values(value).every(isCount);
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function optionalDuration(value: unknown): boolean {
  return value === undefined || (typeof value === "number" && Number.isFinite(value) && value >= 0);
}

function optionalString(value: unknown): boolean {
  return value == null || typeof value === "string";
}

function optionalStringArray(value: unknown): boolean {
  return value == null || (Array.isArray(value) && value.every((item: unknown) => typeof item === "string"));
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
