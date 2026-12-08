import { FraudCaseWorkQueuePanel } from "../components/FraudCaseWorkQueuePanel.jsx";
import type { HTMLAttributes } from "react";
import type { WorkQueue } from "../fraudCases/workQueueState.js";
import type { WorkQueueRequest } from "../fraudCases/workQueueState.js";

type WorkQueueEditableField = Exclude<keyof WorkQueueRequest, "cursor">;

interface AnalystWorkspacePageProps {
  canReadFraudCases?: boolean;
  fraudCaseSummaryError: unknown;
  fraudCaseWorkQueue: WorkQueue;
  fraudCaseWorkQueueRequest: WorkQueueRequest;
  fraudCaseWorkQueueDraftFilters: WorkQueueRequest;
  fraudCaseWorkQueueWarning: { type: string } | null;
  fraudCaseWorkQueueFilterError: string | null;
  fraudCaseWorkQueueLastRefreshedAt: string | null;
  isFraudCaseWorkQueueLoading: boolean;
  fraudCaseWorkQueueError: unknown;
  onFraudCaseSummaryRetry: () => void;
  onFraudCaseWorkQueueDraftChange: <K extends WorkQueueEditableField>(name: K, value: WorkQueueRequest[K]) => void;
  onFraudCaseWorkQueueApplyFilters: () => void;
  onFraudCaseWorkQueueResetFilters: () => void;
  onFraudCaseWorkQueueRetry: () => void;
  onFraudCaseWorkQueueRefreshFirstSlice: () => void;
  onFraudCaseWorkQueueLoadMore: () => void;
  onOpenFraudCase: (caseId: string) => void;
  workspaceHeadingProps?: HTMLAttributes<HTMLHeadingElement>;
}

export function AnalystWorkspacePage({
  canReadFraudCases,
  fraudCaseSummaryError,
  fraudCaseWorkQueue,
  fraudCaseWorkQueueRequest,
  fraudCaseWorkQueueDraftFilters,
  fraudCaseWorkQueueWarning,
  fraudCaseWorkQueueFilterError,
  fraudCaseWorkQueueLastRefreshedAt,
  isFraudCaseWorkQueueLoading,
  fraudCaseWorkQueueError,
  onFraudCaseSummaryRetry,
  onFraudCaseWorkQueueDraftChange,
  onFraudCaseWorkQueueApplyFilters,
  onFraudCaseWorkQueueResetFilters,
  onFraudCaseWorkQueueRetry,
  onFraudCaseWorkQueueRefreshFirstSlice,
  onFraudCaseWorkQueueLoadMore,
  onOpenFraudCase,
  workspaceHeadingProps = {}
}: AnalystWorkspacePageProps) {
  if (canReadFraudCases === false) {
    return (
      <div className="statePanel" role="alert">
        <h3>Fraud case access denied.</h3>
        <p>This session does not include fraud case read authority.</p>
      </div>
    );
  }

  return (
    <>
      <FraudCaseWorkQueuePanel
        queue={fraudCaseWorkQueue}
        request={fraudCaseWorkQueueRequest}
        draftRequest={fraudCaseWorkQueueDraftFilters}
        isLoading={isFraudCaseWorkQueueLoading}
        error={fraudCaseWorkQueueError}
        warning={fraudCaseWorkQueueWarning}
        validationError={fraudCaseWorkQueueFilterError}
        lastRefreshedAt={fraudCaseWorkQueueLastRefreshedAt}
        onDraftChange={onFraudCaseWorkQueueDraftChange}
        onApplyFilters={onFraudCaseWorkQueueApplyFilters}
        onResetFilters={onFraudCaseWorkQueueResetFilters}
        onLoadMore={onFraudCaseWorkQueueLoadMore}
        onRetry={onFraudCaseWorkQueueRetry}
        onRefreshFirstSlice={onFraudCaseWorkQueueRefreshFirstSlice}
        onOpenCase={onOpenFraudCase}
        headingProps={workspaceHeadingProps}
      />

      {Boolean(fraudCaseSummaryError) && (
        <div className="statePanel warningPanel" role="status">
          <h3>Global fraud case count unavailable.</h3>
          <p>The work queue can still load. Retry only the global point-in-time summary.</p>
          <button className="secondaryButton" type="button" onClick={onFraudCaseSummaryRetry}>
            Retry summary
          </button>
        </div>
      )}
    </>
  );
}
