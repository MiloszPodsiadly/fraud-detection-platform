import type { ComponentProps } from "react";
import { GovernanceReviewQueue } from "../components/GovernanceReviewQueue.jsx";

interface Props {
  advisoryQueue: ComponentProps<typeof GovernanceReviewQueue>["advisoryQueue"];
  advisoryQueueRequest: ComponentProps<typeof GovernanceReviewQueue>["filters"];
  isGovernanceLoading: boolean;
  governanceError: unknown;
  governanceAuditHistories: ComponentProps<typeof GovernanceReviewQueue>["auditHistories"];
  session: ComponentProps<typeof GovernanceReviewQueue>["session"];
  canWriteGovernanceAudit: boolean | undefined;
  onAdvisoryQueueRequestChange: ComponentProps<typeof GovernanceReviewQueue>["onFiltersChange"];
  onGovernanceRetry?: () => void;
  onRecordGovernanceAudit: ComponentProps<typeof GovernanceReviewQueue>["onRecordAudit"];
  workspaceHeadingProps?: ComponentProps<typeof GovernanceReviewQueue>["headingProps"];
}

export function GovernanceWorkspacePage({
  advisoryQueue,
  advisoryQueueRequest,
  isGovernanceLoading,
  governanceError,
  governanceAuditHistories,
  session,
  canWriteGovernanceAudit,
  onAdvisoryQueueRequestChange,
  onGovernanceRetry,
  onRecordGovernanceAudit,
  workspaceHeadingProps = {}
}: Props) {
  return (
    <GovernanceReviewQueue
      advisoryQueue={advisoryQueue}
      filters={advisoryQueueRequest}
      isLoading={isGovernanceLoading}
      error={governanceError}
      auditHistories={governanceAuditHistories}
      session={session}
      canRecordAudit={canWriteGovernanceAudit === true}
      onFiltersChange={onAdvisoryQueueRequestChange}
      onRetry={onGovernanceRetry}
      onRecordAudit={onRecordGovernanceAudit}
      headingProps={workspaceHeadingProps}
    />
  );
}
