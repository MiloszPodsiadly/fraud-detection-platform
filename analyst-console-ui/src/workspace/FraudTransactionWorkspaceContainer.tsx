import type { ComponentProps } from "react";
import { FraudTransactionWorkspacePage } from "../pages/FraudTransactionWorkspacePage.jsx";
import type { useAlertQueue } from "./useAlertQueue.js";
import { WorkspaceLiveUpdateControl } from "./WorkspaceLiveUpdateControl.js";
import type { WorkspaceRefreshCoordinatorState } from "./workspaceRefreshCoordinator.js";

type FraudTransactionPageProps = ComponentProps<typeof FraudTransactionWorkspacePage>;
type AlertQueueState = ReturnType<typeof useAlertQueue>;

interface FraudTransactionWorkspaceContainerProps {
  headingLabel?: string;
  alertQueueState: AlertQueueState;
  liveRefreshState?: WorkspaceRefreshCoordinatorState;
  onLiveUpdatePauseChange?: (paused: boolean) => void;
  canReadAlerts?: boolean;
  hasLoaded?: boolean;
  onRetryWorkspace?: FraudTransactionPageProps["onRetry"];
  onPageChange: FraudTransactionPageProps["onAlertPageChange"];
  onPageSizeChange: FraudTransactionPageProps["onAlertPageSizeChange"];
  onOpenAlert: FraudTransactionPageProps["onOpenAlert"];
}

export function FraudTransactionWorkspaceContainer({
  headingLabel = "Alert review queue",
  alertQueueState,
  liveRefreshState,
  onLiveUpdatePauseChange,
  canReadAlerts,
  hasLoaded,
  onRetryWorkspace,
  onPageChange,
  onPageSizeChange,
  onOpenAlert
}: FraudTransactionWorkspaceContainerProps) {
  return (
    <FraudTransactionWorkspacePage
      alertPage={alertQueueState.page}
      viewIdentity={alertQueueState.viewIdentity}
      canReadAlerts={canReadAlerts}
      hasLoaded={hasLoaded}
      isLoading={alertQueueState.isLoading}
      error={alertQueueState.error}
      onRetry={onRetryWorkspace}
      liveUpdateControl={liveRefreshState && onLiveUpdatePauseChange
        ? <WorkspaceLiveUpdateControl state={liveRefreshState} onPauseChange={onLiveUpdatePauseChange} />
        : null}
      onAlertPageChange={onPageChange}
      onAlertPageSizeChange={onPageSizeChange}
      onOpenAlert={onOpenAlert}
      workspaceHeadingProps={workspaceHeadingProps(headingLabel)}
    />
  );
}

function workspaceHeadingProps(label: string) {
  return {
    tabIndex: -1,
    "data-workspace-heading": "",
    "data-workspace-label": label
  };
}
