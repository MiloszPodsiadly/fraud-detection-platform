import type { ComponentProps } from "react";
import { GovernanceAnalyticsPanel } from "../components/GovernanceAnalyticsPanel.jsx";

interface Props {
  governanceAnalytics: ComponentProps<typeof GovernanceAnalyticsPanel>["analytics"];
  analyticsWindowDays: number;
  isAnalyticsLoading: boolean;
  analyticsError: unknown;
  onAnalyticsWindowDaysChange: ComponentProps<typeof GovernanceAnalyticsPanel>["onWindowDaysChange"];
  onAnalyticsRetry?: () => void;
  workspaceHeadingProps?: ComponentProps<typeof GovernanceAnalyticsPanel>["headingProps"];
}

export function ReportsWorkspacePage({
  governanceAnalytics,
  analyticsWindowDays,
  isAnalyticsLoading,
  analyticsError,
  onAnalyticsWindowDaysChange,
  onAnalyticsRetry,
  workspaceHeadingProps = {}
}: Props) {
  return (
    <GovernanceAnalyticsPanel
      analytics={governanceAnalytics}
      windowDays={analyticsWindowDays}
      isLoading={isAnalyticsLoading}
      error={analyticsError}
      onWindowDaysChange={onAnalyticsWindowDaysChange}
      onRetry={onAnalyticsRetry}
      headingProps={workspaceHeadingProps}
    />
  );
}
