import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { useFraudCaseReadOwner } from "./useFraudCaseReadOwner.js";
import type { FraudCaseReadOptions } from "./useFraudCaseReadOwner.js";
import { isWorkQueueSlice } from "./workQueueContracts.js";
import {
  initialFraudCaseWorkQueue,
  initialFraudCaseWorkQueueRequest,
  isInvalidWorkQueueCursorError,
  mergeWorkQueueSlice,
  resetWorkQueueRequestForFilterChange
} from "./workQueueState.js";
import type { WorkQueue, WorkQueueRequest } from "./workQueueState.js";

const noop = () => {};
const INITIAL_QUEUE = initialFraudCaseWorkQueue();
const INITIAL_REQUEST = initialFraudCaseWorkQueueRequest();
const INITIAL_FILTERS = { draft: INITIAL_REQUEST, committed: INITIAL_REQUEST, error: null };
const INITIAL_READ = { queue: INITIAL_QUEUE, status: "idle", error: null, lastRefreshedAt: null } as const;
const INITIAL_LOADING_READ = { ...INITIAL_READ, status: "loading" } as const;

type ReadOwner = ReturnType<typeof useFraudCaseReadOwner<"listFraudCaseWorkQueue">>;
type FilterState = {
  draft: WorkQueueRequest;
  committed: WorkQueueRequest;
  error: string | null;
};
type QueueRead = { queue: WorkQueue; lastRefreshedAt: string | null } & (
  | { status: "idle" | "loading" | "ready"; error: null }
  | { status: "failed"; error: unknown }
);
interface QueueOptions extends FraudCaseReadOptions<"listFraudCaseWorkQueue"> {
  onSessionError?: (error: unknown) => void;
}

export function useFraudCaseWorkQueue({ enabled = true, onSessionError = noop, ...options }: QueueOptions = {}) {
  const owner = useFraudCaseReadOwner("listFraudCaseWorkQueue", { enabled, ...options });
  const initialRead = owner.active ? INITIAL_LOADING_READ : INITIAL_READ;
  const [filterState, setFilterState] = useState<{ owner: ReadOwner; values: FilterState }>(
    () => ({ owner, values: INITIAL_FILTERS })
  );
  const [readState, setReadState] = useState<{ owner: ReadOwner; value: QueueRead }>(
    () => ({ owner, value: initialRead })
  );
  const { committed, draft, error: filterError } = filterState.owner === owner ? filterState.values : INITIAL_FILTERS;
  const read = readState.owner === owner ? readState.value : initialRead;
  const activeOwner = useRef<ReadOwner | null>(null);
  const pendingRequest = useRef<AbortController | null>(null);
  const skipFirstSlice = useRef<ReadOwner | null>(null);

  const cancelPendingRequest = useCallback(() => {
    pendingRequest.current?.abort();
    pendingRequest.current = null;
  }, []);

  useLayoutEffect(() => {
    activeOwner.current = owner;
    return () => {
      activeOwner.current = null;
      cancelPendingRequest();
      skipFirstSlice.current = null;
    };
  }, [cancelPendingRequest, owner]);

  const loadQueue = useCallback(async (request: WorkQueueRequest) => {
    if (activeOwner.current !== owner || !owner.active || !owner.client) {
      return;
    }

    cancelPendingRequest();
    const controller = new AbortController();
    pendingRequest.current = controller;
    const isCurrent = () => activeOwner.current === owner && pendingRequest.current === controller
      && !controller.signal.aborted;
    setReadState((current) => ({
      owner,
      value: { ...(current.owner === owner ? current.value : INITIAL_READ), status: "loading", error: null }
    }));

    try {
      const payload = await owner.client.listFraudCaseWorkQueue(request, { signal: controller.signal });
      if (!isCurrent()) {
        return;
      }
      if (!isWorkQueueSlice(payload)) {
        throw new Error("The fraud case work queue response is malformed.");
      }
      const refreshedAt = new Date().toISOString();
      setReadState((current) => ({
        owner,
        value: {
          queue: mergeWorkQueueSlice(current.owner === owner ? current.value.queue : INITIAL_QUEUE,
            payload, { append: Boolean(request.cursor) }),
          status: "ready",
          error: null,
          lastRefreshedAt: refreshedAt
        }
      }));
    } catch (error) {
      if (!isCurrent() || isAbortError(error)) {
        return;
      }
      setReadState((current) => {
        const previous = current.owner === owner ? current.value : INITIAL_READ;
        const { size, sort } = previous.queue;
        return { owner, value: { ...previous, queue: { ...INITIAL_QUEUE, size, sort }, status: "failed", error } };
      });
      if (isInvalidWorkQueueCursorError(error)) {
        skipFirstSlice.current = owner;
        setFilterState((current) => {
          const previous = current.owner === owner ? current.values : INITIAL_FILTERS;
          return {
            owner,
            values: { ...previous, committed: { ...previous.committed, cursor: null }, draft: { ...previous.draft, cursor: null } }
          };
        });
      }
      onSessionError(error);
    } finally {
      if (isCurrent()) {
        pendingRequest.current = null;
        setReadState((current) => current.owner === owner && current.value.status === "loading"
          ? { owner, value: { ...current.value, status: "idle" } }
          : current);
      }
    }
  }, [cancelPendingRequest, owner, onSessionError]);

  useEffect(() => {
    if (skipFirstSlice.current === owner) {
      skipFirstSlice.current = null;
      return;
    }
    void loadQueue(committed);
  }, [committed, loadQueue, owner]);

  function updateFilters(update: (current: FilterState) => FilterState) {
    setFilterState((current) => ({
      owner, values: update(current.owner === owner ? current.values : INITIAL_FILTERS)
    }));
  }

  function clearRows() {
    setReadState((current) => ({
      owner, value: { ...(current.owner === owner ? current.value : INITIAL_READ), queue: INITIAL_QUEUE }
    }));
  }

  function updateDraftFilter<K extends Exclude<keyof WorkQueueRequest, "cursor">>(name: K, value: WorkQueueRequest[K]) {
    if (activeOwner.current !== owner || !owner.active) {
      return;
    }
    updateFilters((current) => ({
      ...current, draft: resetWorkQueueRequestForFilterChange(current.draft, { [name]: value }), error: null
    }));
  }

  function applyFilters() {
    if (activeOwner.current !== owner || !owner.active) {
      return;
    }
    const error = validateWorkQueueFilters(draft);
    if (error) {
      updateFilters((current) => ({ ...current, error }));
      return;
    }
    cancelPendingRequest();
    clearRows();
    updateFilters((current) => ({ ...current, committed: resetWorkQueueRequestForFilterChange(draft, {}) }));
  }

  function resetFilters() {
    if (activeOwner.current !== owner || !owner.active) {
      return;
    }
    cancelPendingRequest();
    clearRows();
    const request = initialFraudCaseWorkQueueRequest();
    updateFilters(() => ({ draft: request, committed: request, error: null }));
  }

  function loadMore() {
    const cursor = read.queue.nextCursor;
    if (activeOwner.current !== owner || !owner.active || !cursor) {
      return;
    }
    cancelPendingRequest();
    updateFilters((current) => ({ ...current, committed: { ...current.committed, cursor } }));
  }

  function refreshFirstSlice() {
    if (activeOwner.current !== owner || !owner.active) {
      return;
    }
    cancelPendingRequest();
    clearRows();
    updateFilters((current) => ({
      ...current, committed: { ...current.committed, cursor: null }, draft: { ...current.draft, cursor: null }
    }));
  }

  return {
    queue: read.queue,
    draftFilters: draft,
    committedFilters: committed,
    isLoading: read.status === "loading",
    error: read.error,
    warning: read.queue.duplicateCaseIds.length > 0 ? { type: "DUPLICATE_SLICE" } : null,
    filterError,
    lastRefreshedAt: read.lastRefreshedAt,
    updateDraftFilter,
    applyFilters,
    resetFilters,
    loadMore,
    refreshFirstSlice
  };
}

function validateWorkQueueFilters(filters: WorkQueueRequest): string | null {
  const dateFields = [
    ["Created from", filters.createdFrom],
    ["Created to", filters.createdTo],
    ["Updated from", filters.updatedFrom],
    ["Updated to", filters.updatedTo]
  ] as const;
  const invalidDate = dateFields.find(([, value]) => value && Number.isNaN(new Date(value).getTime()));
  return invalidDate ? invalidDate[0] + " is not a valid local date and time." : null;
}
