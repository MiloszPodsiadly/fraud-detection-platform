import type { ReactNode } from "react";
import type { WorkQueueSummary } from "../fraudCases/workQueueContracts.js";
import type { GovernanceAdvisoryQueue, GovernanceAnalytics } from "./governanceReadContracts.js";
import type { SuspiciousTransaction } from "./suspiciousTransactionContracts.js";
import type { useAlertQueue } from "./useAlertQueue.js";
import type { useScoredTransactionStream } from "./useScoredTransactionStream.js";

type AlertQueue = ReturnType<typeof useAlertQueue>;
type WorkspaceNavigationState = {
  alertPage?: AlertQueue["page"] | null;
  transactionPage?: ReturnType<typeof useScoredTransactionStream>["page"] | null;
  fraudCaseSummary?: WorkQueueSummary;
  fraudCaseSummaryError?: unknown;
  isFraudCaseSummaryLoading?: boolean;
  advisoryQueue?: GovernanceAdvisoryQueue;
  governanceAnalytics?: GovernanceAnalytics;
};
type WorkspaceDetailRouterState = {
  alertQueueState?: AlertQueue;
  sourceSuspiciousTransaction?: SuspiciousTransaction | null;
  sourceSuspiciousTransactionLoading?: boolean;
  sourceSuspiciousTransactionError?: unknown;
};

interface WorkspaceRuntimeResultInput {
  workspaceContent: ReactNode;
  navigationState?: WorkspaceNavigationState;
  detailRouterState?: WorkspaceDetailRouterState;
  error?: unknown;
  refreshWorkspace: () => unknown;
}

export type WorkspaceRuntimeResult = Required<WorkspaceRuntimeResultInput>;

const RESULT_KEYS = Object.freeze([
  "workspaceContent",
  "navigationState",
  "detailRouterState",
  "error",
  "refreshWorkspace"
]);

// Keep this object narrow so WorkspaceDashboardShell does not grow a meta-prop contract.
export function createWorkspaceRuntimeResult(input: WorkspaceRuntimeResultInput): WorkspaceRuntimeResult {
  rejectUnknownKeys(input);
  const {
  workspaceContent,
  navigationState = {},
  detailRouterState = {},
  error = null,
  refreshWorkspace
  } = input;
  if (!workspaceContent) {
    throw new Error("Workspace runtime result requires workspaceContent.");
  }
  if (typeof refreshWorkspace !== "function") {
    throw new Error("Workspace runtime result requires refreshWorkspace function.");
  }
  if (!isPlainObject(navigationState)) {
    throw new Error("Workspace runtime result navigationState must be a plain object.");
  }
  if (!isPlainObject(detailRouterState)) {
    throw new Error("Workspace runtime result detailRouterState must be a plain object.");
  }

  return {
    workspaceContent,
    navigationState,
    detailRouterState,
    error,
    refreshWorkspace
  };
}

function rejectUnknownKeys(input: WorkspaceRuntimeResultInput) {
  const extraKeys = Object.keys(input || {}).filter((key) => !RESULT_KEYS.includes(key));
  if (extraKeys.length > 0) {
    throw new Error(`Workspace runtime result contains unsupported keys: ${extraKeys.join(", ")}`);
  }
}

function isPlainObject(value: unknown) {
  return value !== null && typeof value === "object" && Object.getPrototypeOf(value) === Object.prototype;
}
