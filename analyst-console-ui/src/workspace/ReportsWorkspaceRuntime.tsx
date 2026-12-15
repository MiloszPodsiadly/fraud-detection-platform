import type { ReactNode } from "react";
import { ReportsWorkspaceContainer } from "./ReportsWorkspaceContainer.jsx";
import { useGovernanceAnalytics } from "./useGovernanceAnalytics.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface ReportsWorkspaceRuntimeProps {
  route: { heading: { label: string } };
  sharedWorkspaceReadsEnabled: boolean;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function ReportsWorkspaceRuntime({
  route,
  sharedWorkspaceReadsEnabled,
  children
}: ReportsWorkspaceRuntimeProps) {
  const { canReadGovernanceAdvisories, workspaceSessionResetKey } = useWorkspaceRuntime();
  const analyticsState = useGovernanceAnalytics({
    enabled: sharedWorkspaceReadsEnabled && canReadGovernanceAdvisories === true,
    autoLoad: false
  });
  const analyticsRefresh = useWorkspaceRefreshCoordinator({
    enabled: sharedWorkspaceReadsEnabled && canReadGovernanceAdvisories === true,
    scopeKey: JSON.stringify([workspaceSessionResetKey, analyticsState.windowDays]),
    intervalMs: LIVE_REFRESH_INTERVALS.charts,
    refresh: analyticsState.refreshForPolling
  });

  function refreshWorkspace() {
    void analyticsRefresh.refreshNow();
  }

  return children(createWorkspaceRuntimeResult({
    workspaceContent: (
      <ReportsWorkspaceContainer
        headingLabel={route.heading.label}
        analyticsState={{ ...analyticsState, refresh: analyticsRefresh.refreshNow }}
      />
    ),
    navigationState: {
      governanceAnalytics: analyticsState.analytics
    },
    error: analyticsState.error,
    refreshWorkspace
  }));
}
