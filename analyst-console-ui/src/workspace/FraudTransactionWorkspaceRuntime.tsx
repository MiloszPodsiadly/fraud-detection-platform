import type { ReactNode } from "react";
import { ThreatAnalyticsWorkspacePanel } from "../operationsAnalytics/ThreatAnalyticsWorkspacePanel.js";
import { useOperationsAnalytics } from "../operationsAnalytics/useOperationsAnalytics.js";
import { FraudTransactionWorkspaceContainer } from "./FraudTransactionWorkspaceContainer.jsx";
import { useAlertQueue } from "./useAlertQueue.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface FraudTransactionWorkspaceRuntimeProps {
  route: { heading: { label: string } };
  sharedWorkspaceReadsEnabled: boolean;
  onOpenAlert: (alertId: string) => void;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function FraudTransactionWorkspaceRuntime({
  route,
  sharedWorkspaceReadsEnabled,
  onOpenAlert,
  children
}: FraudTransactionWorkspaceRuntimeProps) {
  const { apiClient, canReadAlerts, workspaceSessionResetKey } = useWorkspaceRuntime();
  const analytics = useOperationsAnalytics({
    enabled: sharedWorkspaceReadsEnabled && Boolean(apiClient) && canReadAlerts === true,
    apiClient,
    sessionKey: workspaceSessionResetKey,
    canReadTransactions: false,
    canReadAlerts: canReadAlerts === true,
    canReadSuspiciousTransactions: false,
    canReadFraudCases: false
  });
  const alertQueueState = useAlertQueue({
    enabled: sharedWorkspaceReadsEnabled && canReadAlerts === true,
    autoLoad: false
  });
  const liveRefresh = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && canReadAlerts === true,
    scopeKey: JSON.stringify([workspaceSessionResetKey, alertQueueState.request, analytics.query]),
    intervalMs: LIVE_REFRESH_INTERVALS.alerts,
    refresh: async () => {
      await Promise.all([alertQueueState.refreshForPolling(), analytics.refresh()]);
    }
  });

  function changeAlertPage(page: number) {
    alertQueueState.setRequest((current) => ({ ...current, page }));
  }

  function changeAlertPageSize(size: number) {
    alertQueueState.setRequest({ page: 0, size });
  }

  function refreshWorkspace() {
    void liveRefresh.refreshNow();
  }

  return children(createWorkspaceRuntimeResult({
    workspaceContent: (
      <>
        <ThreatAnalyticsWorkspacePanel
          source="alerts"
          panel={analytics.snapshot.alerts}
          range={analytics.range}
          onRangeChange={analytics.setRange}
          refreshState={liveRefresh}
          onPauseChange={liveRefresh.setPaused}
        />
        <FraudTransactionWorkspaceContainer
          headingLabel={route.heading.label}
          alertQueueState={alertQueueState}
          canReadAlerts={canReadAlerts}
          hasLoaded={alertQueueState.hasLoaded}
          onRetryWorkspace={refreshWorkspace}
          onPageChange={changeAlertPage}
          onPageSizeChange={changeAlertPageSize}
          onOpenAlert={onOpenAlert}
        />
      </>
    ),
    navigationState: {
      alertPage: alertQueueState.hasLoaded && !alertQueueState.error
        ? alertQueueState.page
        : null
    },
    detailRouterState: {
      alertQueueState
    },
    error: alertQueueState.error,
    refreshWorkspace
  }));
}
