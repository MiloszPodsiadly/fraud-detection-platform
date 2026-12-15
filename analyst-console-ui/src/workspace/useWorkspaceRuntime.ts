import { createContext, useContext } from "react";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

export const WorkspaceRuntimeContext = createContext<WorkspaceRuntime | null>(null);

export function useWorkspaceRuntime() {
  const runtime = useContext(WorkspaceRuntimeContext);
  if (!runtime) {
    throw new Error("useWorkspaceRuntime must be used within WorkspaceRuntimeProvider");
  }
  return runtime;
}

export function useOptionalWorkspaceRuntime() {
  return useContext(WorkspaceRuntimeContext);
}

export function workspaceReadSessionKey(
  resetKey: string | undefined,
  session: WorkspaceRuntime["session"],
  authProvider: WorkspaceRuntime["authProvider"]
): string {
  return JSON.stringify([
    resetKey,
    authProvider?.kind,
    session?.userId,
    session?.actorId,
    session?.issuer,
    session?.subject,
    session?.roles,
    session?.authorities
  ]);
}
