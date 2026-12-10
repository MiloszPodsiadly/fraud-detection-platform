import { useMemo } from "react";
import { useOptionalWorkspaceRuntime, workspaceReadSessionKey } from "../workspace/useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";

type Client = NonNullable<WorkspaceRuntime["apiClient"]>;
type FraudCaseRead = "listFraudCaseWorkQueue" | "getFraudCaseWorkQueueSummary";

export interface FraudCaseReadOptions<Method extends FraudCaseRead> {
  enabled?: boolean;
  canReadFraudCases?: boolean;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
  apiClient?: Pick<Client, Method> | null;
}

export function useFraudCaseReadOwner<Method extends FraudCaseRead>(
  method: Method,
  { enabled = false, canReadFraudCases, session, authProvider, apiClient }: FraudCaseReadOptions<Method>
) {
  const runtime = useOptionalWorkspaceRuntime();
  const client = apiClient === undefined ? runtime?.apiClient : apiClient;
  const activeSession = session === undefined ? runtime?.session : session;
  const activeProvider = authProvider === undefined ? runtime?.authProvider : authProvider;
  const allowed = canReadFraudCases === undefined ? runtime?.canReadFraudCases : canReadFraudCases;
  const active = enabled && allowed !== false && typeof client?.[method] === "function";
  const sessionKey = workspaceReadSessionKey(runtime?.workspaceSessionResetKey, activeSession, activeProvider);
  return useMemo(() => ({ active, client, sessionKey }), [active, client, sessionKey]);
}
