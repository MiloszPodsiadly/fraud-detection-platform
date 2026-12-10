import { ErrorState } from "../components/ErrorState.jsx";
import { SessionStatePanel } from "../components/SecurityStatePanels.jsx";
import { SESSION_STATES } from "../auth/sessionState.js";
import type { SessionState } from "../auth/sessionState.js";
import type { ReactNode } from "react";
import type { WorkspaceRefreshNotice } from "../workspace/workspaceRefreshNotice.js";

interface AlertsListPageProps {
  routeFallbackNotice?: string | null;
  refreshNotice?: WorkspaceRefreshNotice | null;
  sessionState?: SessionState | null;
  error?: unknown;
  onRetry?: () => void;
  children?: ReactNode;
}

export function AlertsListPage({
  routeFallbackNotice,
  refreshNotice,
  sessionState,
  error,
  onRetry,
  children
}: AlertsListPageProps) {
  const apiAccessError = isApiAccessError(error);
  const sessionBlocksDashboard = shouldBlockDashboard(sessionState);

  return (
    <div className="dashboardGrid pageEnter">
      {routeFallbackNotice && (
        <div className="statePanel warningPanel" role="status" aria-live="polite">
          <h3>Workspace route normalized.</h3>
          <p>{routeFallbackNotice}</p>
        </div>
      )}

      {refreshNotice && (
        <div className="statePanel warningPanel" role="status" aria-live="polite">
          <h3>{refreshNotice.title}</h3>
          <p>{refreshNotice.message}</p>
        </div>
      )}

      {apiAccessError
        ? <ErrorState error={error} onRetry={onRetry} />
        : sessionBlocksDashboard
          ? <SessionStatePanel sessionState={sessionState} onRetry={onRetry} />
          : children}
    </div>
  );
}

function shouldBlockDashboard(sessionState?: SessionState | null): boolean {
  const status = sessionState?.status;
  return status === SESSION_STATES.UNAUTHENTICATED
    || status === SESSION_STATES.EXPIRED
    || status === SESSION_STATES.ACCESS_DENIED
    || status === SESSION_STATES.AUTH_ERROR;
}

function isApiAccessError(error: unknown): boolean {
  if (typeof error !== "object" || error === null || !("status" in error)) return false;
  return error.status === 401 || error.status === 403;
}
