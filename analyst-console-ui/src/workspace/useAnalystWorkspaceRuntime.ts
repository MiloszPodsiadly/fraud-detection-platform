import { useCallback } from "react";
import { getSessionStateForApiError, getSessionStateForProvider } from "../auth/sessionState.js";
import type { SessionState } from "../auth/sessionState.js";
import { useFraudCaseWorkQueue } from "../fraudCases/useFraudCaseWorkQueue.js";
import { useFraudCaseWorkQueueSummary } from "../fraudCases/useFraudCaseWorkQueueSummary.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

interface AnalystWorkspaceRuntimeOptions {
  workspacePage: string;
  sharedWorkspaceReadsEnabled: boolean;
  canReadFraudCases: boolean | undefined;
  session: WorkspaceRuntime["session"];
  authProvider: WorkspaceRuntime["authProvider"];
  setSessionState: (state: SessionState) => void;
}

export function useAnalystWorkspaceRuntime({
  workspacePage,
  sharedWorkspaceReadsEnabled,
  canReadFraudCases,
  session,
  authProvider,
  setSessionState
}: AnalystWorkspaceRuntimeOptions) {
  const fraudCaseReadsEnabled = workspacePage === "analyst"
    && sharedWorkspaceReadsEnabled
    && canReadFraudCases === true;
  const handleWorkQueueSessionError = useCallback((apiError: unknown) => {
    setSessionState(getSessionStateForApiError(session, apiError) || getSessionStateForProvider(session, authProvider));
  }, [authProvider, session, setSessionState]);

  const workQueueState = useFraudCaseWorkQueue({
    enabled: fraudCaseReadsEnabled,
    onSessionError: handleWorkQueueSessionError
  });
  const summaryState = useFraudCaseWorkQueueSummary({
    enabled: fraudCaseReadsEnabled
  });

  return {
    workQueueState,
    summaryState
  };
}
