import type { Dispatch, SetStateAction } from "react";
import type { ReactNode } from "react";
import { AlertsListPage } from "../pages/AlertsListPage.jsx";
import { ApplicationShell } from "../components/ApplicationShell.js";
import type { ApplicationShellAuthProvider } from "../components/ApplicationShell.js";
import { WorkspaceDetailRouter } from "./WorkspaceDetailRouter.jsx";
import { WORKSPACE_ROUTE_ENTRIES, WORKSPACE_ROUTE_REGISTRY } from "./WorkspaceRouteRegistry.jsx";
import type { WorkspaceKey } from "./WorkspaceRouteRegistry.jsx";
import { useWorkspaceRefreshNotice } from "./useWorkspaceRefreshNotice.js";
import { useWorkspaceRuntime } from "./useWorkspaceRuntime.js";
import { createWorkspaceRefreshHandler, shouldBlockDashboardFetch } from "./workspaceRefreshContract.js";
import { WORKSPACE_DETAIL_RUNTIME_STATE } from "./workspaceRuntimeStates.js";
import type { SessionState } from "../auth/sessionState.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import type { WorkspaceRuntimeResult } from "./workspaceRuntimeResult.js";
import { normalizeSession } from "../auth/session.js";
import { AccessDeniedPanel } from "../components/SecurityStatePanels.js";

interface WorkspaceDashboardShellProps {
  workspacePage: WorkspaceKey;
  workspaceWasExplicit?: boolean;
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
  workspaceWasExplicit = false,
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
    canReadFraudCases,
    canReadAlerts,
    canReadTransactions,
    canReadSuspiciousTransactions,
    canReadOperationsOverview,
    canReadGovernanceAdvisories,
    canReadModelGovernance,
    canReadPolicyGovernance,
    canReadPolicySecurity,
    runtimeStatus
  } = useWorkspaceRuntime();
  const authorizedRoutes = authorizedWorkspaceRoutes(WORKSPACE_ROUTE_ENTRIES, {
    canReadFraudCases,
    canReadAlerts,
    canReadTransactions,
    canReadSuspiciousTransactions,
    canReadOperationsOverview,
    canReadGovernanceAdvisories,
    canReadModelGovernance,
    canReadPolicyGovernance,
    canReadPolicySecurity
  });
  const homeRoute = authorizedRoutes.find((route) => route.key === "operationsOverview") ?? authorizedRoutes[0] ?? null;
  const detailRouteKey = selectedSuspiciousTransactionId
    ? "suspiciousTransactions"
    : selectedScoredTransactionId || invalidScoredTransactionSelection
      ? "transactionScoring"
      : selectedAlertId
        ? "fraudTransaction"
        : selectedFraudCaseId
          ? "analyst"
          : null;
  const hasDetailIntent = Boolean(selectedAlertId || selectedFraudCaseId || selectedSuspiciousTransactionId
    || selectedScoredTransactionId || invalidScoredTransactionSelection || selectedLinkedAlertContext);
  const explicitRouteIsValid = workspaceWasExplicit && !invalidWorkspaceRoute;
  const activeRouteKey = explicitRouteIsValid
    ? workspacePage
    : detailRouteKey ?? homeRoute?.key ?? "operationsOverview";
  const activeRoute = WORKSPACE_ROUTE_REGISTRY[activeRouteKey];
  const ActiveWorkspaceRuntime = activeRoute.Runtime;
  const { refreshNotice, consumeRefreshResult } = useWorkspaceRefreshNotice(activeRoute.key);
  const sharedWorkspaceReadsEnabled = runtimeStatus === "ready" && !shouldBlockDashboardFetch(sessionState);
  const routeIsAuthorized = authorizedRoutes.some((route) => route.key === activeRoute.key);
  const detailsAreAuthorized = (!selectedAlertId || canReadAlerts === true)
    && (!selectedFraudCaseId || canReadFraudCases === true)
    && (!selectedSuspiciousTransactionId || canReadSuspiciousTransactions === true)
    && (!(selectedScoredTransactionId || invalidScoredTransactionSelection) || canReadTransactions === true)
    && (!selectedLinkedAlertContext || canReadAlerts === true);
  const noDefaultWorkspaceAvailable = !hasDetailIntent && !homeRoute;
  const routeAccessDenied = ((explicitRouteIsValid || hasDetailIntent) && !routeIsAuthorized)
    || !detailsAreAuthorized
    || noDefaultWorkspaceAvailable;
  const homeWorkspace = homeRoute?.key ?? activeRoute.key;
  const routeFallbackNotice = invalidWorkspaceRoute
    ? `Unknown workspace route "${invalidWorkspaceRoute}"; showing ${activeRoute.label} workspace.`
    : null;

  const frame = (content: ReactNode) => (
    <ApplicationShell
      workspacePage={activeRoute.key}
      homeWorkspace={homeWorkspace}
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

  if (routeAccessDenied) {
    const message = noDefaultWorkspaceAvailable
      ? <div className="statePanel securityStatePanel accessDeniedPanel">
        <span className="securityStateIcon">!</span>
        <h3>No workspace access</h3>
        <p>Your current session does not include read access to an available workspace.</p>
      </div>
      : <AccessDeniedPanel />;
    return frame(message);
  }

  function closeSelection() {
    clearSelection();
  }

  return (
    <ActiveWorkspaceRuntime
      route={activeRoute}
      sharedWorkspaceReadsEnabled={sharedWorkspaceReadsEnabled}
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
        detailRouterState = {},
        error,
        refreshWorkspace
      }: WorkspaceRuntimeResult) => {
        const refreshDashboard = createWorkspaceRefreshHandler({
          sessionState,
          sharedWorkspaceReadsEnabled: false,
          refreshWorkspace,
          refreshWorkspaceCounters: () => {}
        });
        const refreshDashboardWithNotice = () => {
          return consumeRefreshResult(refreshDashboard());
        };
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
            routeFallbackNotice={routeFallbackNotice}
            refreshNotice={refreshNotice}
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

export type WorkspaceVisibilityCapabilities = Partial<Pick<WorkspaceRuntime,
  | "canReadFraudCases" | "canReadAlerts" | "canReadTransactions" | "canReadSuspiciousTransactions" | "canReadOperationsOverview"
  | "canReadGovernanceAdvisories" | "canReadModelGovernance" | "canReadPolicyGovernance" | "canReadPolicySecurity">>;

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
