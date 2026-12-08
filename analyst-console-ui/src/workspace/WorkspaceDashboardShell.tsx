import type { Dispatch, SetStateAction } from "react";
import type { ReactNode } from "react";
import { AlertsListPage } from "../pages/AlertsListPage.jsx";
import { ApplicationShell } from "../components/ApplicationShell.js";
import type { ApplicationShellAuthProvider } from "../components/ApplicationShell.js";
import { WorkspaceDetailRouter } from "./WorkspaceDetailRouter.jsx";
import { WORKSPACE_ROUTE_ENTRIES, resolveWorkspaceRouteResult } from "./WorkspaceRouteRegistry.jsx";
import type { WorkspaceKey, WorkspaceRouteResolution } from "./WorkspaceRouteRegistry.jsx";
import { useWorkspaceCounters } from "./useWorkspaceCounters.js";
import { useWorkspaceRefreshNotice } from "./useWorkspaceRefreshNotice.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { createWorkspaceRefreshHandler, shouldBlockDashboardFetch } from "./workspaceRefreshContract.js";
import { LIVE_REFRESH_INTERVALS } from "./workspaceRefreshCoordinator.js";
import { useWorkspaceRefreshCoordinator } from "./useWorkspaceRefreshCoordinator.js";
import { WORKSPACE_DETAIL_RUNTIME_STATE } from "./workspaceRuntimeStates.js";
import type { SessionState } from "../auth/sessionState.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import { normalizeSession } from "../auth/session.js";

interface WorkspaceDashboardShellProps {
  workspacePage: WorkspaceKey;
  selectedAlertId?: string | null;
  selectedFraudCaseId?: string | null;
  selectedSuspiciousTransactionId?: string | null;
  selectedScoredTransactionId?: string | null;
  selectedScoringOccurrenceToken?: string | null;
  invalidScoredTransactionSelection?: boolean;
  selectedLinkedAlertContext: boolean;
  clearSelection: () => void;
  navigateWorkspace: (page: WorkspaceKey) => void;
  openAlert: (alertId: string) => void;
  openSuspiciousLinkedAlertContext: (suspiciousTransactionId: string) => void;
  openFraudCase: (caseId: string) => void;
  openSuspiciousTransaction: (suspiciousTransactionId: string) => void;
  openScoredTransaction: (transactionId: string, scoringOccurrenceToken: string) => void;
  invalidWorkspaceRoute?: string | null;
  sessionState: SessionState;
  setSessionState: Dispatch<SetStateAction<SessionState>>;
  onSessionChange?: (nextSession: Parameters<typeof normalizeSession>[0]) => void;
  detailTitle?: string | null;
}

export function WorkspaceDashboardShell({
  workspacePage,
  selectedAlertId,
  selectedFraudCaseId,
  selectedSuspiciousTransactionId,
  selectedScoredTransactionId,
  selectedScoringOccurrenceToken,
  invalidScoredTransactionSelection = false,
  selectedLinkedAlertContext,
  clearSelection,
  navigateWorkspace,
  openAlert,
  openSuspiciousLinkedAlertContext,
  openFraudCase,
  openSuspiciousTransaction,
  openScoredTransaction,
  invalidWorkspaceRoute,
  sessionState,
  setSessionState,
  onSessionChange = () => {},
  detailTitle
}: WorkspaceDashboardShellProps) {
  const {
    session,
    authProvider,
    apiClient,
    workspaceSessionResetKey,
    canReadFraudCases,
    canReadAlerts,
    canReadTransactions,
    canReadSuspiciousTransactions,
    canReadGovernanceAdvisories,
    canReadModelGovernance,
    canReadPolicyGovernance,
    canReadPolicySecurity,
    runtimeStatus
  } = useWorkspaceRuntime();
  const resolvedRoute = resolveWorkspaceRouteResult(workspacePage);
  const activeRoute = resolvedRoute.route;
  const ActiveWorkspaceRuntime = activeRoute.Runtime;
  const { refreshNotice, consumeRefreshResult } = useWorkspaceRefreshNotice(activeRoute.key);
  const sharedWorkspaceReadsEnabled = runtimeStatus === "ready" && !shouldBlockDashboardFetch(sessionState);
  const workspaceCountersEnabled = sharedWorkspaceReadsEnabled && shouldShowWorkspaceCounters(activeRoute);
  const authorizedRoutes = authorizedWorkspaceRoutes(WORKSPACE_ROUTE_ENTRIES, {
    canReadFraudCases,
    canReadAlerts,
    canReadTransactions,
    canReadSuspiciousTransactions,
    canReadGovernanceAdvisories,
    canReadModelGovernance,
    canReadPolicyGovernance,
    canReadPolicySecurity
  });
  const workspaceCounterState = useWorkspaceCounters({
    enabled: workspaceCountersEnabled,
    autoLoad: false,
    includeAlerts: activeRoute.key !== "fraudTransaction",
    includeFraudCases: activeRoute.key !== "analyst",
    includeSuspiciousTransactions: activeRoute.key !== "suspiciousTransactions",
    includeTransactions: true
  });
  const counterRefresh = useWorkspaceRefreshCoordinator({
    enabled: workspaceCountersEnabled,
    scopeKey: JSON.stringify([
      workspaceSessionResetKey,
      activeRoute.key,
      canReadFraudCases,
      canReadAlerts,
      canReadTransactions,
      canReadSuspiciousTransactions
    ]),
    intervalMs: LIVE_REFRESH_INTERVALS.overview,
    refresh: workspaceCounterState.refreshForPolling
  });
  const { setCounterValue } = workspaceCounterState;

  function closeSelection() {
    clearSelection();
  }

  return (
    <ActiveWorkspaceRuntime
      route={activeRoute}
      sharedWorkspaceReadsEnabled={sharedWorkspaceReadsEnabled}
      setCounterValue={setCounterValue}
      setSessionState={setSessionState}
      onOpenAlert={openAlert}
      onOpenSuspiciousLinkedAlertContext={openSuspiciousLinkedAlertContext}
      onOpenFraudCase={openFraudCase}
      selectedSuspiciousTransactionId={selectedSuspiciousTransactionId ?? null}
      onOpenSuspiciousTransaction={openSuspiciousTransaction}
      onOpenScoredTransaction={openScoredTransaction}
      onCloseSuspiciousTransaction={clearSelection}
    >
      {({
        workspaceContent,
        navigationState = {},
        detailRouterState = {},
        error,
        refreshWorkspace
      }: WorkspaceRuntimeResult) => {
        const frame = (content: ReactNode) => (
          <ApplicationShell
            workspacePage={activeRoute.key}
            workspaceRoutes={authorizedRoutes}
            onWorkspaceChange={navigateWorkspace}
            detailTitle={detailTitle}
            session={session ?? normalizeSession({})}
            sessionState={sessionState}
            authProvider={toApplicationShellAuthProvider(authProvider)}
            onSessionChange={onSessionChange}
          >
            {content}
          </ApplicationShell>
        );
        const refreshDashboard = createWorkspaceRefreshHandler({
          sessionState,
          sharedWorkspaceReadsEnabled: workspaceCountersEnabled,
          refreshWorkspace,
          refreshWorkspaceCounters: counterRefresh.refreshNow
        });
        const refreshDashboardWithNotice = () => {
          return consumeRefreshResult(refreshDashboard());
        };
        const routeFallbackNotice = fallbackNoticeFor({
          invalidWorkspaceRoute,
          resolvedRoute
        });
        const workspaceCountersForRoute = activeRoute.key === "fraudTransaction"
          ? { ...workspaceCounterState.counters, alerts: navigationState.alertPage?.totalElements ?? null }
          : workspaceCounterState.counters;

        if ((selectedAlertId || selectedFraudCaseId || selectedLinkedAlertContext
          || selectedScoredTransactionId || invalidScoredTransactionSelection) && apiClient) {
          return frame(
            <WorkspaceDetailRouter
              selectedAlertId={selectedAlertId}
              selectedFraudCaseId={selectedFraudCaseId}
              selectedLinkedAlertContext={selectedLinkedAlertContext}
              alertQueueState={detailRouterState.alertQueueState}
              alertSummaryRuntimeState={detailRouterState.alertQueueState
                ? WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE
                : WORKSPACE_DETAIL_RUNTIME_STATE.NOT_MOUNTED}
              session={session}
              apiClient={apiClient}
              canReadAlerts={canReadAlerts}
              canReadFraudCases={canReadFraudCases}
              canReadTransactions={canReadTransactions}
              workspacePage={activeRoute.key}
              workspaceLabel={activeRoute.label}
              selectedSuspiciousTransactionId={selectedSuspiciousTransactionId}
              selectedScoredTransactionId={selectedScoredTransactionId}
              selectedScoringOccurrenceToken={selectedScoringOccurrenceToken}
              invalidScoredTransactionSelection={invalidScoredTransactionSelection}
              sourceSuspiciousTransaction={detailRouterState.sourceSuspiciousTransaction}
              sourceSuspiciousTransactionLoading={detailRouterState.sourceSuspiciousTransactionLoading}
              sourceSuspiciousTransactionError={detailRouterState.sourceSuspiciousTransactionError}
              onCloseSelection={closeSelection}
              onRefreshDashboard={refreshDashboardWithNotice}
            />
          );
        }

        return frame(
          <AlertsListPage
            workspacePage={activeRoute.key}
            routeFallbackNotice={routeFallbackNotice}
            refreshNotice={refreshNotice}
            workspaceRoutes={visibleWorkspaceRoutes(WORKSPACE_ROUTE_ENTRIES, {
              canReadSuspiciousTransactions,
              canReadModelGovernance,
              canReadPolicyGovernance,
              canReadPolicySecurity
            })}
            showWorkspaceCounters={shouldShowWorkspaceCounters(activeRoute)}
            workspaceCounters={workspaceCountersForRoute}
            workspaceCountersStatus={workspaceCounterState}
            canReadFraudCases={canReadFraudCases}
            canReadAlerts={canReadAlerts}
            canReadTransactions={canReadTransactions}
            canReadSuspiciousTransactions={canReadSuspiciousTransactions}
            canReadGovernanceAdvisories={canReadGovernanceAdvisories}
            canReadModelGovernance={canReadModelGovernance}
            alertPage={navigationState.alertPage}
            fraudCaseSummary={navigationState.fraudCaseSummary}
            fraudCaseTotalElements={workspaceCounterState.counters.fraudCases}
            fraudCaseSummaryError={navigationState.fraudCaseSummaryError || workspaceCounterState.errorByCounter.fraudCases}
            isFraudCaseSummaryLoading={navigationState.isFraudCaseSummaryLoading
              || (activeRoute.key !== "analyst" && workspaceCounterState.isLoading && workspaceCounterState.counters.fraudCases == null)}
            advisoryQueue={navigationState.advisoryQueue}
            governanceAnalytics={navigationState.governanceAnalytics}
            sessionState={sessionState}
            error={error}
            onRetry={refreshDashboardWithNotice}
          >
            {workspaceContent}
          </AlertsListPage>
        );
      }}
    </ActiveWorkspaceRuntime>
  );
}

interface FallbackNoticeInput {
  invalidWorkspaceRoute?: string | null;
  resolvedRoute: WorkspaceRouteResolution;
}

function fallbackNoticeFor({ invalidWorkspaceRoute, resolvedRoute }: FallbackNoticeInput): string | null {
  const requestedKey = invalidWorkspaceRoute || (resolvedRoute.wasInvalid ? resolvedRoute.requestedKey : null);
  if (!requestedKey) {
    return null;
  }
  return `Unknown workspace route "${requestedKey}"; showing ${resolvedRoute.route.label} workspace.`;
}

export type WorkspaceVisibilityCapabilities = Partial<Pick<WorkspaceRuntime,
  | "canReadFraudCases" | "canReadAlerts" | "canReadTransactions" | "canReadSuspiciousTransactions"
  | "canReadGovernanceAdvisories" | "canReadModelGovernance" | "canReadPolicyGovernance" | "canReadPolicySecurity">>;

function visibleWorkspaceRoutes(routes: typeof WORKSPACE_ROUTE_ENTRIES, capabilities: WorkspaceVisibilityCapabilities) {
  return routes.filter((route) => capabilities[route.capabilityKey] !== false);
}

export function authorizedWorkspaceRoutes(routes: typeof WORKSPACE_ROUTE_ENTRIES, capabilities: WorkspaceVisibilityCapabilities) {
  return routes.filter((route) => capabilities[route.capabilityKey] === true);
}

function toApplicationShellAuthProvider(
  provider: WorkspaceRuntime["authProvider"]
): ApplicationShellAuthProvider | null | undefined {
  if (!provider) return provider;
  return {
    kind: provider.kind ?? "demo",
    label: provider.label ?? "Session provider",
    supportsSessionEditing: provider.supportsSessionEditing ?? false,
    authenticatedModeLabel: provider.authenticatedModeLabel ?? "authenticated",
    unauthenticatedModeLabel: provider.unauthenticatedModeLabel ?? "sign in required",
    unauthenticatedDescription: provider.unauthenticatedDescription,
    beginLogin: provider.beginLogin,
    beginLogout: provider.beginLogout,
    hasLoginConfiguration: provider.hasLoginConfiguration
  };
}

function shouldShowWorkspaceCounters(route: WorkspaceRouteResolution["route"]): boolean {
  return !("showWorkspaceCounters" in route) || route.showWorkspaceCounters !== false;
}
