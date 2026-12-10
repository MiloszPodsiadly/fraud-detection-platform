import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { isAbortError } from "../api/apiErrors.js";
import { parseWorkQueueSummary } from "../fraudCases/workQueueContracts.js";
import { useOptionalWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";

type CounterName = "alerts" | "fraudCases" | "suspiciousTransactions" | "transactions";
type Counters = Record<CounterName, number | null>;
type CounterErrors = Partial<Record<CounterName, string>>;
type CounterClient = NonNullable<WorkspaceRuntime["apiClient"]>;
type CounterApi = Pick<CounterClient, "listAlerts" | "listScoredTransactions">
  & Partial<Pick<CounterClient, "getFraudCaseWorkQueueSummary" | "getSuspiciousTransactionSummary">>;

interface CounterCapabilities {
  canReadAlerts?: boolean;
  canReadFraudCases?: boolean;
  canReadSuspiciousTransactions?: boolean;
  canReadTransactions?: boolean;
}

interface CounterSelection {
  includeAlerts: boolean;
  includeFraudCases: boolean;
  includeSuspiciousTransactions: boolean;
  includeTransactions: boolean;
}

interface CounterOptions extends CounterCapabilities, Partial<CounterSelection> {
  enabled?: boolean;
  autoLoad?: boolean;
  apiClient?: CounterApi | null;
  workspaceSessionResetKey?: string;
}

interface CounterState {
  counters: Counters;
  errorByCounter: CounterErrors;
  isLoading: boolean;
  degraded: boolean;
  stale: boolean;
  lastRefreshedAt: string | null;
}

interface CounterRequest {
  name: CounterName;
  promise: Promise<unknown>;
  readValue: (payload: unknown) => unknown;
}

const INITIAL_COUNTERS: Counters = {
  alerts: null,
  fraudCases: null,
  suspiciousTransactions: null,
  transactions: null
};

const INITIAL_STATE: CounterState = {
  counters: INITIAL_COUNTERS,
  isLoading: false,
  errorByCounter: {},
  degraded: false,
  stale: false,
  lastRefreshedAt: null
};

export function useWorkspaceCounters({
  enabled = true,
  autoLoad = true,
  includeAlerts = true,
  includeFraudCases = true,
  includeSuspiciousTransactions = true,
  includeTransactions = true,
  apiClient,
  workspaceSessionResetKey,
  canReadAlerts,
  canReadFraudCases,
  canReadSuspiciousTransactions,
  canReadTransactions
}: CounterOptions = {}) {
  const runtime = useOptionalWorkspaceRuntime();
  const effectiveApiClient = apiClient !== undefined ? apiClient : runtime?.apiClient;
  const effectiveResetKey = workspaceSessionResetKey !== undefined
    ? workspaceSessionResetKey
    : runtime?.workspaceSessionResetKey;
  const effectiveCanReadAlerts = canReadAlerts !== undefined ? canReadAlerts : runtime?.canReadAlerts;
  const effectiveCanReadFraudCases = canReadFraudCases !== undefined
    ? canReadFraudCases
    : runtime?.canReadFraudCases;
  const effectiveCanReadSuspiciousTransactions = canReadSuspiciousTransactions !== undefined
    ? canReadSuspiciousTransactions
    : runtime?.canReadSuspiciousTransactions;
  const effectiveCanReadTransactions = canReadTransactions !== undefined
    ? canReadTransactions
    : runtime?.canReadTransactions;
  const owner = useMemo(() => ({
    apiClient: effectiveApiClient,
    resetKey: effectiveResetKey,
    enabled: Boolean(enabled && effectiveApiClient)
  }), [effectiveApiClient, effectiveResetKey, enabled]);
  const capabilities = useMemo(() => ({
    canReadAlerts: effectiveCanReadAlerts,
    canReadFraudCases: effectiveCanReadFraudCases,
    canReadSuspiciousTransactions: effectiveCanReadSuspiciousTransactions,
    canReadTransactions: effectiveCanReadTransactions
  }), [
    effectiveCanReadAlerts,
    effectiveCanReadFraudCases,
    effectiveCanReadSuspiciousTransactions,
    effectiveCanReadTransactions
  ]);
  const [ownedState, setOwnedState] = useState(() => ({ owner, value: INITIAL_STATE }));
  const currentOwnerRef = useRef<typeof owner | null>(null);
  const currentCapabilitiesRef = useRef(capabilities);
  const requestSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const state = useMemo(() => ownedState.owner === owner
    ? redactUnavailableCounterState(ownedState.value, capabilities)
    : INITIAL_STATE, [capabilities, owner, ownedState]);

  const writeState = useCallback((update: (current: CounterState) => CounterState) => {
    setOwnedState((current) => {
      if (currentOwnerRef.current !== owner) {
        return current;
      }
      const currentValue = current.owner === owner ? current.value : INITIAL_STATE;
      return {
        owner,
        value: update(currentValue)
      };
    });
  }, [owner]);

  useLayoutEffect(() => {
    currentOwnerRef.current = owner;
    return () => {
      if (currentOwnerRef.current === owner) {
        currentOwnerRef.current = null;
      }
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [owner]);

  useLayoutEffect(() => {
    currentCapabilitiesRef.current = capabilities;
    return () => {
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [capabilities]);

  const refresh = useCallback(async ({ propagateError = false }: { propagateError?: boolean } = {}) => {
    if (currentOwnerRef.current !== owner
        || currentCapabilitiesRef.current !== capabilities
        || !owner.enabled || !owner.apiClient) {
      return;
    }

    abortControllerRef.current?.abort();
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    const requestSeq = requestSeqRef.current + 1;
    requestSeqRef.current = requestSeq;
    const isCurrentRequest = () => currentOwnerRef.current === owner
      && currentCapabilitiesRef.current === capabilities
      && requestSeqRef.current === requestSeq
      && !abortController.signal.aborted;
    writeState((current) => ({ ...current, isLoading: true }));

    const requests = buildCounterRequests({
      apiClient: owner.apiClient,
      signal: abortController.signal,
      includeAlerts,
      includeFraudCases,
      includeSuspiciousTransactions,
      includeTransactions,
      canReadAlerts: capabilities.canReadAlerts,
      canReadFraudCases: capabilities.canReadFraudCases,
      canReadSuspiciousTransactions: capabilities.canReadSuspiciousTransactions,
      canReadTransactions: capabilities.canReadTransactions
    });

    if (requests.length === 0) {
      if (isCurrentRequest()) {
        writeState((current) => ({
          ...current,
          counters: clearUnavailableCounters(current.counters, {
            includeAlerts,
            includeFraudCases,
            includeSuspiciousTransactions,
            includeTransactions,
            canReadAlerts: capabilities.canReadAlerts,
            canReadFraudCases: capabilities.canReadFraudCases,
            canReadSuspiciousTransactions: capabilities.canReadSuspiciousTransactions,
            canReadTransactions: capabilities.canReadTransactions
          }),
          isLoading: false,
          errorByCounter: {},
          degraded: false,
          stale: false
        }));
      }
      if (abortControllerRef.current === abortController) {
        abortControllerRef.current = null;
      }
      return;
    }

    const results = await Promise.allSettled(requests.map((request) => request.promise));
    if (!isCurrentRequest()) {
      return;
    }

    writeState((current) => reduceCounterResults(current, requests, results, {
      includeAlerts,
      includeFraudCases,
      includeSuspiciousTransactions,
      includeTransactions,
      canReadAlerts: capabilities.canReadAlerts,
      canReadFraudCases: capabilities.canReadFraudCases,
      canReadSuspiciousTransactions: capabilities.canReadSuspiciousTransactions,
      canReadTransactions: capabilities.canReadTransactions
    }));
    if (abortControllerRef.current === abortController) {
      abortControllerRef.current = null;
    }
    if (propagateError) {
      const failedRequest = results.find((result): result is PromiseRejectedResult => result.status === "rejected");
      if (failedRequest) {
        throw failedRequest.reason;
      }
    }
  }, [
    owner,
    capabilities,
    includeAlerts,
    includeFraudCases,
    includeSuspiciousTransactions,
    includeTransactions,
    writeState
  ]);

  useEffect(() => {
    if (owner.enabled && autoLoad) {
      void refresh();
    }
    return () => {
      requestSeqRef.current += 1;
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
    };
  }, [autoLoad, owner.enabled, refresh]);

  const setCounterValue = useCallback((counterName: CounterName, value: number) => {
    if (!Object.hasOwn(INITIAL_COUNTERS, counterName)
        || currentOwnerRef.current !== owner
        || currentCapabilitiesRef.current !== capabilities
        || !owner.enabled
        || !ownerCanReadCounter(capabilities, counterName)) {
      return;
    }
    if (!isValidWorkspaceCounterValue(value)) {
      return;
    }
    writeState((current) => ({
      ...current,
      counters: {
        ...current.counters,
        [counterName]: value
      },
      ...counterRecovered(current, counterName)
    }));
  }, [capabilities, owner, writeState]);

  return useMemo(() => ({
    ...state,
    refresh,
    refreshForPolling: () => refresh({ propagateError: true }),
    setCounterValue
  }), [refresh, setCounterValue, state]);
}

export function isValidWorkspaceCounterValue(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function ownerCanReadCounter(capabilities: CounterCapabilities, counterName: string) {
  switch (counterName) {
    case "alerts":
      return capabilities.canReadAlerts === true;
    case "fraudCases":
      return capabilities.canReadFraudCases === true;
    case "suspiciousTransactions":
      return capabilities.canReadSuspiciousTransactions === true;
    case "transactions":
      return capabilities.canReadTransactions === true;
    default:
      return false;
  }
}

function redactUnavailableCounterState(state: CounterState, capabilities: CounterCapabilities): CounterState {
  const counters = clearUnavailableCounters(state.counters, {
    includeAlerts: true,
    includeFraudCases: true,
    includeSuspiciousTransactions: true,
    includeTransactions: true,
    ...capabilities
  });
  const errorByCounter = Object.fromEntries(Object.entries(state.errorByCounter)
    .filter(([counterName]) => ownerCanReadCounter(capabilities, counterName)));
  const degraded = Object.keys(errorByCounter).length > 0;
  return {
    ...state,
    counters,
    errorByCounter,
    degraded,
    stale: degraded && state.stale
  };
}

function buildCounterRequests({
  apiClient,
  signal,
  includeAlerts,
  includeFraudCases,
  includeSuspiciousTransactions,
  includeTransactions,
  canReadAlerts,
  canReadFraudCases,
  canReadSuspiciousTransactions,
  canReadTransactions
}: CounterSelection & CounterCapabilities & { apiClient: CounterApi; signal: AbortSignal }): CounterRequest[] {
  const requests: CounterRequest[] = [];
  if (includeAlerts && canReadAlerts === true) {
    requests.push({
      name: "alerts",
      promise: apiClient.listAlerts({ page: 0, size: 1 }, { signal }),
      readValue: readPageTotal
    });
  }
  if (includeFraudCases && canReadFraudCases === true && typeof apiClient.getFraudCaseWorkQueueSummary === "function") {
    requests.push({
      name: "fraudCases",
      promise: apiClient.getFraudCaseWorkQueueSummary({ signal }),
      readValue: (summary) => parseWorkQueueSummary(summary)?.totalFraudCases
    });
  }
  if (
    includeSuspiciousTransactions
    && canReadSuspiciousTransactions === true
    && typeof apiClient.getSuspiciousTransactionSummary === "function"
  ) {
    requests.push({
      name: "suspiciousTransactions",
      promise: apiClient.getSuspiciousTransactionSummary({ signal }),
      readValue: readSuspiciousTransactionSummaryTotal
    });
  }
  if (includeTransactions && canReadTransactions === true) {
    requests.push({
      name: "transactions",
      promise: apiClient.listScoredTransactions({
        page: 0,
        size: 1,
        query: "",
        riskLevel: "ALL",
        status: "ALL"
      }, { signal }),
      readValue: readPageTotal
    });
  }
  return requests;
}

function reduceCounterResults(
  current: CounterState,
  requests: CounterRequest[],
  results: PromiseSettledResult<unknown>[],
  authorityState: CounterSelection & CounterCapabilities
): CounterState {
  const counters = clearUnavailableCounters(current.counters, authorityState);
  const errorByCounter: CounterErrors = {};
  let hasSuccessfulRefresh = false;
  let retainedStaleValue = false;
  let hasNonAbortFailure = false;

  requests.forEach((request, index) => {
    const result = results[index];
    if (!result) {
      throw new Error("Missing settled result for workspace counter " + request.name);
    }
    if (result.status === "fulfilled") {
      try {
        const value = request.readValue(result.value);
        if (!isValidWorkspaceCounterValue(value)) {
          throw new Error("Counter response is invalid");
        }
        counters[request.name] = value;
        hasSuccessfulRefresh = true;
      } catch (error) {
        hasNonAbortFailure = true;
        if (recordCounterFailure(errorByCounter, request.name, error, current, counters)) {
          retainedStaleValue = true;
        }
      }
      return;
    }
    if (isAbortError(result.reason)) {
      return;
    }
    hasNonAbortFailure = true;
    if (recordCounterFailure(errorByCounter, request.name, result.reason, current, counters)) {
      retainedStaleValue = true;
    }
  });

  if (!hasSuccessfulRefresh && !hasNonAbortFailure) {
    return {
      ...current,
      counters,
      isLoading: false
    };
  }

  const degraded = Object.keys(errorByCounter).length > 0;
  return {
    counters,
    isLoading: false,
    errorByCounter,
    degraded,
    stale: degraded && retainedStaleValue,
    lastRefreshedAt: hasSuccessfulRefresh ? new Date().toISOString() : current.lastRefreshedAt
  };
}

function clearUnavailableCounters(counters: Counters, {
  includeAlerts,
  includeFraudCases,
  includeSuspiciousTransactions,
  includeTransactions,
  canReadAlerts,
  canReadFraudCases,
  canReadSuspiciousTransactions,
  canReadTransactions
}: CounterSelection & CounterCapabilities): Counters {
  return {
    alerts: includeAlerts && canReadAlerts !== true ? null : counters.alerts,
    fraudCases: includeFraudCases && canReadFraudCases !== true ? null : counters.fraudCases,
    suspiciousTransactions: includeSuspiciousTransactions && canReadSuspiciousTransactions !== true
      ? null
      : counters.suspiciousTransactions,
    transactions: includeTransactions && canReadTransactions !== true ? null : counters.transactions
  };
}

function readPageTotal(page: unknown): unknown {
  return page !== null && typeof page === "object" && "totalElements" in page ? page.totalElements : undefined;
}

function readSuspiciousTransactionSummaryTotal(summary: unknown): unknown {
  if (summary === null || typeof summary !== "object") {
    return undefined;
  }
  if ("freshness" in summary && summary.freshness === "UNAVAILABLE") {
    throw new Error("Summary temporarily unavailable");
  }
  return "totalSuspiciousTransactions" in summary ? summary.totalSuspiciousTransactions : undefined;
}

function recordCounterFailure(
  errorByCounter: CounterErrors,
  counterName: CounterName,
  reason: unknown,
  current: CounterState,
  counters: Counters
) {
  errorByCounter[counterName] = counterFailureMessage(counterName, reason);
  if (isValidWorkspaceCounterValue(current.counters[counterName])) {
    counters[counterName] = current.counters[counterName];
    return true;
  }
  counters[counterName] = null;
  return false;
}

function counterFailureMessage(counterName: CounterName, reason: unknown): string {
  if (counterName === "suspiciousTransactions") {
    return "Summary temporarily unavailable";
  }
  if (reason !== null && typeof reason === "object" && "message" in reason
      && typeof reason.message === "string" && reason.message) {
    return reason.message;
  }
  return "Counter unavailable";
}

function counterRecovered(current: CounterState, counterName: CounterName): Partial<CounterState> {
  if (!Object.hasOwn(current.errorByCounter, counterName)) {
    return {};
  }
  const errorByCounter = { ...current.errorByCounter };
  delete errorByCounter[counterName];
  const degraded = Object.keys(errorByCounter).length > 0;
  return {
    errorByCounter,
    degraded,
    stale: degraded && current.stale
  };
}
