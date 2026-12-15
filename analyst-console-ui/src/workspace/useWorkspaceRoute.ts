import { useCallback, useEffect, useState } from "react";
import { WORKSPACE_ROUTE_ENTRIES, WORKSPACE_ROUTE_REGISTRY, getWorkspaceRoute } from "./WorkspaceRouteRegistry.jsx";
import type { WorkspaceKey } from "./WorkspaceRouteRegistry.jsx";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";

export const WORKSPACE_PAGES: Readonly<Record<WorkspaceKey, { label: string; path: string }>> = Object.freeze({
  operationsOverview: { label: WORKSPACE_ROUTE_REGISTRY.operationsOverview.label, path: WORKSPACE_ROUTE_REGISTRY.operationsOverview.routeValue },
  transactionScoring: { label: WORKSPACE_ROUTE_REGISTRY.transactionScoring.label, path: WORKSPACE_ROUTE_REGISTRY.transactionScoring.routeValue },
  fraudTransaction: { label: WORKSPACE_ROUTE_REGISTRY.fraudTransaction.label, path: WORKSPACE_ROUTE_REGISTRY.fraudTransaction.routeValue },
  suspiciousTransactions: { label: WORKSPACE_ROUTE_REGISTRY.suspiciousTransactions.label, path: WORKSPACE_ROUTE_REGISTRY.suspiciousTransactions.routeValue },
  analyst: { label: WORKSPACE_ROUTE_REGISTRY.analyst.label, path: WORKSPACE_ROUTE_REGISTRY.analyst.routeValue },
  reports: { label: WORKSPACE_ROUTE_REGISTRY.reports.label, path: WORKSPACE_ROUTE_REGISTRY.reports.routeValue },
  shadowPerformance: { label: WORKSPACE_ROUTE_REGISTRY.shadowPerformance.label, path: WORKSPACE_ROUTE_REGISTRY.shadowPerformance.routeValue },
  policyGovernance: { label: WORKSPACE_ROUTE_REGISTRY.policyGovernance.label, path: WORKSPACE_ROUTE_REGISTRY.policyGovernance.routeValue },
  policySecurity: { label: WORKSPACE_ROUTE_REGISTRY.policySecurity.label, path: WORKSPACE_ROUTE_REGISTRY.policySecurity.routeValue },
  compliance: { label: WORKSPACE_ROUTE_REGISTRY.compliance.label, path: WORKSPACE_ROUTE_REGISTRY.compliance.routeValue }
});

export interface WorkspaceLocation {
  workspacePage: WorkspaceKey;
  invalidWorkspaceRoute: string | null;
  selectedAlertId: string | null;
  selectedFraudCaseId: string | null;
  selectedSuspiciousTransactionId: string | null;
  selectedScoredTransactionId: string | null;
  selectedScoringOccurrenceToken: string | null;
  invalidScoredTransactionSelection: boolean;
  selectedLinkedAlertContext: boolean;
}

export function useWorkspaceRoute() {
  const [route, setRoute] = useState(readWorkspaceRoute);

  useEffect(() => {
    const handlePopState = () => setRoute(readWorkspaceRoute());
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  const navigateWorkspace = useCallback((page: string) => {
    const nextPage = getWorkspaceRoute(page)?.key || "analyst";
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("fraudCaseId");
    params.delete("suspiciousTransactionId");
    params.delete("linkedAlertContext");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    params.set("workspace", WORKSPACE_ROUTE_REGISTRY[nextPage].routeValue);
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const openAlert = useCallback((alertRoute: string | { alertId: string }) => {
    const alertId = typeof alertRoute === "object" ? alertRoute.alertId : alertRoute;
    const params = new URLSearchParams(window.location.search);
    params.delete("fraudCaseId");
    params.delete("suspiciousTransactionId");
    params.delete("linkedAlertContext");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    params.set("workspace", WORKSPACE_ROUTE_REGISTRY.fraudTransaction.routeValue);
    params.set("alertId", alertId);
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const openSuspiciousLinkedAlertContext = useCallback((suspiciousTransactionId: string) => {
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("fraudCaseId");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    params.set("workspace", "suspicious-transactions");
    params.set("suspiciousTransactionId", suspiciousTransactionId);
    params.set("linkedAlertContext", "1");
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const openFraudCase = useCallback((caseId: string) => {
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("linkedAlertContext");
    params.delete("suspiciousTransactionId");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    params.set("workspace", WORKSPACE_ROUTE_REGISTRY.analyst.routeValue);
    params.set("fraudCaseId", caseId);
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const openSuspiciousTransaction = useCallback((suspiciousTransactionId: string) => {
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("fraudCaseId");
    params.delete("linkedAlertContext");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    params.set("workspace", "suspicious-transactions");
    params.set("suspiciousTransactionId", suspiciousTransactionId);
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const openScoredTransaction = useCallback((transactionId: string, scoringOccurrenceToken: string) => {
    const normalizedTransactionId = transactionId.trim();
    if (!normalizedTransactionId || !isScoringOccurrenceToken(scoringOccurrenceToken)) {
      return;
    }
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("fraudCaseId");
    params.delete("suspiciousTransactionId");
    params.delete("linkedAlertContext");
    params.set("workspace", "transaction-scoring");
    params.set("transactionId", normalizedTransactionId);
    params.set("scoringOccurrenceToken", scoringOccurrenceToken);
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  const clearSelection = useCallback(() => {
    const params = new URLSearchParams(window.location.search);
    params.delete("alertId");
    params.delete("fraudCaseId");
    params.delete("suspiciousTransactionId");
    params.delete("linkedAlertContext");
    params.delete("transactionId");
    params.delete("scoringOccurrenceToken");
    pushRoute(params);
    setRoute(readWorkspaceRoute());
  }, []);

  return {
    ...route,
    navigateWorkspace,
    openAlert,
    openSuspiciousLinkedAlertContext,
    openFraudCase,
    openSuspiciousTransaction,
    openScoredTransaction,
    clearSelection,
    workspaceHref
  };
}

export function readWorkspaceRoute(): WorkspaceLocation {
  const params = new URLSearchParams(window.location.search);
  const workspace = params.get("workspace");
  const selectedSuspiciousTransactionId = params.get("suspiciousTransactionId");
  const matchedRoute = WORKSPACE_ROUTE_ENTRIES.find((entry) => entry.routeValue === workspace);
  const hasScoredTransactionSelection = matchedRoute?.key === "transactionScoring"
    && (params.has("transactionId") || params.has("scoringOccurrenceToken"));
  const selectedScoredTransactionId = hasScoredTransactionSelection ? params.get("transactionId") : null;
  const selectedScoringOccurrenceToken = hasScoredTransactionSelection ? params.get("scoringOccurrenceToken") : null;
  const invalidScoredTransactionSelection = hasScoredTransactionSelection
    && (!selectedScoredTransactionId?.trim() || !isScoringOccurrenceToken(selectedScoringOccurrenceToken));
  const selectedLinkedAlertContext = selectedSuspiciousTransactionId
    ? params.get("linkedAlertContext") === "1"
    : false;
  const matchedWorkspace = matchedRoute?.key || null;
  return {
    workspacePage: selectedSuspiciousTransactionId ? "suspiciousTransactions" : matchedWorkspace || "analyst",
    invalidWorkspaceRoute: workspace !== null && !matchedWorkspace ? (workspace || "(empty)") : null,
    selectedAlertId: hasScoredTransactionSelection ? null : params.get("alertId"),
    selectedFraudCaseId: hasScoredTransactionSelection ? null : params.get("fraudCaseId"),
    selectedSuspiciousTransactionId,
    selectedScoredTransactionId,
    selectedScoringOccurrenceToken,
    invalidScoredTransactionSelection,
    selectedLinkedAlertContext
  };
}

export function workspaceHref(page: string): string {
  const route = getWorkspaceRoute(page) || WORKSPACE_ROUTE_REGISTRY.analyst;
  return `/?workspace=${route.routeValue}`;
}

function pushRoute(params: URLSearchParams): void {
  const query = params.toString();
  window.history.pushState({}, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
}
