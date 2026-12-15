import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import { useOptionalWorkspaceRuntime, workspaceReadSessionKey } from "./useWorkspaceRuntime.js";

type ApiClient = NonNullable<WorkspaceRuntime["apiClient"]>;
type GovernanceReadMethod = "listGovernanceAdvisories" | "getGovernanceAdvisoryAudit" | "getGovernanceAdvisoryAnalytics";
export type GovernanceReadClient<Method extends GovernanceReadMethod> = Pick<ApiClient, Method>;

export interface GovernanceReadOptions<Method extends GovernanceReadMethod> {
  enabled?: boolean;
  autoLoad?: boolean;
  apiClient?: GovernanceReadClient<Method> | null;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
}

type ReadState<Identity, Data> = { identity: Identity; data: Data } & (
  | { status: "idle" | "loading" | "ready"; error: null }
  | { status: "failed"; error: unknown }
);

interface ReadDefinition<Method extends GovernanceReadMethod, Query, Data> {
  initialQuery: Query;
  initialData: Data;
  read: (client: GovernanceReadClient<Method>, query: Query, signal: AbortSignal) => Promise<Data>;
  retainAfterFailure?: (previous: Data) => Data;
}

export function useGovernanceRead<Method extends GovernanceReadMethod, Query, Data>(
  { enabled = true, autoLoad = true, apiClient, session, authProvider }: GovernanceReadOptions<Method>,
  { initialQuery, initialData, read, retainAfterFailure }: ReadDefinition<Method, Query, Data>
) {
  const runtime = useOptionalWorkspaceRuntime();
  const client: GovernanceReadClient<Method> | null | undefined = apiClient === undefined ? runtime?.apiClient : apiClient;
  const sessionKey = workspaceReadSessionKey(
    runtime?.workspaceSessionResetKey,
    session === undefined ? runtime?.session : session,
    authProvider === undefined ? runtime?.authProvider : authProvider
  );
  const active = enabled && runtime?.canReadGovernanceAdvisories !== false && Boolean(client);
  const owner = useMemo(() => ({ active, client, sessionKey }), [active, client, sessionKey]);
  const [queryState, setQueryState] = useState<{ owner: typeof owner; query: Query } | null>(null);
  const query = queryState?.owner === owner ? queryState.query : initialQuery;
  const identity = useMemo(() => ({ owner, query }), [owner, query]);
  const [state, setState] = useState<ReadState<typeof identity, Data> | null>(null);
  const activeIdentity = useRef<typeof identity | null>(null);
  const pendingRequest = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    activeIdentity.current = identity;
    return () => {
      activeIdentity.current = null;
      pendingRequest.current?.abort();
      pendingRequest.current = null;
    };
  }, [identity]);

  const updateQuery = useCallback((update: (current: Query) => Query) => {
    if (!owner.active || activeIdentity.current?.owner !== owner) {
      return;
    }
    setQueryState((previous) => {
      const current = previous?.owner === owner ? previous.query : initialQuery;
      const next = update(current);
      return Object.is(current, next) ? previous : { owner, query: next };
    });
  }, [initialQuery, owner]);

  const updateData = useCallback((update: (previous: Data) => Data) => {
    if (!owner.active || activeIdentity.current !== identity) {
      return;
    }
    setState((previous) => {
      if (activeIdentity.current !== identity || previous?.identity !== identity) {
        return previous;
      }
      return { ...previous, data: update(previous.data) };
    });
  }, [identity, owner.active]);

  const refresh = useCallback(async ({ propagateError = false }: { propagateError?: boolean } = {}) => {
    if (!owner.active || !owner.client || activeIdentity.current !== identity) {
      return null;
    }
    pendingRequest.current?.abort();
    const controller = new AbortController();
    pendingRequest.current = controller;
    const isCurrent = () => activeIdentity.current === identity && pendingRequest.current === controller
      && !controller.signal.aborted;
    setState((previous) => ({
      identity, status: "loading", error: null, data: previous?.identity === identity ? previous.data : initialData
    }));

    try {
      const data = await read(owner.client, query, controller.signal);
      if (!isCurrent()) {
        return null;
      }
      setState({ identity, data, status: "ready", error: null });
      return data;
    } catch (error) {
      if (isCurrent() && !isAbortError(error)) {
        setState((previous) => {
          const current = previous?.identity === identity ? previous.data : initialData;
          return { identity, status: "failed", error, data: retainAfterFailure?.(current) ?? current };
        });
      }
      if (propagateError && !isAbortError(error)) {
        throw error;
      }
      return null;
    } finally {
      if (isCurrent()) {
        pendingRequest.current = null;
        setState((previous) => previous?.identity === identity && previous.status === "loading"
          ? { ...previous, status: "idle" } : previous);
      }
    }
  }, [identity, initialData, owner, query, read, retainAfterFailure]);

  useEffect(() => {
    if (autoLoad) {
      void refresh();
    }
  }, [autoLoad, refresh]);

  return {
    query,
    updateQuery,
    data: state?.identity === identity ? state.data : initialData,
    isLoading: owner.active && (state?.identity !== identity || state.status === "loading"),
    error: state?.identity === identity ? state.error : null,
    updateData,
    refresh,
    refreshForPolling: () => refresh({ propagateError: true })
  };
}
