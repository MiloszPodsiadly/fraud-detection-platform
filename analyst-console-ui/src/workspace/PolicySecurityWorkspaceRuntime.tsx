import type { ReactNode } from "react";
import { PolicySecurityPage } from "../pages/PolicySecurityPage.jsx";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { createWorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";

interface PolicySecurityWorkspaceRuntimeProps {
  sharedWorkspaceReadsEnabled: boolean;
  children: (result: WorkspaceRuntimeResult) => ReactNode;
}

export function PolicySecurityWorkspaceRuntime({ sharedWorkspaceReadsEnabled, children }: PolicySecurityWorkspaceRuntimeProps) {
  const { apiClient, workspaceSessionResetKey, canReadPolicySecurity } = useWorkspaceRuntime();
  const workspaceContent = apiClient
    ? <PolicySecurityPage key={workspaceSessionResetKey} apiClient={apiClient}
      enabled={sharedWorkspaceReadsEnabled && canReadPolicySecurity === true} />
    : <p>Security workspace access is unavailable.</p>;
  return children(createWorkspaceRuntimeResult({
    workspaceContent,
    refreshWorkspace: () => Promise.resolve()
  }));
}
