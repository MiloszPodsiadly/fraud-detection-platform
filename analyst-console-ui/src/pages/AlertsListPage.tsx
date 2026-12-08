import { ErrorState } from "../components/ErrorState.jsx";
import { SessionStatePanel } from "../components/SecurityStatePanels.jsx";
import { SESSION_STATES } from "../auth/sessionState.js";
import { WorkspaceOverviewMetrics } from "../workspace/WorkspaceOverviewMetrics.jsx";
import type { WorkspaceOverviewMetricsProps } from "../workspace/WorkspaceOverviewMetrics.jsx";
import type { SessionState } from "../auth/sessionState.js";
import type { ReactNode } from "react";
import type { WorkspaceRefreshNotice } from "../workspace/workspaceRefreshNotice.js";

interface AlertsListPageProps extends WorkspaceOverviewMetricsProps {
  routeFallbackNotice?: string | null;
  refreshNotice?: WorkspaceRefreshNotice | null;
  sessionState?: SessionState | null;
  error?: unknown;
  onRetry?: () => void;
  children?: ReactNode;
}

export function AlertsListPage({
  workspacePage = "analyst",
  workspaceRoutes,
  routeFallbackNotice,
  refreshNotice,
  showWorkspaceCounters = true,
  workspaceCounters = { alerts: null, fraudCases: null, suspiciousTransactions: null, transactions: null },
  workspaceCountersStatus = { degraded: false, failedCounters: [], errorByCounter: {}, stale: false, lastRefreshedAt: null },
  canReadFraudCases,
  canReadAlerts,
  canReadTransactions,
  canReadSuspiciousTransactions,
  canReadGovernanceAdvisories,
  canReadModelGovernance,
  alertPage,
  transactionPage,
  advisoryQueue,
  governanceAnalytics,
  fraudCaseSummary,
  fraudCaseTotalElements,
  fraudCaseSummaryError,
  isFraudCaseSummaryLoading = false,
  sessionState,
  error,
  onRetry,
  children
}: AlertsListPageProps) {
  const apiAccessError = isApiAccessError(error);
  const sessionBlocksDashboard = shouldBlockDashboard(sessionState);

  return (
    <div className="dashboardGrid pageEnter">
      <WorkspaceOverviewMetrics
        workspacePage={workspacePage}
        workspaceRoutes={workspaceRoutes}
        showWorkspaceCounters={showWorkspaceCounters}
        workspaceCounters={workspaceCounters}
        workspaceCountersStatus={workspaceCountersStatus}
        canReadFraudCases={canReadFraudCases}
        canReadAlerts={canReadAlerts}
        canReadTransactions={canReadTransactions}
        canReadSuspiciousTransactions={canReadSuspiciousTransactions}
        canReadGovernanceAdvisories={canReadGovernanceAdvisories}
        canReadModelGovernance={canReadModelGovernance}
        alertPage={alertPage}
        transactionPage={transactionPage}
        advisoryQueue={advisoryQueue}
        governanceAnalytics={governanceAnalytics}
        fraudCaseSummary={fraudCaseSummary}
        fraudCaseTotalElements={fraudCaseTotalElements}
        fraudCaseSummaryError={fraudCaseSummaryError}
        isFraudCaseSummaryLoading={isFraudCaseSummaryLoading}
      />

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

      {workspaceCountersStatus.degraded && (
        <div className="statePanel warningPanel" role="status" aria-live="polite">
          <h3>Some workspace counters are temporarily unavailable.</h3>
          <p>
            {workspaceCountersStatus.stale
              ? "Last known counter values are marked as stale."
              : "Unavailable counters are not shown as zero."}
          </p>
          {workspaceCountersStatus.lastRefreshedAt && (
            <p>Last successful refresh {new Date(workspaceCountersStatus.lastRefreshedAt).toLocaleString()}.</p>
          )}
          {typeof workspaceCountersStatus.refresh === "function" && (
            <button className="secondaryButton" type="button" onClick={workspaceCountersStatus.refresh}>
              Retry counters
            </button>
          )}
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
