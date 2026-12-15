import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { WorkspaceRuntime } from "../workspace/WorkspaceRuntimeProvider.js";
import { createOperationsAnalyticsQuery } from "./operationsAnalyticsContracts.js";
import type {
  OperationsAlertAnalytics,
  OperationsAnalyticsQuery,
  OperationsFraudCaseLifecycleAnalytics,
  OperationsSuspiciousSignalAnalytics,
  OperationsTransactionAnalytics
} from "./operationsAnalyticsContracts.js";

export const OPERATIONS_OVERVIEW_RANGES = Object.freeze({
  "1h": Object.freeze({ label: "Last hour", bucketSeconds: 300 as const, buckets: 12 }),
  "24h": Object.freeze({ label: "Last 24 hours", bucketSeconds: 3_600 as const, buckets: 24 }),
  "7d": Object.freeze({ label: "Last 7 days", bucketSeconds: 21_600 as const, buckets: 28 })
});

export type OperationsOverviewRange = keyof typeof OPERATIONS_OVERVIEW_RANGES;
export type OperationsAnalyticsPanelStatus = "restricted" | "unavailable" | "loading" | "ready" | "error";

export interface OperationsAnalyticsPanel<T> {
  status: OperationsAnalyticsPanelStatus;
  data: T | null;
}

export interface OperationsAnalyticsSnapshot {
  scopeKey: string;
  transactions: OperationsAnalyticsPanel<OperationsTransactionAnalytics>;
  alerts: OperationsAnalyticsPanel<OperationsAlertAnalytics>;
  suspiciousSignals: OperationsAnalyticsPanel<OperationsSuspiciousSignalAnalytics>;
  fraudCases: OperationsAnalyticsPanel<OperationsFraudCaseLifecycleAnalytics>;
}

type AnalyticsApiClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>,
  | "getOperationsTransactionAnalytics"
  | "getOperationsAlertAnalytics"
  | "getOperationsSuspiciousSignalAnalytics"
  | "getOperationsFraudCaseLifecycleAnalytics">;

type ReadOutcome<T> =
  | { kind: "restricted" }
  | { kind: "success"; data: T }
  | { kind: "failure"; error: unknown };

interface UseOperationsAnalyticsOptions {
  enabled: boolean;
  apiClient: AnalyticsApiClient | null;
  sessionKey: string;
  canReadTransactions: boolean;
  canReadAlerts: boolean;
  canReadSuspiciousTransactions: boolean;
  canReadFraudCases: boolean;
}

const INITIAL_RANGE: OperationsOverviewRange = "24h";

export function useOperationsAnalytics({
  enabled,
  apiClient,
  sessionKey,
  canReadTransactions,
  canReadAlerts,
  canReadSuspiciousTransactions,
  canReadFraudCases
}: UseOperationsAnalyticsOptions) {
  const [range, setRange] = useState<OperationsOverviewRange>(INITIAL_RANGE);
  const rangeSpec = OPERATIONS_OVERVIEW_RANGES[range];
  const [clock, setClock] = useState(() => ({ range: INITIAL_RANGE, now: Date.now() }));
  const effectiveNow = clock.range === range ? clock.now : Date.now();
  const query = useMemo(() => createOperationsAnalyticsQuery(
    new Date(effectiveNow), rangeSpec.bucketSeconds, rangeSpec.buckets
  ), [effectiveNow, rangeSpec.bucketSeconds, rangeSpec.buckets]);
  const windowKey = JSON.stringify([range, query.from, query.to, query.bucketSeconds]);
  const scopeKey = JSON.stringify([
    sessionKey, enabled, range, query.from, query.to,
    canReadTransactions, canReadAlerts, canReadSuspiciousTransactions
  ]);
  const refreshScopeKey = JSON.stringify([
    sessionKey, enabled, canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases
  ]);
  const fraudCaseScopeKey = JSON.stringify([sessionKey, enabled, canReadFraudCases]);
  const initialSnapshot = useMemo(() => createInitialSnapshot({
    scopeKey, enabled, canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases
  }), [scopeKey, enabled, canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases]);
  const [storedSnapshot, setStoredSnapshot] = useState<OperationsAnalyticsSnapshot>(initialSnapshot);
  const snapshotRef = useRef(storedSnapshot);
  snapshotRef.current = storedSnapshot;
  const activeRequestRef = useRef<{ scopeKey: string; controller: AbortController; sequence: number } | null>(null);
  const requestSequenceRef = useRef(0);
  const initialFraudCases = useMemo(() => ({
    scopeKey: fraudCaseScopeKey,
    panel: initialPanel<OperationsFraudCaseLifecycleAnalytics>(enabled, canReadFraudCases)
  }), [fraudCaseScopeKey, enabled, canReadFraudCases]);
  const [storedFraudCases, setStoredFraudCases] = useState(initialFraudCases);
  const fraudCasesRef = useRef(storedFraudCases);
  fraudCasesRef.current = storedFraudCases;
  const activeFraudCaseRequestRef = useRef<{ scopeKey: string; controller: AbortController; sequence: number } | null>(null);
  const fraudCaseSequenceRef = useRef(0);

  const visibleRangeSnapshot = storedSnapshot.scopeKey === scopeKey ? storedSnapshot : initialSnapshot;
  const visibleFraudCases = storedFraudCases.scopeKey === fraudCaseScopeKey
    ? storedFraudCases.panel : initialFraudCases.panel;
  const visibleSnapshot = { ...visibleRangeSnapshot, fraudCases: visibleFraudCases };

  useEffect(() => {
    let timer: number | null = null;
    const synchronizeWindow = () => {
      if (timer !== null) {
        window.clearTimeout(timer);
        timer = null;
      }
      if (document.visibilityState === "hidden" || navigator.onLine === false) {
        return;
      }

      const now = Date.now();
      const bucketMillis = rangeSpec.bucketSeconds * 1_000;
      const currentBucket = Math.floor(now / bucketMillis);
      setClock((current) => current.range === range && Math.floor(current.now / bucketMillis) === currentBucket
        ? current
        : { range, now });
      const nextBoundary = (currentBucket + 1) * bucketMillis;
      timer = window.setTimeout(synchronizeWindow, Math.max(1, nextBoundary - now + 25));
    };

    document.addEventListener("visibilitychange", synchronizeWindow);
    window.addEventListener("online", synchronizeWindow);
    window.addEventListener("offline", synchronizeWindow);
    synchronizeWindow();
    return () => {
      if (timer !== null) window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", synchronizeWindow);
      window.removeEventListener("online", synchronizeWindow);
      window.removeEventListener("offline", synchronizeWindow);
    };
  }, [range, rangeSpec.bucketSeconds]);

  useEffect(() => {
    return () => {
      requestSequenceRef.current += 1;
      activeRequestRef.current?.controller.abort();
      activeRequestRef.current = null;
    };
  }, [scopeKey]);

  useEffect(() => {
    return () => {
      fraudCaseSequenceRef.current += 1;
      activeFraudCaseRequestRef.current?.controller.abort();
      activeFraudCaseRequestRef.current = null;
    };
  }, [fraudCaseScopeKey]);

  const refresh = useCallback(async () => {
    if (!enabled || !apiClient) {
      return;
    }
    const now = Date.now();
    const currentQuery = createOperationsAnalyticsQuery(new Date(now), rangeSpec.bucketSeconds, rangeSpec.buckets);
    if (currentQuery.from !== query.from || currentQuery.to !== query.to) {
      setClock({ range, now });
      return;
    }
    activeRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++requestSequenceRef.current;
    activeRequestRef.current = { scopeKey, controller, sequence };
    const isCurrent = () => activeRequestRef.current?.scopeKey === scopeKey
      && activeRequestRef.current.sequence === sequence && !controller.signal.aborted;
    const previous = snapshotRef.current.scopeKey === scopeKey ? snapshotRef.current : initialSnapshot;
    const loadingSnapshot: OperationsAnalyticsSnapshot = {
      scopeKey,
      transactions: loadingPanel(canReadTransactions, previous.transactions),
      alerts: loadingPanel(canReadAlerts, previous.alerts),
      suspiciousSignals: loadingPanel(canReadSuspiciousTransactions, previous.suspiciousSignals),
      fraudCases: loadingPanel(canReadFraudCases, previous.fraudCases)
    };
    snapshotRef.current = loadingSnapshot;
    setStoredSnapshot(loadingSnapshot);

    const [transactions, alerts, suspiciousSignals] = await Promise.all([
      settleRead(canReadTransactions ? apiClient.getOperationsTransactionAnalytics(query, { signal: controller.signal }) : null),
      settleRead(canReadAlerts ? apiClient.getOperationsAlertAnalytics(query, { signal: controller.signal }) : null),
      settleRead(canReadSuspiciousTransactions
        ? apiClient.getOperationsSuspiciousSignalAnalytics(query, { signal: controller.signal }) : null)
    ]);

    if (!isCurrent()) {
      return;
    }
    const nextSnapshot: OperationsAnalyticsSnapshot = {
      scopeKey,
      transactions: resolvedPanel(canReadTransactions, transactions, previous.transactions),
      alerts: resolvedPanel(canReadAlerts, alerts, previous.alerts),
      suspiciousSignals: resolvedPanel(canReadSuspiciousTransactions, suspiciousSignals, previous.suspiciousSignals),
      fraudCases: previous.fraudCases
    };
    snapshotRef.current = nextSnapshot;
    setStoredSnapshot(nextSnapshot);

    const failure = [transactions, alerts, suspiciousSignals]
      .find((outcome): outcome is Extract<ReadOutcome<unknown>, { kind: "failure" }> => outcome.kind === "failure");
    if (failure) {
      throw failure.error;
    }
  }, [
    enabled, apiClient, scopeKey, query, initialSnapshot, range, rangeSpec.bucketSeconds, rangeSpec.buckets,
    canReadTransactions, canReadAlerts, canReadSuspiciousTransactions
  ]);

  const refreshFraudCases = useCallback(async () => {
    if (!enabled || !apiClient) return;
    activeFraudCaseRequestRef.current?.controller.abort();
    const controller = new AbortController();
    const sequence = ++fraudCaseSequenceRef.current;
    activeFraudCaseRequestRef.current = { scopeKey: fraudCaseScopeKey, controller, sequence };
    const isCurrent = () => activeFraudCaseRequestRef.current?.scopeKey === fraudCaseScopeKey
      && activeFraudCaseRequestRef.current.sequence === sequence && !controller.signal.aborted;
    const previous = fraudCasesRef.current.scopeKey === fraudCaseScopeKey
      ? fraudCasesRef.current.panel : initialFraudCases.panel;
    const loading = loadingPanel(canReadFraudCases, previous);
    const loadingState = { scopeKey: fraudCaseScopeKey, panel: loading };
    fraudCasesRef.current = loadingState;
    setStoredFraudCases(loadingState);

    const outcome = await settleRead(canReadFraudCases
      ? apiClient.getOperationsFraudCaseLifecycleAnalytics({ signal: controller.signal }) : null);
    if (!isCurrent()) return;
    const panel = resolvedPanel(canReadFraudCases, outcome, previous);
    const nextState = { scopeKey: fraudCaseScopeKey, panel };
    fraudCasesRef.current = nextState;
    setStoredFraudCases(nextState);
    if (outcome.kind === "failure") throw outcome.error;
  }, [enabled, apiClient, fraudCaseScopeKey, initialFraudCases, canReadFraudCases]);

  return {
    range,
    setRange,
    query,
    windowKey,
    scopeKey,
    refreshScopeKey,
    fraudCaseScopeKey,
    snapshot: visibleSnapshot,
    refresh,
    refreshFraudCases
  };
}

function createInitialSnapshot({
  scopeKey,
  enabled,
  canReadTransactions,
  canReadAlerts,
  canReadSuspiciousTransactions,
  canReadFraudCases
}: Omit<UseOperationsAnalyticsOptions, "apiClient" | "sessionKey"> & { scopeKey: string }): OperationsAnalyticsSnapshot {
  return {
    scopeKey,
    transactions: initialPanel(enabled, canReadTransactions),
    alerts: initialPanel(enabled, canReadAlerts),
    suspiciousSignals: initialPanel(enabled, canReadSuspiciousTransactions),
    fraudCases: initialPanel(enabled, canReadFraudCases)
  };
}

function initialPanel<T>(enabled: boolean, allowed: boolean): OperationsAnalyticsPanel<T> {
  if (!allowed) return { status: "restricted", data: null };
  return { status: enabled ? "loading" : "unavailable", data: null };
}

function loadingPanel<T>(allowed: boolean, previous: OperationsAnalyticsPanel<T>): OperationsAnalyticsPanel<T> {
  if (!allowed) return { status: "restricted", data: null };
  return { status: "loading", data: previous.data };
}

function resolvedPanel<T>(allowed: boolean, outcome: ReadOutcome<T>, previous: OperationsAnalyticsPanel<T>): OperationsAnalyticsPanel<T> {
  if (!allowed || outcome.kind === "restricted") return { status: "restricted", data: null };
  if (outcome.kind === "success") return { status: "ready", data: outcome.data };
  const status = readFailureStatus(outcome.error);
  if (status === 401) return { status: "unavailable", data: null };
  if (status === 403) return { status: "restricted", data: null };
  return { status: "error", data: previous.data };
}

function readFailureStatus(error: unknown): number | null {
  if (typeof error !== "object" || error === null || !("status" in error)) return null;
  const status = (error as { status?: unknown }).status;
  return typeof status === "number" ? status : null;
}

async function settleRead<T>(promise: Promise<T> | null): Promise<ReadOutcome<T>> {
  if (!promise) return { kind: "restricted" };
  try {
    return { kind: "success", data: await promise };
  } catch (error) {
    return { kind: "failure", error };
  }
}

export function queryForOperationsOverviewRange(range: OperationsOverviewRange, now = new Date()): OperationsAnalyticsQuery {
  const spec = OPERATIONS_OVERVIEW_RANGES[range];
  return createOperationsAnalyticsQuery(now, spec.bucketSeconds, spec.buckets);
}
