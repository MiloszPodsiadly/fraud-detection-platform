import type { ComponentProps } from "react";
import { AnalystWorkspacePage } from "../pages/AnalystWorkspacePage.jsx";

type AnalystPageProps = ComponentProps<typeof AnalystWorkspacePage>;

interface WorkQueueState {
  queue: AnalystPageProps["fraudCaseWorkQueue"];
  committedFilters: AnalystPageProps["fraudCaseWorkQueueRequest"];
  draftFilters: AnalystPageProps["fraudCaseWorkQueueDraftFilters"];
  warning: AnalystPageProps["fraudCaseWorkQueueWarning"];
  filterError: AnalystPageProps["fraudCaseWorkQueueFilterError"];
  lastRefreshedAt: AnalystPageProps["fraudCaseWorkQueueLastRefreshedAt"];
  isLoading: AnalystPageProps["isFraudCaseWorkQueueLoading"];
  error: AnalystPageProps["fraudCaseWorkQueueError"];
  updateDraftFilter: AnalystPageProps["onFraudCaseWorkQueueDraftChange"];
  applyFilters: AnalystPageProps["onFraudCaseWorkQueueApplyFilters"];
  resetFilters: AnalystPageProps["onFraudCaseWorkQueueResetFilters"];
  refreshFirstSlice: AnalystPageProps["onFraudCaseWorkQueueRefreshFirstSlice"];
  loadMore: AnalystPageProps["onFraudCaseWorkQueueLoadMore"];
}

interface SummaryState {
  summary: AnalystPageProps["fraudCaseSummary"];
  hasLoaded: AnalystPageProps["hasFraudCaseSummary"];
  isLoading: AnalystPageProps["isFraudCaseSummaryLoading"];
  error: AnalystPageProps["fraudCaseSummaryError"];
  retry: AnalystPageProps["onFraudCaseSummaryRetry"];
}

interface AnalystWorkspaceContainerProps {
  canReadFraudCases?: boolean;
  headingLabel?: string;
  workQueueState: WorkQueueState;
  summaryState: SummaryState;
  onOpenFraudCase: AnalystPageProps["onOpenFraudCase"];
}

export function AnalystWorkspaceContainer({
  canReadFraudCases,
  headingLabel = "Fraud Case Work Queue",
  workQueueState,
  summaryState,
  onOpenFraudCase
}: AnalystWorkspaceContainerProps) {
  return (
    <AnalystWorkspacePage
      canReadFraudCases={canReadFraudCases}
      fraudCaseSummary={summaryState.summary}
      hasFraudCaseSummary={summaryState.hasLoaded}
      isFraudCaseSummaryLoading={summaryState.isLoading}
      fraudCaseSummaryError={summaryState.error}
      fraudCaseWorkQueue={workQueueState.queue}
      fraudCaseWorkQueueRequest={workQueueState.committedFilters}
      fraudCaseWorkQueueDraftFilters={workQueueState.draftFilters}
      fraudCaseWorkQueueWarning={workQueueState.warning}
      fraudCaseWorkQueueFilterError={workQueueState.filterError}
      fraudCaseWorkQueueLastRefreshedAt={workQueueState.lastRefreshedAt}
      isFraudCaseWorkQueueLoading={workQueueState.isLoading}
      fraudCaseWorkQueueError={workQueueState.error}
      onFraudCaseSummaryRetry={summaryState.retry}
      onFraudCaseWorkQueueDraftChange={workQueueState.updateDraftFilter}
      onFraudCaseWorkQueueApplyFilters={workQueueState.applyFilters}
      onFraudCaseWorkQueueResetFilters={workQueueState.resetFilters}
      onFraudCaseWorkQueueRetry={workQueueState.refreshFirstSlice}
      onFraudCaseWorkQueueRefreshFirstSlice={workQueueState.refreshFirstSlice}
      onFraudCaseWorkQueueLoadMore={workQueueState.loadMore}
      onOpenFraudCase={onOpenFraudCase}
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
