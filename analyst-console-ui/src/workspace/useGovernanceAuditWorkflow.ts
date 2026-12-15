import { useCallback } from "react";
import { isGovernanceAuditHistory } from "./governanceReadContracts.js";
import type { GovernanceAuditDecision, GovernanceAuditHistory } from "./governanceReadContracts.js";
import type { useGovernanceQueue } from "./useGovernanceQueue.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

type AuditClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>,
  "recordGovernanceAdvisoryAudit" | "getGovernanceAdvisoryAudit">;
type AuditFailureReason = "runtime-not-ready" | "write-authority-unavailable" | "record-failed" | "history-refresh-failed";
type AuditFailure = { ok: false; reason: AuditFailureReason; message: string; error: unknown };
type AuditResult = { ok: true } | AuditFailure;
type AuditSubmission = { decision: GovernanceAuditDecision; note?: string };

interface GovernanceAuditOptions {
  apiClient?: AuditClient | null;
  canWriteGovernanceAudit?: boolean;
  governanceQueueState: Pick<ReturnType<typeof useGovernanceQueue>, "request" | "setQueue" | "setAuditHistories">;
  governanceAnalyticsState: { refresh: () => unknown };
}

const HISTORY_REFRESH_MESSAGE = "Review was recorded, but audit history could not be refreshed.";

export function useGovernanceAuditWorkflow({
  apiClient,
  canWriteGovernanceAudit,
  governanceQueueState,
  governanceAnalyticsState
}: GovernanceAuditOptions) {
  return useCallback(async (eventId: string, audit: AuditSubmission): Promise<AuditResult> => {
    if (!apiClient) {
      return auditFailure("runtime-not-ready", "Workspace runtime is not ready.");
    }
    if (canWriteGovernanceAudit !== true) {
      return auditFailure("write-authority-unavailable", "Governance audit write authority is not available.");
    }

    try {
      await apiClient.recordGovernanceAdvisoryAudit(eventId, audit);
    } catch (apiError) {
      return auditFailure("record-failed", messageFor(apiError, "Unable to record governance advisory review."), apiError);
    }

    let nextHistory: GovernanceAuditHistory;
    try {
      const history = await apiClient.getGovernanceAdvisoryAudit(eventId);
      if (!isGovernanceAuditHistory(history, eventId) || history.status !== "AVAILABLE") {
        return auditFailure("history-refresh-failed", HISTORY_REFRESH_MESSAGE);
      }
      nextHistory = history;
    } catch (apiError) {
      return auditFailure("history-refresh-failed", messageFor(apiError, HISTORY_REFRESH_MESSAGE), apiError);
    }

    // Local queue state is updated only after audit history refresh; backend remains authoritative if lifecycle semantics grow.
    governanceQueueState.setAuditHistories((current) => ({
      ...current,
      [eventId]: nextHistory
    }));
    const latestDecision: GovernanceAuditDecision | "OPEN" = nextHistory.audit_events[0]?.decision ?? "OPEN";
    governanceQueueState.setQueue((current) => {
      const events = current.advisory_events
        .map((event) => (event.event_id === eventId ? { ...event, lifecycle_status: latestDecision } : event))
        .filter((event) => governanceQueueState.request.lifecycleStatus === "ALL"
          || event.lifecycle_status === governanceQueueState.request.lifecycleStatus);
      return { ...current, count: events.length, advisory_events: events };
    });

    try {
      await governanceAnalyticsState.refresh();
    } catch {
      // Analytics refresh is a secondary read; do not undo the recorded review UI state.
    }
    return { ok: true };
  }, [apiClient, canWriteGovernanceAudit, governanceAnalyticsState, governanceQueueState]);
}

function auditFailure(reason: AuditFailureReason, message: string, error: unknown = null): AuditFailure {
  return { ok: false, reason, message, error };
}

function messageFor(error: unknown, fallback: string): string {
  return error !== null && typeof error === "object" && "message" in error && typeof error.message === "string"
    ? error.message || fallback
    : fallback;
}
