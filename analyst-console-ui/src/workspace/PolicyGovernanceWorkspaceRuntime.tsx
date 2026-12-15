import type { ReactNode } from "react";
import { PolicyGovernancePage } from "../pages/PolicyGovernancePage.jsx";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface PolicyGovernanceWorkspaceRuntimeProps {
  sharedWorkspaceReadsEnabled: boolean;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function PolicyGovernanceWorkspaceRuntime({ sharedWorkspaceReadsEnabled, children }: PolicyGovernanceWorkspaceRuntimeProps) {
  const { apiClient, workspaceSessionResetKey, canReadPolicyGovernance } = useWorkspaceRuntime();
  const page = <PolicyGovernancePage
    key={workspaceSessionResetKey}
    apiClient={apiClient}
    enabled={sharedWorkspaceReadsEnabled && canReadPolicyGovernance === true}
  />;
  return children(createWorkspaceRuntimeResult({
    workspaceContent: page,
    refreshWorkspace: () => Promise.resolve()
  }));
}
