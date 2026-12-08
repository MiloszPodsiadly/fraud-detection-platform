import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { getConfiguredAuthProvider } from "../auth/authProvider.js";
import { normalizeSession } from "../auth/session.js";
import { WorkspaceDashboardShell } from "./WorkspaceDashboardShell.tsx";
import { WorkspaceRuntimeContext } from "./useWorkspaceRuntime.js";

const shellSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "WorkspaceDashboardShell.tsx"), "utf8");
const architectureSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../../../docs/architecture/analyst_console_workspace_runtime.md"), "utf8");
const shadowDashboardSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../components/ShadowPerformanceDashboard.tsx"), "utf8");
const shadowRuntimeSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "ShadowPerformanceWorkspaceRuntime.tsx"), "utf8");
const shadowContainerSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "ShadowPerformanceWorkspaceContainer.tsx"), "utf8");
const shadowPageSource = readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), "../pages/ShadowPerformanceDashboardPage.tsx"), "utf8");

describe("WorkspaceDashboardShell composition", () => {
  it("renders the active workspace through WorkspaceRouteRegistry", () => {
    expect(shellSource).toContain("resolveWorkspaceRouteResult(workspacePage)");
    expect(shellSource).toContain("const ActiveWorkspaceRuntime = activeRoute.Runtime");
    expect(shellSource).toContain("<ActiveWorkspaceRuntime");
    expect(shellSource).toContain("workspaceRoutes={visibleWorkspaceRoutes(WORKSPACE_ROUTE_ENTRIES");
  });

  it("delegates refresh behavior to the single refresh contract", () => {
    expect(shellSource).toContain("createWorkspaceRefreshHandler");
    expect(shellSource).not.toContain("function refreshDashboard");
    expect(shellSource).not.toContain("refreshWorkspaceDashboard");
  });

  it("documents the current dashboard refresh ownership", () => {
    expect(architectureSource).toContain("`WorkspaceDashboardShell` composes `createWorkspaceRefreshHandler`");
    expect(architectureSource).toContain("refresh notices are handled by `useWorkspaceRefreshNotice`");
    expect(architectureSource).toContain("Governance audit writes are isolated in `useGovernanceAuditWorkflow`");
  });

  it("keeps workspace-specific runtime hooks out of the shell", () => {
    expect(shellSource).not.toContain("useAnalystWorkspaceRuntime");
    expect(shellSource).not.toMatch(/useFraudCaseWorkQueue|useFraudCaseWorkQueueSummary|useAlertQueue|useScoredTransactionStream/);
    expect(shellSource).not.toMatch(/useGovernanceQueue|useGovernanceAnalytics|useGovernanceAuditWorkflow/);
    expect(shellSource).not.toContain("AnalystWorkspaceContainer");
    expect(shellSource).not.toContain("FraudTransactionWorkspaceContainer");
    expect(shellSource).not.toContain("TransactionScoringWorkspaceContainer");
    expect(shellSource).not.toContain("GovernanceWorkspaceContainer");
    expect(shellSource).not.toContain("ReportsWorkspaceContainer");
  });

  it("keeps shared counters and detail routing single-owned by the shell", () => {
    expect(shellSource).toContain("useWorkspaceCounters");
    expect(shellSource).toContain("<WorkspaceDetailRouter");
    expect(shellSource.match(/useWorkspaceCounters\(/g)).toHaveLength(1);
    expect(shellSource.match(/<WorkspaceDetailRouter/g)).toHaveLength(1);
  });

  it("shadowPerformanceWorkspaceCallsOnlyCurrentSummaryEndpoint", async () => {
    const apiClient = renderShadowPerformanceShell();

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    expect(apiClient.getCurrentShadowPerformanceSummary.mock.calls[0][0]).toEqual(expect.objectContaining({
      signal: expect.any(AbortSignal)
    }));
  });

  it("shadowPerformanceWorkspaceLoadsSharedWorkspaceCounters", async () => {
    const apiClient = renderShadowPerformanceShell();

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.listAlerts).toHaveBeenCalledTimes(1));
    expect(apiClient.getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1);
    expect(apiClient.getSuspiciousTransactionSummary).toHaveBeenCalledTimes(1);
    expect(apiClient.listScoredTransactions).toHaveBeenCalledTimes(1);
  });

  it("shadowPerformanceWorkspaceRendersSharedWorkspaceCounters", async () => {
    const apiClient = renderShadowPerformanceShell();

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    const overview = await screen.findByRole("region", { name: "Workspace overview metrics" });
    expect(overview).toHaveTextContent("Alerts");
    expect(overview).toHaveTextContent("41");
    expect(overview).toHaveTextContent("Global fraud cases");
    expect(overview).toHaveTextContent("42");
    expect(overview).toHaveTextContent("Suspicious signals");
    expect(overview).toHaveTextContent("43");
    expect(overview).toHaveTextContent("Transactions");
    expect(overview).toHaveTextContent("44");
    expect(overview).toHaveTextContent("Not verified");
    expect(screen.queryByText("Some workspace counters are temporarily unavailable.")).not.toBeInTheDocument();
  });

  it("shadowPerformanceCountersRemainShellOwnedUiContext", () => {
    const shadowContentSources = [
      shadowDashboardSource,
      shadowRuntimeSource,
      shadowContainerSource,
      shadowPageSource
    ].join("\n");

    expect(shellSource).toContain("useWorkspaceCounters");
    expect(shellSource).not.toContain("transactions: navigationState.transactionPage?.totalElements");
    expect(shellSource).toContain("alerts: navigationState.alertPage?.totalElements ?? null");
    expect(shellSource).toContain("workspaceCounters={workspaceCountersForRoute}");
    expect(shellSource).toContain("workspaceCountersStatus={workspaceCounterState}");
    expect(shadowContainerSource).toContain("summary={summaryState.summary}");
    expect(shadowContentSources).not.toContain("useWorkspaceCounters");
    expect(shadowContentSources).not.toContain("workspaceCounters");
    expect(shadowContentSources).not.toContain("workspaceCounterState");
    expect(shadowContentSources).not.toContain("totalFraudCases");
    expect(shadowContentSources).not.toContain("totalSuspiciousTransactions");
  });
});

function renderShadowPerformanceShell() {
  const apiClient = apiClientMock();
  render(
    <WorkspaceRuntimeContext.Provider value={runtimeValue(apiClient)}>
      <WorkspaceDashboardShell
        workspacePage="shadowPerformance"
        selectedAlertId={null}
        selectedFraudCaseId={null}
        selectedSuspiciousTransactionId={null}
        selectedScoredTransactionId={null}
        selectedScoringOccurrenceToken={null}
        invalidScoredTransactionSelection={false}
        selectedLinkedAlertContext={null}
        clearSelection={vi.fn()}
        navigateWorkspace={vi.fn()}
        openAlert={vi.fn()}
        openSuspiciousLinkedAlertContext={vi.fn()}
        openFraudCase={vi.fn()}
        openSuspiciousTransaction={vi.fn()}
        openScoredTransaction={vi.fn()}
        invalidWorkspaceRoute={null}
        sessionState={{ status: "AUTHENTICATED" }}
        setSessionState={vi.fn()}
        onSessionChange={vi.fn()}
      />
    </WorkspaceRuntimeContext.Provider>
  );
  return apiClient;
}

function apiClientMock() {
  return {
    getCurrentShadowPerformanceSummary: vi.fn().mockResolvedValue(shadowSummary()),
    listAlerts: vi.fn().mockResolvedValue({ totalElements: 41 }),
    getFraudCaseWorkQueueSummary: vi.fn().mockResolvedValue({ totalFraudCases: 42 }),
    getSuspiciousTransactionSummary: vi.fn().mockResolvedValue({ totalSuspiciousTransactions: 43 }),
    listScoredTransactions: vi.fn().mockResolvedValue({ totalElements: 44 })
  };
}

function runtimeValue(apiClient) {
  return {
    session: normalizeSession({ userId: "analyst-1", roles: ["FRAUD_OPS_ADMIN"] }),
    authProvider: getConfiguredAuthProvider(),
    apiClient,
    canReadFraudCases: true,
    canReadAlerts: true,
    canReadTransactions: true,
    canReadSuspiciousTransactions: true,
    canReadGovernanceAdvisories: true,
    canReadModelGovernance: true,
    canReadShadowPerformance: true,
    canWriteGovernanceAudit: false,
    workspaceSessionResetKey: "demo:analyst-1",
    runtimeStatus: "ready"
  };
}

function shadowSummary() {
  return {
    reportType: "SHADOW_PERFORMANCE_SUMMARY_V2",
    summaryVersion: "shadow-performance-summary-v2",
    generatedAt: "2026-06-13T02:00:00Z",
    evaluationSubject: {
      subjectType: "PLATFORM_RECOMMENDATION",
      sourceComponent: "ENGINE_INTELLIGENCE_PROJECTION",
      sourceVersion: "ENGINE_INTELLIGENCE_PROJECTION_V1",
      featureContractVersion: "NOT_APPLICABLE",
      modelIdentity: "NOT_AVAILABLE",
      modelArtifactSha256: "NOT_AVAILABLE",
      identityCompleteness: "PLATFORM_RECOMMENDATION_NOT_MODEL_ARTIFACT_SCOPED"
    },
    metricBasis: "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK",
    governance: {
      governanceStatus: "DIAGNOSTIC_ONLY",
      diagnosticOnly: true,
      notProductionApproval: true,
      notPromotionApproval: true,
      notThresholdRecommendation: true,
      notPaymentAuthorization: true,
      notAutomaticDecisioning: true
    },
    evaluation: {
      evaluationCardType: "PLATFORM_RECOMMENDATION_EVALUATION_CARD_V1",
      evaluationCardVersion: "platform-recommendation-evaluation-card-v1",
      evaluationPurpose: "OFFLINE_DIAGNOSTIC",
      evaluationReportType: "FEEDBACK_DATASET_OFFLINE_EVALUATION_V1",
      evaluationReportVersion: "feedback-dataset-evaluation-v1",
      evaluationReportGeneratedAt: "2026-06-10T00:00:00Z",
      evaluationCardGeneratedAt: "2026-06-12T00:00:00Z",
      evaluationArtifactSetVersion: "feedback-dataset-evaluation-report-artifact-set-v1",
      datasetVersion: "feedback-dataset-v3",
      datasetTimeBasis: "FEEDBACK_CREATED_AT",
      sourceManifestSha256: "a".repeat(64),
      sourceEvaluationCardManifestSha256: "b".repeat(64)
    },
    evaluationPopulation: {
      recordsEvaluated: 5,
      positiveClassCount: 3,
      negativeClassCount: 2
    },
    metrics: {
      alertRecommendedPrecision: metric(0.666667),
      alertRecommendedRecall: metric(0.5),
      falsePositiveRate: metric(0.25),
      falseNegativeRate: metric(0.2)
    },
    warnings: ["MISSING_ML_SIGNAL_PRESENT"],
    limitations: shadowDiagnosticLimitations(),
    banner: "Shadow performance metrics are offline diagnostics only. They are not model promotion approval, threshold recommendation, production decisioning approval, payment authorization, automatic approve / decline / block logic, or analyst recommendation logic."
  };
}

function metric(value) {
  return { available: true, value, reason: null };
}

function shadowDiagnosticLimitations() {
  return [
    "ANALYST_FEEDBACK_LABELS_ARE_NOT_LEGAL_GROUND_TRUTH",
    "METRICS_ARE_PLATFORM_RECOMMENDATION_DIAGNOSTICS",
    "OFFLINE_DIAGNOSTIC_METRICS_ARE_NOT_PRODUCTION_APPROVAL",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_APPROVE_PROMOTION",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_AUTHORIZE_AUTOMATIC_DECLINE",
    "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_CHANGE_SCORING_THRESHOLDS",
    "PSEUDONYMOUS_REFERENCES_ARE_NOT_ANONYMIZATION",
    "SMALL_SAMPLE_SIZE_MAY_BE_INCONCLUSIVE"
  ];
}
