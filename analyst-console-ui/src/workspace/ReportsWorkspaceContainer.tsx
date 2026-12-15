import { ReportsWorkspacePage } from "../pages/ReportsWorkspacePage.jsx";
import type { useGovernanceAnalytics } from "./useGovernanceAnalytics.js";

interface ReportsWorkspaceContainerProps {
  headingLabel?: string;
  analyticsState: Omit<ReturnType<typeof useGovernanceAnalytics>, "refresh"> & { refresh: () => void };
}

export function ReportsWorkspaceContainer({ headingLabel = "Review visibility", analyticsState }: ReportsWorkspaceContainerProps) {
  return (
    <ReportsWorkspacePage
      governanceAnalytics={analyticsState.analytics}
      analyticsWindowDays={analyticsState.windowDays}
      isAnalyticsLoading={analyticsState.isLoading}
      analyticsError={analyticsState.error}
      onAnalyticsWindowDaysChange={analyticsState.setWindowDays}
      onAnalyticsRetry={analyticsState.refresh}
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
