import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { isSuspiciousTransaction, parseSuspiciousTransactionSlice } from "./suspiciousTransactionContracts.js";
import type { SuspiciousTransaction, SuspiciousTransactionSlice } from "./suspiciousTransactionContracts.js";
import { useOptionalWorkspaceRuntime, workspaceReadSessionKey } from "./useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

type SuspiciousTransactionApi = Pick<NonNullable<WorkspaceRuntime["apiClient"]>,
  "listSuspiciousTransactions" | "getSuspiciousTransaction">;
export interface SuspiciousTransactionReadFilters {
  status: string | null;
  riskLevel: string | null;
  customerId: string;
  linkedAlertId: string;
}

interface ReadViewOptions {
  enabled?: boolean;
  session?: WorkspaceRuntime["session"];
  authProvider?: WorkspaceRuntime["authProvider"];
  apiClient?: SuspiciousTransactionApi | null;
  selectedSuspiciousTransactionId?: string | null;
}

type ReadOwner = {
  active: boolean;
  client: SuspiciousTransactionApi | null | undefined;
  sessionKey: string;
};
type ListOwner = { owner: ReadOwner; filters: SuspiciousTransactionReadFilters };
type DetailOwner = { owner: ReadOwner; selectedId: string | null };
type ReadState<Owner, Data> = { owner: Owner; data: Data } & (
  | { status: "idle" | "loading" | "ready"; error: null }
  | { status: "failed"; error: unknown }
);
type ListData = { slice: SuspiciousTransactionSlice; items: SuspiciousTransaction[] };
type ListState = ReadState<ListOwner, ListData>;
type DetailState = ReadState<DetailOwner, SuspiciousTransaction | null>;

const PAGE_SIZE = 20;
const EMPTY_FILTERS: SuspiciousTransactionReadFilters = {
  status: null, riskLevel: null, customerId: "", linkedAlertId: ""
};
const SUSPICIOUS_STATUSES = new Set(["NEW", "ALERT_CREATED"]);
const RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const EMPTY_LIST: ListData = {
  slice: { content: [], size: PAGE_SIZE, hasNext: false, nextCursor: null },
  items: []
};

export function useSuspiciousTransactionReadView({
  enabled = true,
  session,
  authProvider,
  apiClient,
  selectedSuspiciousTransactionId = null
}: ReadViewOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const client = apiClient === undefined ? runtime?.apiClient : apiClient;
  const activeSession = session === undefined ? runtime?.session : session;
  const activeProvider = authProvider === undefined ? runtime?.authProvider : authProvider;
  const sessionKey = workspaceReadSessionKey(runtime?.workspaceSessionResetKey, activeSession, activeProvider);
  const active = enabled && runtime?.canReadSuspiciousTransactions !== false && Boolean(client);
  const owner = useMemo<ReadOwner>(() => ({ active, client, sessionKey }), [active, client, sessionKey]);
  const [filterState, setFilterState] = useState<{ owner: ReadOwner; filters: SuspiciousTransactionReadFilters }>(
    () => ({ owner, filters: EMPTY_FILTERS })
  );
  const filters = filterState.owner === owner ? filterState.filters : EMPTY_FILTERS;
  const listOwner = useMemo<ListOwner>(() => ({ owner, filters }), [filters, owner]);
  const selectedId = selectedSuspiciousTransactionId?.trim() || null;
  const detailOwner = useMemo<DetailOwner>(() => ({ owner, selectedId }), [owner, selectedId]);

  const [listState, setListState] = useState<ListState | null>(null);
  const [detailState, setDetailState] = useState<DetailState | null>(null);
  const activeListOwner = useRef<ListOwner | null>(null);
  const activeDetailOwner = useRef<DetailOwner | null>(null);
  const listRequest = useRef<AbortController | null>(null);
  const detailRequest = useRef<AbortController | null>(null);

  useLayoutEffect(() => {
    activeListOwner.current = listOwner;
    return () => {
      activeListOwner.current = null;
      listRequest.current?.abort();
      listRequest.current = null;
    };
  }, [listOwner]);

  useLayoutEffect(() => {
    activeDetailOwner.current = detailOwner;
    return () => {
      activeDetailOwner.current = null;
      detailRequest.current?.abort();
      detailRequest.current = null;
    };
  }, [detailOwner]);

  const loadList = useCallback(async (cursor: string | null) => {
    if (activeListOwner.current !== listOwner || !listOwner.owner.active || !listOwner.owner.client) {
      return null;
    }

    listRequest.current?.abort();
    const controller = new AbortController();
    listRequest.current = controller;
    const isCurrent = () => activeListOwner.current === listOwner && listRequest.current === controller
      && !controller.signal.aborted;
    setListState((previous) => ({
      owner: listOwner, data: previous?.owner === listOwner ? previous.data : EMPTY_LIST, status: "loading", error: null
    }));

    try {
      const payload = await listOwner.owner.client.listSuspiciousTransactions({
        size: PAGE_SIZE,
        cursor,
        ...(listOwner.filters.status ? { status: listOwner.filters.status } : {}),
        ...(listOwner.filters.riskLevel ? { riskLevel: listOwner.filters.riskLevel } : {}),
        ...(listOwner.filters.customerId ? { customerId: listOwner.filters.customerId } : {}),
        ...(listOwner.filters.linkedAlertId ? { linkedAlertId: listOwner.filters.linkedAlertId } : {})
      }, { signal: controller.signal });
      if (!isCurrent()) {
        return null;
      }
      const slice = parseSuspiciousTransactionSlice(payload);
      if (!slice) {
        throw new Error("The suspicious transaction list response is malformed.");
      }
      setListState((previous) => ({
        owner: listOwner,
        data: { slice, items: cursor && previous?.owner === listOwner ? [...previous.data.items, ...slice.content] : slice.content },
        status: "ready",
        error: null
      }));
      return slice;
    } catch (error) {
      if (isCurrent() && !isAbortError(error)) {
        setListState((previous) => ({
          owner: listOwner, data: previous?.owner === listOwner ? previous.data : EMPTY_LIST, status: "failed", error
        }));
      }
      return null;
    } finally {
      if (isCurrent()) {
        listRequest.current = null;
        setListState((previous) => previous?.owner === listOwner && previous.status === "loading"
          ? { ...previous, status: "idle" } : previous);
      }
    }
  }, [listOwner]);

  const updateFilters = useCallback((update: Partial<SuspiciousTransactionReadFilters>
    | ((current: SuspiciousTransactionReadFilters) => Partial<SuspiciousTransactionReadFilters>)) => {
    if (!owner.active || !owner.client) {
      return;
    }
    setFilterState((current) => {
      const previous = current.owner === owner ? current.filters : EMPTY_FILTERS;
      const changes = typeof update === "function" ? update(previous) : update;
      const next = normalizeFilters({ ...previous, ...changes });
      return sameFilters(previous, next) ? current : { owner, filters: next };
    });
  }, [owner]);

  const loadDetail = useCallback(async () => {
    const { selectedId, owner } = detailOwner;
    if (activeDetailOwner.current !== detailOwner || !owner.active || !owner.client || !selectedId) {
      return null;
    }

    detailRequest.current?.abort();
    const controller = new AbortController();
    detailRequest.current = controller;
    const isCurrent = () => activeDetailOwner.current === detailOwner && detailRequest.current === controller
      && !controller.signal.aborted;
    setDetailState((previous) => ({
      owner: detailOwner, data: previous?.owner === detailOwner ? previous.data : null, status: "loading", error: null
    }));

    try {
      const payload = await owner.client.getSuspiciousTransaction(selectedId, { signal: controller.signal });
      if (!isCurrent()) {
        return null;
      }
      if (!isSuspiciousTransaction(payload)) {
        throw new Error("The suspicious transaction detail response is malformed.");
      }
      if (payload.suspiciousTransactionId !== selectedId) {
        throw new Error("The suspicious transaction detail response does not match the selected signal.");
      }
      setDetailState({ owner: detailOwner, data: payload, status: "ready", error: null });
      return payload;
    } catch (error) {
      if (isCurrent() && !isAbortError(error)) {
        setDetailState({ owner: detailOwner, data: null, status: "failed", error });
      }
      return null;
    } finally {
      if (isCurrent()) {
        detailRequest.current = null;
        setDetailState((previous) => previous?.owner === detailOwner && previous.status === "loading"
          ? { ...previous, status: "idle" } : previous);
      }
    }
  }, [detailOwner]);

  useEffect(() => {
    void loadList(null);
  }, [loadList]);

  useEffect(() => {
    void loadDetail();
  }, [loadDetail]);

  const list = listState?.owner === listOwner ? listState : null;
  const detail = detailState?.owner === detailOwner ? detailState : null;
  const { slice, items } = list?.data ?? EMPTY_LIST;
  return {
    slice,
    items,
    filters,
    filterIdentity: listOwner,
    setFilters: updateFilters,
    isLoadingList: listOwner.owner.active && (list === null || list.status === "loading"),
    listError: list?.error ?? null,
    detail: detail?.data ?? null,
    isLoadingDetail: owner.active && selectedId !== null && (detail === null || detail.status === "loading"),
    detailError: detail?.error ?? null,
    refreshList: () => loadList(null),
    loadNext: () => slice.hasNext ? loadList(slice.nextCursor) : Promise.resolve(null),
    refreshDetail: loadDetail
  };
}

function normalizeFilters(value: Partial<SuspiciousTransactionReadFilters>): SuspiciousTransactionReadFilters {
  const status = typeof value.status === "string" && SUSPICIOUS_STATUSES.has(value.status) ? value.status : null;
  const riskLevel = typeof value.riskLevel === "string" && RISK_LEVELS.has(value.riskLevel) ? value.riskLevel : null;
  const customerId = typeof value.customerId === "string" ? value.customerId.trim().slice(0, 128) : "";
  const linkedAlertId = typeof value.linkedAlertId === "string" ? value.linkedAlertId.trim().slice(0, 128) : "";
  return { status, riskLevel, customerId, linkedAlertId };
}

function sameFilters(left: SuspiciousTransactionReadFilters, right: SuspiciousTransactionReadFilters): boolean {
  return left.status === right.status && left.riskLevel === right.riskLevel
    && left.customerId === right.customerId && left.linkedAlertId === right.linkedAlertId;
}
