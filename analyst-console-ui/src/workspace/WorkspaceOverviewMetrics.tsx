import { WORKSPACE_ROUTE_ENTRIES } from "./WorkspaceRouteRegistry.jsx";
import type { WorkspaceKey, WorkspaceRoute } from "./WorkspaceRouteRegistry.jsx";
import { isValidWorkspaceCounterValue } from "./useWorkspaceCounters.js";
import { Metric } from "../design-system/primitives.js";

type CounterName = "alerts" | "fraudCases" | "suspiciousTransactions" | "transactions";
type Capability = boolean | undefined;

interface WorkspaceCounterValues {
  alerts: number | null;
  fraudCases: number | null;
  suspiciousTransactions: number | null;
  transactions: number | null;
}

interface WorkspaceCounterStatus {
  degraded?: boolean;
  failedCounters?: CounterName[];
  errorByCounter?: Partial<Record<CounterName, string>>;
  stale?: boolean;
  lastRefreshedAt?: string | null;
  refresh?: () => void;
}

export interface WorkspaceOverviewMetricsProps {
  workspacePage: WorkspaceKey;
  workspaceRoutes?: readonly WorkspaceRoute[];
  showWorkspaceCounters?: boolean;
  workspaceCounters?: WorkspaceCounterValues;
  workspaceCountersStatus?: WorkspaceCounterStatus;
  canReadFraudCases?: Capability;
  canReadAlerts?: Capability;
  canReadTransactions?: Capability;
  canReadSuspiciousTransactions?: Capability;
  canReadGovernanceAdvisories?: Capability;
  canReadModelGovernance?: Capability;
  alertPage?: { totalElements?: number } | null;
  transactionPage?: { totalElements?: number } | null;
  fraudCaseSummary?: { totalFraudCases?: number; generatedAt?: string | null; snapshotConsistentWithWorkQueue?: boolean } | null;
  fraudCaseSummaryError?: unknown;
  fraudCaseTotalElements?: number | null;
  isFraudCaseSummaryLoading?: boolean;
  governanceAnalytics?: { totals?: { advisories?: unknown } } | null;
  advisoryQueue?: { count?: unknown } | null;
}

interface NavigationItem {
  value: string | number | null | undefined;
  authority?: Capability;
  stale?: boolean;
  unavailable?: boolean;
  title?: string;
  ariaLabel?: string;
}

export function WorkspaceOverviewMetrics({
  workspaceRoutes = WORKSPACE_ROUTE_ENTRIES,
  showWorkspaceCounters = true,
  workspaceCounters = { alerts: null, fraudCases: null, suspiciousTransactions: null, transactions: null },
  workspaceCountersStatus = { failedCounters: [], errorByCounter: {}, stale: false },
  canReadFraudCases,
  canReadAlerts,
  canReadTransactions,
  canReadSuspiciousTransactions,
  canReadGovernanceAdvisories,
  canReadModelGovernance,
  alertPage,
  fraudCaseSummary,
  fraudCaseSummaryError,
  fraudCaseTotalElements,
  isFraudCaseSummaryLoading,
  governanceAnalytics,
  advisoryQueue,
}: WorkspaceOverviewMetricsProps) {
  const failedCounterNames: CounterName[] = workspaceCountersStatus.failedCounters?.length
    ? workspaceCountersStatus.failedCounters
    : Object.keys(workspaceCountersStatus.errorByCounter || {}).filter(isCounterName);
  const suspiciousSummaryUnavailable = isCounterUnavailable(
    "suspiciousTransactions",
    failedCounterNames,
    workspaceCountersStatus
  ) && !isValidWorkspaceCounterValue(workspaceCounters.suspiciousTransactions);
  const suspiciousCounterUnavailable = showWorkspaceCounters
    && canReadSuspiciousTransactions === true
    && !isValidWorkspaceCounterValue(workspaceCounters.suspiciousTransactions);
  const transactionGlobalCount = showWorkspaceCounters
    ? counterValueForAuthority(canReadTransactions, workspaceCounters.transactions)
    : null;
  const alertGlobalCount = showWorkspaceCounters
    ? counterValueForAuthority(canReadAlerts, workspaceCounters.alerts ?? alertPage?.totalElements)
    : null;
  const fraudCaseSummaryCount = fraudCaseSummary?.totalFraudCases ?? fraudCaseTotalElements;
  const fraudCaseGlobalCount = showWorkspaceCounters && canReadFraudCases === true
    && isValidWorkspaceCounterValue(fraudCaseSummaryCount)
    ? fraudCaseSummaryCount
    : null;
  const fraudCaseSummaryLabel = !showWorkspaceCounters
    ? null
    : canReadFraudCases === true
      ? fraudCaseSummaryError || fraudCaseGlobalCount == null ? "Unavailable" : String(fraudCaseGlobalCount)
      : counterValueForAuthority(canReadFraudCases);
  const fraudCaseSummaryDisplayLabel = canReadFraudCases === true && isFraudCaseSummaryLoading
    ? "..."
    : fraudCaseSummaryLabel;
  const fraudCaseSummaryGeneratedAt = fraudCaseSummary?.generatedAt
    ? new Date(fraudCaseSummary.generatedAt).toLocaleString()
    : null;
  const fraudCaseSummaryHint = [
    "Global point-in-time fraud case count.",
    "It is not filter-scoped, cursor-scoped, page-scoped, or pagination metadata.",
    fraudCaseSummary?.snapshotConsistentWithWorkQueue === false
      ? "It is not snapshot-consistent with the loaded work queue slice."
      : null,
    fraudCaseSummaryGeneratedAt ? `Generated at ${fraudCaseSummaryGeneratedAt}.` : null
  ].filter(Boolean).join(" ");

  const navigationState: Partial<Record<WorkspaceKey, NavigationItem>> = {
    transactionScoring: {
      value: transactionGlobalCount,
      authority: canReadTransactions,
      stale: isCounterStale("transactions", failedCounterNames, workspaceCountersStatus)
    },
    fraudTransaction: {
      value: alertGlobalCount,
      authority: canReadAlerts,
      stale: isCounterStale("alerts", failedCounterNames, workspaceCountersStatus)
    },
    suspiciousTransactions: {
      value: canReadSuspiciousTransactions === true
        ? showWorkspaceCounters ? counterValueForAuthority(canReadSuspiciousTransactions, workspaceCounters.suspiciousTransactions) : null
        : counterValueForAuthority(canReadSuspiciousTransactions),
      authority: canReadSuspiciousTransactions,
      stale: isCounterStale("suspiciousTransactions", failedCounterNames, workspaceCountersStatus),
      unavailable: suspiciousSummaryUnavailable || suspiciousCounterUnavailable,
      title: suspiciousSummaryUnavailable
        ? "Summary temporarily unavailable. Not page count, fraud count, case count, or analyst workload."
        : showWorkspaceCounters
          ? "Workspace signal total. Not page count, fraud count, case count, or analyst workload."
          : "Workspace signal counters are not shown for this diagnostic route.",
      ariaLabel: !showWorkspaceCounters
        ? undefined
        : canReadSuspiciousTransactions === false
          ? undefined
          : suspiciousSummaryUnavailable || suspiciousCounterUnavailable || canReadSuspiciousTransactions !== true
            ? "Signal total unavailable"
            : `Workspace signal total ${workspaceCounters.suspiciousTransactions}`
    },
    analyst: {
      value: fraudCaseSummaryDisplayLabel,
      authority: canReadFraudCases,
      stale: Boolean(fraudCaseSummaryError),
      title: showWorkspaceCounters ? fraudCaseSummaryHint : "Global fraud case counters are not shown for this diagnostic route.",
      ariaLabel: showWorkspaceCounters
        ? `Global fraud cases ${canReadFraudCases === true && isFraudCaseSummaryLoading ? "Loading" : fraudCaseSummaryLabel}`
        : undefined
    },
    reports: {
      value: counterValueForAuthority(canReadGovernanceAdvisories, governanceAnalytics?.totals?.advisories),
      authority: canReadGovernanceAdvisories
    },
    shadowPerformance: {
      value: canReadModelGovernance === false ? "No access" : canReadModelGovernance === true ? "Not verified" : "Unavailable",
      authority: canReadModelGovernance,
      title: "Evidence freshness is not checked by the workspace summary."
    },
    compliance: {
      value: counterValueForAuthority(canReadGovernanceAdvisories, advisoryQueue?.count),
      authority: canReadGovernanceAdvisories
    }
  };

  return (
    <section className="workspaceOverviewMetrics" aria-label="Workspace overview metrics">
      <header className="workspaceOverviewHeading">
        <div>
          <p className="eyebrow">At a glance</p>
          <h2>Operational signals</h2>
        </div>
        {!showWorkspaceCounters && <p>Global summary metrics are not shown on this route.</p>}
      </header>
      <div className="workspaceMetricGrid">
        {workspaceRoutes.map((route) => {
          const item = navigationState[route.key];
          if (!item) return null;
          const detail = item.authority === false
            ? "Access unavailable"
            : item.unavailable
              ? "Signal total unavailable"
              : item.stale
                ? "Last known value"
                : item.title;
          return <Metric key={route.key} label={route.navigationLabel} value={item.value ?? "—"} detail={detail} />;
        })}
      </div>
    </section>
  );
}

function CounterMeta({ authority, stale = false, unavailable = false }: { authority?: Capability; stale?: boolean; unavailable?: boolean }) {
  if (authority === false) {
    return <small className="counterMeta">Access unavailable</small>;
  }
  if (unavailable) {
    return <small className="counterMeta">Signal total unavailable</small>;
  }
  if (stale) {
    return <small className="counterMeta">Last known</small>;
  }
  return null;
}

function counterValueForAuthority(authority: Capability, value: unknown = undefined): number | "No access" | "Unavailable" {
  if (authority === false) {
    return "No access";
  }
  if (authority !== true) {
    return "Unavailable";
  }
  return isValidWorkspaceCounterValue(value) ? value : "Unavailable";
}

function isCounterUnavailable(counterName: CounterName, failedCounterNames: readonly CounterName[], workspaceCountersStatus: WorkspaceCounterStatus): boolean {
  return Boolean(workspaceCountersStatus.degraded && failedCounterNames.includes(counterName));
}

function isCounterStale(counterName: CounterName, failedCounterNames: readonly CounterName[], workspaceCountersStatus: WorkspaceCounterStatus): boolean {
  return Boolean(workspaceCountersStatus.stale && failedCounterNames.includes(counterName));
}

function isCounterName(value: string): value is CounterName {
  return value === "alerts" || value === "fraudCases" || value === "suspiciousTransactions" || value === "transactions";
}
