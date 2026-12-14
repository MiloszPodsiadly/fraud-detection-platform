import type { ReactNode } from "react";
import { ThreatAnalyticsWorkspacePanel } from "../operationsAnalytics/ThreatAnalyticsWorkspacePanel.js";
import { useOperationsAnalytics } from "../operationsAnalytics/useOperationsAnalytics.js";
import { SuspiciousTransactionWorkspacePage } from "../pages/SuspiciousTransactionWorkspacePage.jsx";
import { useSuspiciousTransactionReadView } from "./useSuspiciousTransactionReadView.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface SuspiciousTransactionWorkspaceRuntimeProps {
  sharedWorkspaceReadsEnabled: boolean;
  selectedSuspiciousTransactionId: string | null;
  onOpenSuspiciousLinkedAlertContext: (suspiciousTransactionId: string) => void;
  onOpenSuspiciousTransaction: (suspiciousTransactionId: string) => void;
  onCloseSuspiciousTransaction: () => void;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function SuspiciousTransactionWorkspaceRuntime({
  sharedWorkspaceReadsEnabled,
  selectedSuspiciousTransactionId,
  onOpenSuspiciousLinkedAlertContext,
  onOpenSuspiciousTransaction,
  onCloseSuspiciousTransaction,
  children
}: SuspiciousTransactionWorkspaceRuntimeProps) {
  const { apiClient, canReadAlerts, canReadSuspiciousTransactions, workspaceSessionResetKey } = useWorkspaceRuntime();
  const listIsVisible = !selectedSuspiciousTransactionId;
  const analytics = useOperationsAnalytics({
    enabled: sharedWorkspaceReadsEnabled && listIsVisible && Boolean(apiClient)
      && canReadSuspiciousTransactions === true,
    apiClient,
    sessionKey: workspaceSessionResetKey,
    canReadTransactions: false,
    canReadAlerts: false,
    canReadSuspiciousTransactions: canReadSuspiciousTransactions === true,
    canReadFraudCases: false
  });
  const readViewState = useSuspiciousTransactionReadView({
    enabled: sharedWorkspaceReadsEnabled && canReadSuspiciousTransactions === true,
    selectedSuspiciousTransactionId
  });
  const liveRefresh = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && listIsVisible && canReadSuspiciousTransactions === true,
    scopeKey: JSON.stringify([workspaceSessionResetKey, analytics.query]),
    intervalMs: LIVE_REFRESH_INTERVALS.charts,
    refresh: analytics.refresh
  });

  function refreshWorkspace(): Promise<unknown> {
    if (selectedSuspiciousTransactionId) {
      return readViewState.refreshDetail();
    }
    return Promise.all([readViewState.refreshList(), analytics.refresh()]);
  }

  return children(createWorkspaceRuntimeResult({
    workspaceContent: (
      <>
        {listIsVisible && (
          <ThreatAnalyticsWorkspacePanel
            source="suspicious-signals"
            panel={analytics.snapshot.suspiciousSignals}
            range={analytics.range}
            onRangeChange={analytics.setRange}
            refreshState={liveRefresh}
            onPauseChange={liveRefresh.setPaused}
          />
        )}
        <SuspiciousTransactionWorkspacePage
          readViewState={readViewState}
          canReadSuspiciousTransactions={canReadSuspiciousTransactions}
          canReadAlerts={canReadAlerts}
          selectedSuspiciousTransactionId={selectedSuspiciousTransactionId}
          onOpenSuspiciousTransaction={onOpenSuspiciousTransaction}
          onOpenSuspiciousLinkedAlertContext={onOpenSuspiciousLinkedAlertContext}
          onCloseSuspiciousTransaction={onCloseSuspiciousTransaction}
          onRefresh={listIsVisible ? () => { void refreshWorkspace(); } : undefined}
        />
      </>
    ),
    detailRouterState: {
      sourceSuspiciousTransaction: selectedSuspiciousTransactionId ? readViewState.detail : null,
      sourceSuspiciousTransactionLoading: readViewState.isLoadingDetail,
      sourceSuspiciousTransactionError: readViewState.detailError
    },
    error: selectedSuspiciousTransactionId ? readViewState.detailError : readViewState.listError,
    refreshWorkspace
  }));
}
