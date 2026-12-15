import { AnalystWorkspaceRuntime } from "./AnalystWorkspaceRuntime.jsx";
import { FraudTransactionWorkspaceRuntime } from "./FraudTransactionWorkspaceRuntime.js";
import { GovernanceWorkspaceRuntime } from "./GovernanceWorkspaceRuntime.js";
import { ReportsWorkspaceRuntime } from "./ReportsWorkspaceRuntime.js";
import { ShadowPerformanceWorkspaceRuntime } from "./ShadowPerformanceWorkspaceRuntime.jsx";
import { SuspiciousTransactionWorkspaceRuntime } from "./SuspiciousTransactionWorkspaceRuntime.js";
import { TransactionScoringWorkspaceRuntime } from "./TransactionScoringWorkspaceRuntime.jsx";
import { PolicyGovernanceWorkspaceRuntime } from "./PolicyGovernanceWorkspaceRuntime.js";
import { PolicySecurityWorkspaceRuntime } from "./PolicySecurityWorkspaceRuntime.jsx";
import { OperationsOverviewWorkspaceRuntime } from "./OperationsOverviewWorkspaceRuntime.js";

const DEFAULT_WORKSPACE_KEY: WorkspaceKey = "analyst";

export const WORKSPACE_ROUTE_REGISTRY = Object.freeze({
  operationsOverview: Object.freeze({
    key: "operationsOverview",
    label: "Operations Overview",
    navigationLabel: "Operations overview",
    routeValue: "operations-overview",
    href: "?workspace=operations-overview",
    capabilityKey: "canReadOperationsOverview",
    heading: Object.freeze({ label: "Operations overview" }),
    Runtime: OperationsOverviewWorkspaceRuntime
  }),
  transactionScoring: Object.freeze({
    key: "transactionScoring",
    label: "Transaction Scoring",
    navigationLabel: "Transactions",
    routeValue: "transaction-scoring",
    href: "?workspace=transaction-scoring",
    capabilityKey: "canReadTransactions",
    heading: Object.freeze({ label: "Transaction scoring stream" }),
    Runtime: TransactionScoringWorkspaceRuntime
  }),
  fraudTransaction: Object.freeze({
    key: "fraudTransaction",
    label: "Fraud Transaction",
    navigationLabel: "Alerts",
    routeValue: "fraud-transaction",
    href: "?workspace=fraud-transaction",
    capabilityKey: "canReadAlerts",
    heading: Object.freeze({ label: "Alert review queue" }),
    Runtime: FraudTransactionWorkspaceRuntime
  }),
  suspiciousTransactions: Object.freeze({
    key: "suspiciousTransactions",
    label: "Suspicious Transactions",
    navigationLabel: "Suspicious signals",
    routeValue: "suspicious-transactions",
    href: "?workspace=suspicious-transactions",
    capabilityKey: "canReadSuspiciousTransactions",
    heading: Object.freeze({ label: "Suspicious transaction signals" }),
    Runtime: SuspiciousTransactionWorkspaceRuntime
  }),
  analyst: Object.freeze({
    key: "analyst",
    label: "Fraud Case",
    navigationLabel: "Global fraud cases",
    routeValue: "analyst",
    href: "?workspace=analyst",
    capabilityKey: "canReadFraudCases",
    heading: Object.freeze({ label: "Fraud Case Work Queue" }),
    Runtime: AnalystWorkspaceRuntime
  }),
  reports: Object.freeze({
    key: "reports",
    label: "Reports",
    navigationLabel: "Audit analytics",
    routeValue: "reports",
    href: "?workspace=reports",
    capabilityKey: "canReadGovernanceAdvisories",
    heading: Object.freeze({ label: "Review visibility" }),
    Runtime: ReportsWorkspaceRuntime
  }),
  shadowPerformance: Object.freeze({
    key: "shadowPerformance",
    label: "Model Governance",
    navigationLabel: "Model evidence",
    routeValue: "shadow-performance",
    href: "?workspace=shadow-performance",
    capabilityKey: "canReadModelGovernance",
    heading: Object.freeze({ label: "Model Governance Evidence" }),
    Runtime: ShadowPerformanceWorkspaceRuntime
  }),
  policyGovernance: Object.freeze({
    key: "policyGovernance",
    label: "Policy Governance",
    navigationLabel: "Policy governance",
    routeValue: "policy-governance",
    href: "?workspace=policy-governance",
    capabilityKey: "canReadPolicyGovernance",
    heading: Object.freeze({ label: "Institutional policy governance" }),
    Runtime: PolicyGovernanceWorkspaceRuntime
  }),
  policySecurity: Object.freeze({
    key: "policySecurity",
    label: "Security & Operations",
    navigationLabel: "Security settings",
    routeValue: "policy-security",
    href: "?workspace=policy-security",
    capabilityKey: "canReadPolicySecurity",
    heading: Object.freeze({ label: "Institutional security administration" }),
    Runtime: PolicySecurityWorkspaceRuntime
  }),
  compliance: Object.freeze({
    key: "compliance",
    label: "Compliance",
    navigationLabel: "Governance",
    routeValue: "compliance",
    href: "?workspace=compliance",
    capabilityKey: "canReadGovernanceAdvisories",
    heading: Object.freeze({ label: "Operator review queue" }),
    Runtime: GovernanceWorkspaceRuntime
  })
});

export const WORKSPACE_ROUTE_ORDER = Object.freeze([
  "operationsOverview",
  "transactionScoring",
  "fraudTransaction",
  "suspiciousTransactions",
  "analyst",
  "reports",
  "shadowPerformance",
  "policyGovernance",
  "policySecurity",
  "compliance"
] as const);

export type WorkspaceKey = keyof typeof WORKSPACE_ROUTE_REGISTRY;
export type WorkspaceRoute = (typeof WORKSPACE_ROUTE_REGISTRY)[WorkspaceKey];
export interface WorkspaceRouteResolution {
  route: WorkspaceRoute;
  wasInvalid: boolean;
  requestedKey: string | null;
}

export const WORKSPACE_ROUTE_ENTRIES = Object.freeze(
  WORKSPACE_ROUTE_ORDER.map((key) => WORKSPACE_ROUTE_REGISTRY[key])
);

export function resolveWorkspaceRoute(workspaceKey: string | null | undefined): WorkspaceRoute {
  return resolveWorkspaceRouteResult(workspaceKey).route;
}

export function resolveWorkspaceRouteResult(workspaceKey: string | null | undefined): WorkspaceRouteResolution {
  const route = getWorkspaceRoute(workspaceKey);
  if (route) {
    return { route, wasInvalid: false, requestedKey: workspaceKey || null };
  }
  return {
    route: WORKSPACE_ROUTE_REGISTRY[DEFAULT_WORKSPACE_KEY],
    wasInvalid: Boolean(workspaceKey),
    requestedKey: workspaceKey || null
  };
}

export function getWorkspaceRoute(workspaceKey: string | null | undefined): WorkspaceRoute | null {
  if (!workspaceKey || !isWorkspaceKey(workspaceKey)) {
    return null;
  }
  return WORKSPACE_ROUTE_REGISTRY[workspaceKey];
}

function isWorkspaceKey(value: string): value is WorkspaceKey {
  return Object.hasOwn(WORKSPACE_ROUTE_REGISTRY, value);
}
