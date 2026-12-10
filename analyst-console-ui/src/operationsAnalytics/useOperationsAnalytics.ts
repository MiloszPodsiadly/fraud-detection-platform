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
  const query = useMemo(() => createOperationsAnalyticsQuery(
    new Date(), rangeSpec.bucketSeconds, rangeSpec.buckets
  ), [range, rangeSpec.bucketSeconds, rangeSpec.buckets]);
  const scopeKey = JSON.stringify([
    sessionKey, range, query.from, query.to,
    canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases
  ]);
  const initialSnapshot = useMemo(() => createInitialSnapshot({
    scopeKey, enabled, canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases
  }), [scopeKey, enabled, canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases]);
  const [storedSnapshot, setStoredSnapshot] = useState<OperationsAnalyticsSnapshot>(initialSnapshot);
  const snapshotRef = useRef(storedSnapshot);
  snapshotRef.current = storedSnapshot;
  const activeRequestRef = useRef<{ scopeKey: string; controller: AbortController; sequence: number } | null>(null);
  const requestSequenceRef = useRef(0);

  const visibleSnapshot = storedSnapshot.scopeKey === scopeKey ? storedSnapshot : initialSnapshot;

  useEffect(() => {
    return () => {
      requestSequenceRef.current += 1;
      activeRequestRef.current?.controller.abort();
      activeRequestRef.current = null;
    };
  }, [scopeKey]);

  const refresh = useCallback(async () => {
    if (!enabled || !apiClient) {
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

    const [transactions, alerts, suspiciousSignals, fraudCases] = await Promise.all([
      settleRead(canReadTransactions ? apiClient.getOperationsTransactionAnalytics(query, { signal: controller.signal }) : null),
      settleRead(canReadAlerts ? apiClient.getOperationsAlertAnalytics(query, { signal: controller.signal }) : null),
      settleRead(canReadSuspiciousTransactions
        ? apiClient.getOperationsSuspiciousSignalAnalytics(query, { signal: controller.signal }) : null),
      settleRead(canReadFraudCases ? apiClient.getOperationsFraudCaseLifecycleAnalytics({ signal: controller.signal }) : null)
    ]);

    if (!isCurrent()) {
      return;
    }
    const nextSnapshot: OperationsAnalyticsSnapshot = {
      scopeKey,
      transactions: resolvedPanel(canReadTransactions, transactions, previous.transactions),
      alerts: resolvedPanel(canReadAlerts, alerts, previous.alerts),
      suspiciousSignals: resolvedPanel(canReadSuspiciousTransactions, suspiciousSignals, previous.suspiciousSignals),
      fraudCases: resolvedPanel(canReadFraudCases, fraudCases, previous.fraudCases)
    };
    snapshotRef.current = nextSnapshot;
    setStoredSnapshot(nextSnapshot);

    const failure = [transactions, alerts, suspiciousSignals, fraudCases]
      .find((outcome): outcome is Extract<ReadOutcome<unknown>, { kind: "failure" }> => outcome.kind === "failure");
    if (failure) {
      throw failure.error;
    }
  }, [
    enabled, apiClient, scopeKey, query, initialSnapshot,
    canReadTransactions, canReadAlerts, canReadSuspiciousTransactions, canReadFraudCases
  ]);

  return {
    range,
    setRange,
    query,
    scopeKey,
    snapshot: visibleSnapshot,
    refresh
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
  return { status: "error", data: previous.data };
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
