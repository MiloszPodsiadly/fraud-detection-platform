import type { ReactNode } from "react";
import { OperationsOverviewPage } from "../operationsAnalytics/OperationsOverviewPage.js";
import { useOperationsAnalytics } from "../operationsAnalytics/useOperationsAnalytics.js";
import { useAlertQueue } from "./useAlertQueue.js";
import { useScoredTransactionStream } from "./useScoredTransactionStream.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRoute } from "./WorkspaceRouteRegistry.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface OperationsOverviewWorkspaceRuntimeProps {
  route: WorkspaceRoute;
  sharedWorkspaceReadsEnabled: boolean;
  onOpenAlert: (alertId: string) => void;
  onOpenScoredTransaction: (transactionId: string, scoringOccurrenceToken: string) => void;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function OperationsOverviewWorkspaceRuntime({
  route,
  sharedWorkspaceReadsEnabled,
  onOpenAlert,
  onOpenScoredTransaction,
  children
}: OperationsOverviewWorkspaceRuntimeProps) {
  const {
    apiClient,
    workspaceSessionResetKey,
    canReadTransactions,
    canReadAlerts,
    canReadSuspiciousTransactions,
    canReadFraudCases
  } = useWorkspaceRuntime();
  const transactionRead = canReadTransactions === true;
  const alertRead = canReadAlerts === true;
  const suspiciousRead = canReadSuspiciousTransactions === true;
  const fraudCaseRead = canReadFraudCases === true;
  const hasAnyOverviewRead = transactionRead || alertRead || suspiciousRead || fraudCaseRead;
  const transactionStream = useScoredTransactionStream({
    enabled: sharedWorkspaceReadsEnabled && transactionRead,
    autoLoad: false
  });
  const alertQueue = useAlertQueue({
    enabled: sharedWorkspaceReadsEnabled && alertRead,
    autoLoad: false
  });
  const analytics = useOperationsAnalytics({
    enabled: sharedWorkspaceReadsEnabled && Boolean(apiClient),
    apiClient,
    sessionKey: workspaceSessionResetKey,
    canReadTransactions: transactionRead,
    canReadAlerts: alertRead,
    canReadSuspiciousTransactions: suspiciousRead,
    canReadFraudCases: fraudCaseRead
  });
  async function refreshOverview() {
    const reads: Promise<unknown>[] = [analytics.refresh()];
    if (sharedWorkspaceReadsEnabled && transactionRead) reads.push(transactionStream.refreshForPolling());
    if (sharedWorkspaceReadsEnabled && alertRead) reads.push(alertQueue.refreshForPolling());
    await Promise.all(reads);
  }
  const refreshState = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && Boolean(apiClient) && hasAnyOverviewRead,
    scopeKey: JSON.stringify([analytics.scopeKey, transactionStream.request, alertQueue.request]),
    intervalMs: LIVE_REFRESH_INTERVALS.charts,
    refresh: refreshOverview
  });

  function refreshWorkspace() {
    void refreshState.refreshNow();
  }

  return children(createWorkspaceRuntimeResult({
    workspaceContent: (
      <OperationsOverviewPage
        range={analytics.range}
        onRangeChange={analytics.setRange}
        query={analytics.query}
        snapshot={analytics.snapshot}
        transactionActivity={{
          status: !sharedWorkspaceReadsEnabled || !apiClient
            ? "unavailable"
            : !transactionRead
              ? "restricted"
              : transactionStream.error
                ? "error"
                : transactionStream.lastSuccessfulAt
                  ? "ready"
                  : "loading",
          records: transactionStream.page.content,
          stale: transactionStream.isStale
        }}
        alertActivity={{
          status: !sharedWorkspaceReadsEnabled || !apiClient
            ? "unavailable"
            : !alertRead
              ? "restricted"
              : alertQueue.error
                ? "error"
                : alertQueue.hasLoaded
                  ? "ready"
                  : "loading",
          records: alertQueue.page.content,
          stale: false
        }}
        onOpenAlert={onOpenAlert}
        onOpenScoredTransaction={onOpenScoredTransaction}
        refreshState={refreshState}
        onPauseChange={refreshState.setPaused}
        onRefresh={refreshWorkspace}
      />
    ),
    refreshWorkspace
  }));
}
