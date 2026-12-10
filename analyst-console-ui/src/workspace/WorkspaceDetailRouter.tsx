import { useEffect, useMemo } from "react";
import { EmptyState } from "../components/EmptyState.jsx";
import { AlertDetailsPage } from "../pages/AlertDetailsPage.jsx";
import { AlertReadOnlyContextPage } from "../pages/AlertReadOnlyContextPage.jsx";
import { FraudCaseDetailsPage } from "../pages/FraudCaseDetailsPage.jsx";
import { TransactionRiskIntelligencePanel } from "../components/TransactionRiskIntelligencePanel.jsx";
import { InvestigationLayout } from "../components/InvestigationLayout.jsx";
import { AccessDeniedPanel } from "../components/SecurityStatePanels.jsx";
import { isScoringOccurrenceToken } from "../transactions/transactionOccurrence.js";
import { transactionRiskIntelligencePanelId } from "../transactions/transactionRiskIntelligencePanelId.js";
import { WORKSPACE_DETAIL_RUNTIME_STATE } from "./workspaceRuntimeStates.js";
import type { WorkspaceRuntime } from "./WorkspaceRuntimeProvider.js";
import type { useAlertQueue } from "./useAlertQueue.js";
import type { WorkspaceKey } from "./WorkspaceRouteRegistry.js";
import type { SuspiciousTransaction } from "./suspiciousTransactionContracts.js";

type AlertQueueState = ReturnType<typeof useAlertQueue>;
type LinkedAlertContextClient = Pick<NonNullable<WorkspaceRuntime["apiClient"]>, "getSuspiciousTransactionLinkedAlertContext">;
type BridgeReadiness = "invalid" | "verifying" | "stale-source" | "unavailable" | "ready";

interface WorkspaceDetailRouterProps {
  selectedAlertId?: string | null;
  selectedFraudCaseId?: string | null;
  selectedLinkedAlertContext?: boolean;
  selectedScoredTransactionId?: string | null;
  selectedScoringOccurrenceToken?: string | null;
  invalidScoredTransactionSelection?: boolean;
  alertQueueState?: AlertQueueState;
  alertSummaryRuntimeState?: typeof WORKSPACE_DETAIL_RUNTIME_STATE[keyof typeof WORKSPACE_DETAIL_RUNTIME_STATE];
  session: WorkspaceRuntime["session"];
  apiClient: WorkspaceRuntime["apiClient"];
  canReadAlerts?: boolean;
  canReadFraudCases?: boolean;
  canReadTransactions?: boolean;
  workspacePage: WorkspaceKey;
  workspaceLabel?: string;
  selectedSuspiciousTransactionId?: string | null;
  sourceSuspiciousTransaction?: SuspiciousTransaction | null;
  sourceSuspiciousTransactionLoading?: boolean;
  sourceSuspiciousTransactionError?: unknown;
  onCloseSelection: () => void;
  onRefreshDashboard: () => unknown;
}

export function WorkspaceDetailRouter({
  selectedAlertId,
  selectedFraudCaseId,
  selectedLinkedAlertContext = false,
  selectedScoredTransactionId,
  selectedScoringOccurrenceToken,
  invalidScoredTransactionSelection = false,
  alertQueueState,
  alertSummaryRuntimeState,
  session,
  apiClient,
  canReadAlerts,
  canReadFraudCases,
  canReadTransactions,
  workspacePage,
  workspaceLabel,
  selectedSuspiciousTransactionId,
  sourceSuspiciousTransaction,
  sourceSuspiciousTransactionLoading = false,
  sourceSuspiciousTransactionError = null,
  onCloseSelection,
  onRefreshDashboard
}: WorkspaceDetailRouterProps) {
  const selectedAlertSummary = useMemo(
    () => alertQueueState?.page?.content?.find((alert) => alert.alertId === selectedAlertId),
    [alertQueueState?.page?.content, selectedAlertId]
  );
  const hasSuspiciousBridgeRoute = workspacePage === "suspiciousTransactions"
    && selectedLinkedAlertContext === true
    && Boolean(selectedSuspiciousTransactionId);
  const linkedAlertContextClient = useMemo(
    () => hasSuspiciousBridgeRoute ? createLinkedAlertContextClient(apiClient) : null,
    [apiClient, hasSuspiciousBridgeRoute]
  );

  useEffect(() => {
    if (!selectedAlertId && !selectedFraudCaseId && !hasSuspiciousBridgeRoute
      && !selectedScoredTransactionId && !invalidScoredTransactionSelection) {
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [hasSuspiciousBridgeRoute, invalidScoredTransactionSelection, selectedAlertId, selectedFraudCaseId, selectedScoredTransactionId]);

  function closeAndRestoreFocus() {
    const originKey = selectedLinkedAlertContext && selectedSuspiciousTransactionId
      ? `suspicious-${selectedSuspiciousTransactionId}`
      : selectedScoredTransactionId
        ? `transaction-${selectedScoredTransactionId}`
      : selectedAlertId
      ? `alert-${selectedAlertId}`
      : selectedFraudCaseId
        ? `fraud-case-${selectedFraudCaseId}`
        : null;
    onCloseSelection();
    window.setTimeout(() => {
      const origin = findDetailOrigin(originKey);
      const fallback = document.querySelector<HTMLElement>("[data-workspace-heading]");
      (origin || fallback)?.focus();
    }, 0);
  }

  if (selectedScoredTransactionId || invalidScoredTransactionSelection) {
    if (workspacePage !== "transactionScoring" || invalidScoredTransactionSelection
      || !selectedScoredTransactionId || !isScoringOccurrenceToken(selectedScoringOccurrenceToken)) {
      return renderBridgeState({
        title: "Scored transaction reference unavailable",
        message: "Open the transaction from its scored occurrence row to use a verified detail link.",
        onBack: closeAndRestoreFocus
      });
    }
    if (canReadTransactions !== true) {
      return <AccessDeniedPanel />;
    }
    if (!apiClient) {
      return renderBridgeState({
        title: "Scored transaction detail unavailable",
        message: "The transaction read client is not available in this session.",
        onBack: closeAndRestoreFocus
      });
    }
    return (
      <InvestigationLayout className="pageEnter" variant="full-width">
        <div className="panel detailsMain">
          <div className="panelHeader">
            <div>
              <p className="eyebrow">Occurrence detail</p>
              <h2>Scored transaction</h2>
              <p className="sectionCopy">This view is bound to the exact scoring occurrence selected from the transaction stream.</p>
            </div>
            <button className="secondaryButton" type="button" onClick={closeAndRestoreFocus}>Back to transactions</button>
          </div>
          <TransactionRiskIntelligencePanel
            transactionId={selectedScoredTransactionId}
            scoringOccurrenceToken={selectedScoringOccurrenceToken}
            apiClient={apiClient}
            onRefreshTransactions={() => { onRefreshDashboard(); }}
            enabled={canReadTransactions === true}
            panelId={transactionRiskIntelligencePanelId(selectedScoredTransactionId)}
          />
        </div>
      </InvestigationLayout>
    );
  }

  if (workspacePage === "suspiciousTransactions" && selectedAlertId) {
    return renderBridgeState({
      title: "Invalid linked alert context",
      message: "Linked alert context must be resolved by source suspicious transaction.",
      onBack: closeAndRestoreFocus
    });
  }

  if (workspacePage === "suspiciousTransactions" && selectedLinkedAlertContext === true && !selectedSuspiciousTransactionId) {
    return renderBridgeState({
      title: "Invalid linked alert context",
      message: "Linked alert context requires a source suspicious transaction.",
      onBack: closeAndRestoreFocus
    });
  }

  const suspiciousBridgeSourceReadiness = hasSuspiciousBridgeRoute
    ? sourceReadinessState({
      selectedSuspiciousTransactionId,
      sourceSuspiciousTransaction,
      sourceSuspiciousTransactionLoading,
      sourceSuspiciousTransactionError
    })
    : "not-applicable";

  if (hasSuspiciousBridgeRoute && suspiciousBridgeSourceReadiness === "invalid") {
    return renderBridgeState({
      title: "Invalid linked alert context",
      message: "Linked alert context requires a source suspicious transaction.",
      onBack: closeAndRestoreFocus
    });
  }

  if (hasSuspiciousBridgeRoute && suspiciousBridgeSourceReadiness === "verifying") {
    return renderBridgeState({
      title: "Verifying linked alert context",
      message: "Verifying linked alert context",
      onBack: closeAndRestoreFocus
    });
  }

  if (hasSuspiciousBridgeRoute && suspiciousBridgeSourceReadiness === "stale-source") {
    return renderBridgeState({
      title: "Linked alert context not ready",
      message: "Linked alert context is not ready for the selected suspicious transaction.",
      onBack: closeAndRestoreFocus
    });
  }

  if (hasSuspiciousBridgeRoute && suspiciousBridgeSourceReadiness === "unavailable") {
    return renderBridgeState({
      title: "Linked alert context unavailable",
      message: "Linked alert context is unavailable.",
      onBack: closeAndRestoreFocus
    });
  }

  if (hasSuspiciousBridgeRoute) {
    return (
      <AlertReadOnlyContextPage
        suspiciousTransactionId={selectedSuspiciousTransactionId}
        linkedAlertContextClient={linkedAlertContextClient}
        canReadAlert={canReadAlerts}
        workspaceLabel={workspaceLabel || workspaceLabelFor(workspacePage)}
        onBack={closeAndRestoreFocus}
      />
    );
  }

  if (selectedAlertId && apiClient) {
    const effectiveAlertSummaryRuntimeState = alertSummaryRuntimeState
      || (alertQueueState ? WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE : WORKSPACE_DETAIL_RUNTIME_STATE.NOT_MOUNTED);
    return (
      <AlertDetailsPage
        alertId={selectedAlertId}
        alertSummary={selectedAlertSummary}
        alertSummaryRuntimeState={effectiveAlertSummaryRuntimeState}
        session={session}
        apiClient={apiClient}
        canReadAlert={canReadAlerts}
        workspaceLabel={workspaceLabel || workspaceLabelFor(workspacePage)}
        onBack={closeAndRestoreFocus}
        onDecisionSubmitted={onRefreshDashboard}
      />
    );
  }

  if (selectedFraudCaseId && apiClient) {
    return (
      <FraudCaseDetailsPage
        caseId={selectedFraudCaseId}
        session={session}
        apiClient={apiClient}
        canReadFraudCase={canReadFraudCases}
        workspaceLabel={workspaceLabel || workspaceLabelFor(workspacePage)}
        onBack={closeAndRestoreFocus}
        onCaseUpdated={onRefreshDashboard}
      />
    );
  }

  return null;
}

interface BridgeStateProps {
  title: string;
  message: string;
  onBack: () => void;
}

function renderBridgeState({ title, message, onBack }: BridgeStateProps) {
  return (
    <InvestigationLayout className="pageEnter" variant="full-width">
      <div className="panel detailsMain">
        <EmptyState title={title} message={message} />
        <button className="secondaryButton" type="button" onClick={onBack}>
          Back
        </button>
      </div>
    </InvestigationLayout>
  );
}

function workspaceLabelFor(workspacePage: WorkspaceKey): string {
  const labels: Record<WorkspaceKey, string> = {
    operationsOverview: "Operations Overview",
    analyst: "Fraud Case",
    fraudTransaction: "Fraud Transaction",
    transactionScoring: "Transaction Scoring",
    compliance: "Compliance",
    reports: "Reports",
    suspiciousTransactions: "Suspicious Transactions",
    shadowPerformance: "Model Governance",
    policyGovernance: "Policy Governance",
    policySecurity: "Security & Operations"
  };
  return labels[workspacePage] || "Workspace";
}

function createLinkedAlertContextClient(apiClient: WorkspaceRuntime["apiClient"]): LinkedAlertContextClient | null {
  if (!apiClient || typeof apiClient.getSuspiciousTransactionLinkedAlertContext !== "function") {
    return null;
  }

  return Object.freeze({
    getSuspiciousTransactionLinkedAlertContext: (suspiciousTransactionId, requestOptions) =>
      apiClient.getSuspiciousTransactionLinkedAlertContext(suspiciousTransactionId, requestOptions)
  });
}

interface SourceReadinessInput {
  selectedSuspiciousTransactionId?: string | null;
  sourceSuspiciousTransaction?: SuspiciousTransaction | null;
  sourceSuspiciousTransactionLoading: boolean;
  sourceSuspiciousTransactionError: unknown;
}

function sourceReadinessState({
  selectedSuspiciousTransactionId,
  sourceSuspiciousTransaction,
  sourceSuspiciousTransactionLoading,
  sourceSuspiciousTransactionError
}: SourceReadinessInput): BridgeReadiness {
  const selectedId = normalizeComparable(selectedSuspiciousTransactionId);

  if (!selectedId) {
    return "invalid";
  }

  if (sourceSuspiciousTransactionLoading) {
    return "verifying";
  }

  if (sourceSuspiciousTransactionError) {
    return "unavailable";
  }

  if (!sourceSuspiciousTransaction) {
    return "verifying";
  }

  const loadedId = normalizeComparable(sourceSuspiciousTransaction.suspiciousTransactionId);

  if (loadedId !== selectedId) {
    return "stale-source";
  }

  return "ready";
}

function normalizeComparable(value: unknown): string {
  return value === null || value === undefined ? "" : String(value).trim();
}

function findDetailOrigin(originKey: string | null): HTMLElement | null {
  if (!originKey) {
    return null;
  }
  return [...document.querySelectorAll<HTMLElement>("[data-detail-origin]")]
    .find((element) => element.getAttribute("data-detail-origin") === originKey) || null;
}
