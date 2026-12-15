import type { ComponentProps } from "react";
import { GovernanceWorkspacePage } from "../pages/GovernanceWorkspacePage.jsx";
import type { useGovernanceQueue } from "./useGovernanceQueue.js";

type GovernancePageProps = ComponentProps<typeof GovernanceWorkspacePage>;
type GovernanceQueueState = ReturnType<typeof useGovernanceQueue>;

interface GovernanceWorkspaceContainerProps {
  headingLabel?: string;
  queueState: GovernanceQueueState;
  session?: GovernancePageProps["session"] | undefined;
  canWriteGovernanceAudit?: boolean;
  onRecordGovernanceAudit: GovernancePageProps["onRecordGovernanceAudit"];
}

export function GovernanceWorkspaceContainer({
  headingLabel = "Operator review queue",
  queueState,
  session,
  canWriteGovernanceAudit,
  onRecordGovernanceAudit
}: GovernanceWorkspaceContainerProps) {
  return (
    <GovernanceWorkspacePage
      advisoryQueue={queueState.queue}
      advisoryQueueRequest={queueState.request}
      isGovernanceLoading={queueState.isLoading}
      governanceError={queueState.error}
      governanceAuditHistories={queueState.auditHistories}
      session={session ?? null}
      canWriteGovernanceAudit={canWriteGovernanceAudit}
      onAdvisoryQueueRequestChange={queueState.setRequest}
      onGovernanceRetry={queueState.refresh}
      onRecordGovernanceAudit={onRecordGovernanceAudit}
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
