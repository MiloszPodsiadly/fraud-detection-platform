import type { ReactNode } from "react";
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
  const { canReadAlerts, workspaceSessionResetKey } = useWorkspaceRuntime();
  const alertQueueState = useAlertQueue({
    enabled: sharedWorkspaceReadsEnabled && canReadAlerts === true,
    autoLoad: false
  });
  const liveRefresh = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && canReadAlerts === true,
    scopeKey: JSON.stringify([workspaceSessionResetKey, alertQueueState.request]),
    intervalMs: LIVE_REFRESH_INTERVALS.alerts,
    refresh: alertQueueState.refreshForPolling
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
      <FraudTransactionWorkspaceContainer
        headingLabel={route.heading.label}
        alertQueueState={alertQueueState}
        liveRefreshState={liveRefresh}
        onLiveUpdatePauseChange={liveRefresh.setPaused}
        canReadAlerts={canReadAlerts}
        hasLoaded={alertQueueState.hasLoaded}
        onRetryWorkspace={refreshWorkspace}
        onPageChange={changeAlertPage}
        onPageSizeChange={changeAlertPageSize}
        onOpenAlert={onOpenAlert}
      />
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
