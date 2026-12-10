import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import { useOptionalWorkspaceRuntime, workspaceReadSessionKey } from "./useWorkspaceRuntime.js";

type CurrentEvidenceMethod = "getCurrentModelCard" | "getCurrentShadowPerformanceSummary" | "getCurrentPromotionReviewReadinessReport";
type CurrentReadCapability = "canReadModelCard" | "canReadShadowPerformance" | "canReadPromotionReadiness";
type EvidenceMethod = CurrentEvidenceMethod | "getExactModelShadowPerformance";
type ReadCapability = CurrentReadCapability | "canReadExactModelShadowPerformance";
export type ModelEvidenceClient<Method extends EvidenceMethod> = Pick<NonNullable<WorkspaceRuntime["apiClient"]>, Method>;

export interface ModelEvidenceReadOptions<Method extends EvidenceMethod> {
  enabled?: boolean;
  apiClient?: ModelEvidenceClient<Method> | null;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
}

const INVALID_RESPONSE = Object.freeze({ state: "invalid-response" });
type EvidenceResponse<Data> = (Data & { state?: never }) | typeof INVALID_RESPONSE;
type ReadState<Owner, Selection, Data> = { owner: Owner; selection: Selection } & (
  | { status: "idle" | "loading"; data: null; error: null }
  | { status: "ready"; data: Data; error: null }
  | { status: "failed"; data: null; error: unknown }
);

export function useModelEvidenceRead<Method extends EvidenceMethod, Selection, Data extends object>(
  { enabled = true, apiClient, session, authProvider }: ModelEvidenceReadOptions<Method>,
  capability: ReadCapability,
  request: (client: ModelEvidenceClient<Method>, selection: Selection, signal: AbortSignal) => Promise<EvidenceResponse<Data>>
) {
  const runtime = useOptionalWorkspaceRuntime();
  const client: ModelEvidenceClient<Method> | null | undefined = apiClient === undefined ? runtime?.apiClient : apiClient;
  const sessionKey = workspaceReadSessionKey(
    runtime?.workspaceSessionResetKey,
    session === undefined ? runtime?.session : session,
    authProvider === undefined ? runtime?.authProvider : authProvider
  );
  const active = enabled && runtime?.[capability] !== false && Boolean(client);
  const owner = useMemo(() => ({ active, client, sessionKey }), [active, client, sessionKey]);
  const [state, setState] = useState<ReadState<typeof owner, Selection, Data> | null>(null);
  const activeOwner = useRef<typeof owner | null>(null);
  const currentSelection = useRef<{ owner: typeof owner; value: Selection } | null>(null);
  const pendingRequest = useRef<AbortController | null>(null);

  const cancel = useCallback(() => {
    pendingRequest.current?.abort();
    pendingRequest.current = null;
    currentSelection.current = null;
  }, []);

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => {
      activeOwner.current = null;
      cancel();
    };
  }, [cancel, owner]);

  const clear = useCallback(() => {
    if (activeOwner.current === owner) {
      cancel();
      setState(null);
    }
  }, [cancel, owner]);

  const load = useCallback(async (selection: Selection) => {
    if (activeOwner.current !== owner || !owner.active || !owner.client) {
      return null;
    }

    pendingRequest.current?.abort();
    const controller = new AbortController();
    pendingRequest.current = controller;
    currentSelection.current = { owner, value: selection };
    const isCurrent = () => activeOwner.current === owner && pendingRequest.current === controller
      && !controller.signal.aborted;
    setState({ owner, selection, status: "loading", data: null, error: null });
    try {
      const response = await request(owner.client, selection, controller.signal);
      if (!isCurrent()) {
        return null;
      }
      if (response.state === "invalid-response") {
        setState({ owner, selection, status: "failed", data: null, error: INVALID_RESPONSE });
        return null;
      }
      setState({ owner, selection, status: "ready", data: response, error: null });
      return response;
    } catch (error) {
      if (isCurrent() && !isAbortError(error)) {
        setState({ owner, selection, status: "failed", data: null, error });
      }
      return null;
    } finally {
      if (isCurrent()) {
        pendingRequest.current = null;
        setState((previous) => previous?.owner === owner && previous.status === "loading"
          ? { ...previous, status: "idle" } : previous);
      }
    }
  }, [owner, request]);

  const refresh = useCallback(() => currentSelection.current?.owner === owner
    ? load(currentSelection.current.value) : Promise.resolve(null), [load, owner]);
  const current = state?.owner === owner ? state : null;
  return {
    selection: current?.selection ?? null,
    data: current?.data ?? null,
    error: current?.error ?? null,
    isLoading: current?.status === "loading",
    load,
    refresh,
    clear
  };
}

export function useCurrentModelEvidenceRead<Method extends CurrentEvidenceMethod, Data extends object>(
  options: ModelEvidenceReadOptions<Method>,
  capability: CurrentReadCapability,
  request: (client: ModelEvidenceClient<Method>, selection: null, signal: AbortSignal) => Promise<EvidenceResponse<Data>>
) {
  const { data, isLoading, error, load } = useModelEvidenceRead(options, capability, request);
  const refresh = useCallback(() => load(null), [load]);
  useEffect(() => { void refresh(); }, [refresh]);

  return { data, isLoading, error, refresh };
}
