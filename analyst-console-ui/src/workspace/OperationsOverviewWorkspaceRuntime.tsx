import { useEffect, useRef } from "react";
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
  const hasHistoricalAnalyticsRead = transactionRead || alertRead || suspiciousRead;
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
  async function refreshHistoricalOverview() {
    const reads: Promise<unknown>[] = [analytics.refresh()];
    if (sharedWorkspaceReadsEnabled && transactionRead) reads.push(transactionStream.refreshForPolling());
    if (sharedWorkspaceReadsEnabled && alertRead) reads.push(alertQueue.refreshForPolling());
    await Promise.all(reads);
  }
  const refreshState = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && Boolean(apiClient) && hasHistoricalAnalyticsRead,
    scopeKey: JSON.stringify([analytics.refreshScopeKey, transactionStream.request, alertQueue.request]),
    intervalMs: LIVE_REFRESH_INTERVALS.charts,
    refresh: refreshHistoricalOverview,
    deferStart: true
  });
  const fraudCaseRefreshState = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && Boolean(apiClient) && fraudCaseRead,
    scopeKey: analytics.fraudCaseScopeKey,
    intervalMs: LIVE_REFRESH_INTERVALS.fraudCaseSnapshot,
    refresh: analytics.refreshFraudCases,
    deferStart: true
  });
  const previousWindowKeyRef = useRef(analytics.windowKey);
  useEffect(() => {
    const previousWindowKey = previousWindowKeyRef.current;
    previousWindowKeyRef.current = analytics.windowKey;
    if (previousWindowKey !== analytics.windowKey && !refreshState.paused && !refreshState.suspensionReason) {
      void refreshState.refreshNow();
    }
  }, [analytics.windowKey, refreshState.paused, refreshState.suspensionReason, refreshState.refreshNow]);

  function refreshWorkspace() {
    void Promise.all([refreshState.refreshNow(), fraudCaseRefreshState.refreshNow()]);
  }

  function setOverviewPaused(paused: boolean) {
    refreshState.setPaused(paused);
    fraudCaseRefreshState.setPaused(paused);
    if (!paused) refreshWorkspace();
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
        onPauseChange={setOverviewPaused}
        onRefresh={refreshWorkspace}
      />
    ),
    refreshWorkspace
  }));
}
