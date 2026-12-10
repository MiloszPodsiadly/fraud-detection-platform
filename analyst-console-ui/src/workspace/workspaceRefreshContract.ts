import { SESSION_STATES } from "../auth/sessionState.js";
import type { SessionState } from "../auth/sessionState.js";

type RefreshResult =
  | { refreshed: false; reason: "blocked-session" }
  | { refreshed: false; reason: "refresh-failed"; failedStep: "workspace" | "counters" }
  | { refreshed: true; workspaceRefresh: "started"; countersRefresh: "started" | "skipped" };

interface WorkspaceRefreshOptions {
  sessionState?: SessionState | null;
  sharedWorkspaceReadsEnabled: boolean;
  refreshWorkspace: () => void;
  refreshWorkspaceCounters: () => void;
}

const BLOCKED_SESSION_STATUSES: ReadonlySet<SessionState["status"]> = new Set([
  SESSION_STATES.UNAUTHENTICATED,
  SESSION_STATES.EXPIRED,
  SESSION_STATES.ACCESS_DENIED,
  SESSION_STATES.AUTH_ERROR
]);

export function createWorkspaceRefreshHandler({
  sessionState,
  sharedWorkspaceReadsEnabled,
  refreshWorkspace,
  refreshWorkspaceCounters
}: WorkspaceRefreshOptions) {
  return function refreshActiveWorkspaceDashboard(): RefreshResult {
    if (shouldBlockDashboardFetch(sessionState)) {
      return { refreshed: false, reason: "blocked-session" };
    }
    try {
      refreshWorkspace();
    } catch {
      return { refreshed: false, reason: "refresh-failed", failedStep: "workspace" };
    }
    if (sharedWorkspaceReadsEnabled) {
      try {
        refreshWorkspaceCounters();
      } catch {
        return { refreshed: false, reason: "refresh-failed", failedStep: "counters" };
      }
      return { refreshed: true, workspaceRefresh: "started", countersRefresh: "started" };
    }
    return { refreshed: true, workspaceRefresh: "started", countersRefresh: "skipped" };
  };
}

export function shouldBlockDashboardFetch(sessionState?: SessionState | null): boolean {
  return Boolean(sessionState && BLOCKED_SESSION_STATUSES.has(sessionState.status));
}
