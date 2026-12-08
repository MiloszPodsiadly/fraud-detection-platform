import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { WORKSPACE_ROUTE_REGISTRY } from "./WorkspaceRouteRegistry.tsx";
import { WorkspaceRuntimeContext } from "./useWorkspaceRuntime.js";
import { modelCard } from "../test-utils/modelCardFixtures.js";

const apiClient = {
  getFraudCaseWorkQueueSummary: vi.fn(),
  listFraudCaseWorkQueue: vi.fn(),
  listAlerts: vi.fn(),
  listScoredTransactions: vi.fn(),
  listSuspiciousTransactions: vi.fn(),
  getSuspiciousTransaction: vi.fn(),
  listGovernanceAdvisories: vi.fn(),
  getGovernanceAdvisoryAnalytics: vi.fn(),
  getCurrentShadowPerformanceSummary: vi.fn(),
  getCurrentPromotionReviewReadinessReport: vi.fn(),
  getCurrentModelCard: vi.fn(),
  getGovernanceAdvisoryAudit: vi.fn(),
  recordGovernanceAdvisoryAudit: vi.fn()
};

describe("workspace runtime ownership", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    apiClient.getFraudCaseWorkQueueSummary.mockResolvedValue({ totalFraudCases: 1 });
    apiClient.listFraudCaseWorkQueue.mockResolvedValue(workQueueSlice([{ caseId: "case-1" }]));
    apiClient.listAlerts.mockResolvedValue(page([{ alertId: "alert-1" }]));
    apiClient.listScoredTransactions.mockResolvedValue(page([{ transactionId: "txn-1" }]));
    apiClient.listSuspiciousTransactions.mockResolvedValue(suspiciousSlice([{ suspiciousTransactionId: "suspicious-1" }]));
    apiClient.getSuspiciousTransaction.mockResolvedValue({ suspiciousTransactionId: "suspicious-1" });
    apiClient.listGovernanceAdvisories.mockResolvedValue({ status: "AVAILABLE", count: 0, advisory_events: [] });
    apiClient.getGovernanceAdvisoryAnalytics.mockResolvedValue(analytics(1));
    apiClient.getCurrentShadowPerformanceSummary.mockResolvedValue(shadowSummary());
    apiClient.getCurrentPromotionReviewReadinessReport.mockResolvedValue(promotionReadinessReport());
    apiClient.getCurrentModelCard.mockResolvedValue(modelCard());
    apiClient.getGovernanceAdvisoryAudit.mockResolvedValue({ status: "AVAILABLE", audit_events: [] });
    apiClient.recordGovernanceAdvisoryAudit.mockResolvedValue(undefined);
  });

  it("loads only analyst workspace data on initial analyst runtime mount", async () => {
    const stableRuntime = runtimeValue();
    const stableProps = runtimeProps();
    const { rerender } = renderRuntime("analyst", {}, stableRuntime, stableProps);

    await waitFor(() => expect(apiClient.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1));
    expect(apiClient.listAlerts).not.toHaveBeenCalled();
    expect(apiClient.listScoredTransactions).not.toHaveBeenCalled();
    expect(apiClient.listSuspiciousTransactions).not.toHaveBeenCalled();

    rerender(runtimeElement("analyst", {}, stableRuntime, stableProps));

    expect(apiClient.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
    expect(apiClient.getFraudCaseWorkQueueSummary).toHaveBeenCalledTimes(1);
  });

  it("mounts only the active runtime while switching workspaces", async () => {
    const { rerender } = renderRuntime("analyst");
    await waitFor(() => expect(apiClient.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1));

    rerender(runtimeElement("fraudTransaction"));
    await waitFor(() => expect(apiClient.listAlerts).toHaveBeenCalledTimes(1));
    expect(apiClient.listFraudCaseWorkQueue).toHaveBeenCalledTimes(1);
    expect(apiClient.listScoredTransactions).not.toHaveBeenCalled();

    rerender(runtimeElement("transactionScoring"));
    await waitFor(() => expect(apiClient.listScoredTransactions).toHaveBeenCalledTimes(1));
    expect(apiClient.listAlerts).toHaveBeenCalledTimes(1);

    rerender(runtimeElement("suspiciousTransactions"));
    await waitFor(() => expect(apiClient.listSuspiciousTransactions).toHaveBeenCalledTimes(1));
    expect(apiClient.getSuspiciousTransaction).not.toHaveBeenCalled();

    rerender(runtimeElement("shadowPerformance"));
    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.getCurrentModelCard).toHaveBeenCalledTimes(1));
  });

  it("keeps governance queue and reports analytics as separate active owners", async () => {
    const { rerender } = renderRuntime("compliance");
    await waitFor(() => expect(apiClient.listGovernanceAdvisories).toHaveBeenCalledTimes(1));
    expect(apiClient.getGovernanceAdvisoryAnalytics).not.toHaveBeenCalled();

    rerender(runtimeElement("reports"));
    await waitFor(() => expect(apiClient.getGovernanceAdvisoryAnalytics).toHaveBeenCalledTimes(1));
    expect(apiClient.listGovernanceAdvisories).toHaveBeenCalledTimes(1);
  });

  it("does not fetch hidden workspace data when authority is missing", async () => {
    renderRuntime("analyst", { canReadFraudCases: false });

    await waitFor(() => expect(apiClient.listFraudCaseWorkQueue).not.toHaveBeenCalled());
    expect(apiClient.getFraudCaseWorkQueueSummary).not.toHaveBeenCalled();
  });

  it("does not fetch shadow performance data when shadow authority is missing", async () => {
    const onResult = vi.fn();

    renderRuntime("shadowPerformance", { canReadShadowPerformance: false }, runtimeValue({ canReadShadowPerformance: false }), {
      ...runtimeProps(),
      onResult
    });

    await waitFor(() => expect(lastRuntimeResult(onResult)).toBeDefined());
    expect(apiClient.getCurrentShadowPerformanceSummary).not.toHaveBeenCalled();
  });

  it("does not fetch promotion readiness data when promotion readiness authority is missing", async () => {
    const onResult = vi.fn();

    renderRuntime("shadowPerformance", { canReadPromotionReadiness: false }, runtimeValue({ canReadPromotionReadiness: false }), {
      ...runtimeProps(),
      onResult
    });

    await waitFor(() => expect(lastRuntimeResult(onResult)).toBeDefined());
    expect(apiClient.getCurrentPromotionReviewReadinessReport).not.toHaveBeenCalled();
  });

  it("does not fetch Model Card data when Model Card authority is missing", async () => {
    renderRuntime("shadowPerformance", { canReadModelCard: false }, runtimeValue({ canReadModelCard: false }));

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    expect(apiClient.getCurrentModelCard).not.toHaveBeenCalled();
  });

  it("shadow performance read alone does not grant promotion readiness read", async () => {
    renderRuntime("shadowPerformance", { canReadPromotionReadiness: false }, runtimeValue({
      canReadShadowPerformance: true,
      canReadPromotionReadiness: false
    }));

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    expect(apiClient.getCurrentPromotionReviewReadinessReport).not.toHaveBeenCalled();
  });

  it("loads promotion readiness only when shared reads are enabled and capability is true", async () => {
    const route = WORKSPACE_ROUTE_REGISTRY.shadowPerformance;
    const Runtime = route.Runtime;
    render(
      <WorkspaceRuntimeContext.Provider value={runtimeValue({ canReadPromotionReadiness: true })}>
        <Runtime route={route} sharedWorkspaceReadsEnabled={false}>
          {(result) => <div>{result.workspaceContent}</div>}
        </Runtime>
      </WorkspaceRuntimeContext.Provider>
    );

    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).not.toHaveBeenCalled());
  });

  it.each([
    ["analyst", "listFraudCaseWorkQueue"],
    ["fraudTransaction", "listAlerts"],
    ["transactionScoring", "listScoredTransactions"],
    ["suspiciousTransactions", "listSuspiciousTransactions"],
    ["compliance", "listGovernanceAdvisories"],
    ["reports", "getGovernanceAdvisoryAnalytics"],
    ["shadowPerformance", "getCurrentShadowPerformanceSummary"]
  ])("surfaces %s runtime API failures without replacing them with fake empty state", async (routeKey, methodName) => {
    apiClient[methodName].mockRejectedValueOnce(new Error(`${routeKey} unavailable`));
    const onResult = vi.fn();

    renderRuntime(routeKey, {}, runtimeValue(), { ...runtimeProps(), onResult });

    await waitFor(() => expect(lastRuntimeResult(onResult)?.error?.message).toBe(
      routeKey === "transactionScoring"
        ? "Scored transactions are temporarily unavailable."
        : routeKey === "fraudTransaction"
          ? "Alerts are temporarily unavailable. Please retry."
          : `${routeKey} unavailable`
    ));
  });

  it("promotion readiness failure does not hide shadow performance state", async () => {
    apiClient.getCurrentPromotionReviewReadinessReport.mockRejectedValueOnce({ status: 503 });

    const onResult = vi.fn();
    const { container } = renderRuntime("shadowPerformance", {}, runtimeValue(), { ...runtimeProps(), onResult });

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container.textContent).toContain("Shadow Performance Summary"));
    expect(container.textContent).toContain("Promotion Review Readiness report is unavailable or invalid");
    expect(lastRuntimeResult(onResult)?.error).toBeNull();
  });

  it("shadow performance failure does not hide promotion readiness state", async () => {
    apiClient.getCurrentShadowPerformanceSummary.mockRejectedValueOnce({ status: 503 });

    const { container } = renderRuntime("shadowPerformance");

    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(container.textContent).toContain("Promotion Review Readiness"));
    expect(container.textContent).toContain("REVIEWABLE");
  });

  it("refresh reloads all governance evidence safely", async () => {
    const onResult = vi.fn();
    renderRuntime("shadowPerformance", {}, runtimeValue(), { ...runtimeProps(), onResult });
    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(apiClient.getCurrentModelCard).toHaveBeenCalledTimes(1));

    lastRuntimeResult(onResult).refreshWorkspace();

    await waitFor(() => expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(apiClient.getCurrentModelCard).toHaveBeenCalledTimes(2));
  });

  it("clears previous diagnostic data when the actor changes on the same client", async () => {
    const previousSummary = Promise.withResolvers();
    const nextSummary = Promise.withResolvers();
    const nextReadiness = Promise.withResolvers();
    apiClient.getCurrentShadowPerformanceSummary
      .mockReturnValueOnce(previousSummary.promise).mockReturnValueOnce(nextSummary.promise);
    apiClient.getCurrentPromotionReviewReadinessReport
      .mockResolvedValueOnce(promotionReadinessReport()).mockReturnValueOnce(nextReadiness.promise);
    const onResult = vi.fn();
    const props = { ...runtimeProps(), onResult };
    const session = { userId: "same-username", actorId: "actor-a", authorities: [] };
    const { rerender } = renderRuntime("shadowPerformance", {}, runtimeValue({ session }), props);
    await screen.findByText("Human review may begin.");
    const signal = apiClient.getCurrentShadowPerformanceSummary.mock.calls[0][0].signal;
    const previousRefresh = lastRuntimeResult(onResult).refreshWorkspace;

    rerender(runtimeElement("shadowPerformance", {}, runtimeValue({ session: { ...session, actorId: "actor-b" } }), props));
    expect(signal.aborted).toBe(true);
    expect(screen.queryByText("Human review may begin.")).not.toBeInTheDocument();
    expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(2);
    expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(2);

    await act(async () => {
      previousRefresh();
      previousSummary.resolve({ state: "invalid-response" });
      nextSummary.resolve(shadowSummary());
      nextReadiness.resolve(promotionReadinessReport());
    });
    expect(screen.getByText("Alert-recommended precision")).toBeInTheDocument();
    expect(screen.getByText("Human review may begin.")).toBeInTheDocument();
    expect(screen.queryByText("Malformed Shadow Performance Summary")).not.toBeInTheDocument();
    expect(apiClient.getCurrentShadowPerformanceSummary).toHaveBeenCalledTimes(2);
    expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(2);
  });

  it("does not introduce promotion readiness write calls", async () => {
    renderRuntime("shadowPerformance");

    await waitFor(() => expect(apiClient.getCurrentPromotionReviewReadinessReport).toHaveBeenCalledTimes(1));
    expect(apiClient.recordGovernanceAdvisoryAudit).not.toHaveBeenCalled();
  });

  it("does not hidden-fetch reports analytics from compliance runtime", async () => {
    renderRuntime("compliance");

    await waitFor(() => expect(apiClient.listGovernanceAdvisories).toHaveBeenCalledTimes(1));
    expect(apiClient.getGovernanceAdvisoryAnalytics).not.toHaveBeenCalled();
  });
});

function renderRuntime(routeKey, runtimeOverrides = {}, runtimeContext = runtimeValue(runtimeOverrides), props = runtimeProps()) {
  return render(runtimeElement(routeKey, runtimeOverrides, runtimeContext, props));
}

function runtimeElement(routeKey, runtimeOverrides = {}, runtimeContext = runtimeValue(runtimeOverrides), props = runtimeProps()) {
  const route = WORKSPACE_ROUTE_REGISTRY[routeKey];
  const Runtime = route.Runtime;
  return (
    <WorkspaceRuntimeContext.Provider value={runtimeContext}>
      <Runtime
        route={route}
        sharedWorkspaceReadsEnabled
        setCounterValue={props.setCounterValue}
        setSessionState={props.setSessionState}
        onOpenAlert={props.onOpenAlert}
        onOpenFraudCase={props.onOpenFraudCase}
      >
        {(result) => {
          props.onResult?.(result);
          return <div>{result.workspaceContent}</div>;
        }}
      </Runtime>
    </WorkspaceRuntimeContext.Provider>
  );
}

function runtimeProps() {
  return {
    setCounterValue: vi.fn(),
    setSessionState: vi.fn(),
    onOpenAlert: vi.fn(),
    onOpenFraudCase: vi.fn(),
    onResult: null
  };
}

function lastRuntimeResult(onResult) {
  return onResult.mock.calls.at(-1)?.[0];
}

function runtimeValue(overrides = {}) {
  return {
    session: { userId: "analyst-1", authorities: [] },
    authProvider: { kind: "demo" },
    apiClient,
    canReadFraudCases: true,
    canReadAlerts: true,
    canReadTransactions: true,
    canReadSuspiciousTransactions: true,
    canReadGovernanceAdvisories: true,
    canReadModelGovernance: true,
    canReadShadowPerformance: true,
    canReadPromotionReadiness: true,
    canReadModelCard: true,
    canWriteGovernanceAudit: false,
    workspaceSessionResetKey: "demo:analyst-1",
    runtimeStatus: "ready",
    ...overrides
  };
}

function suspiciousSlice(content) {
  return {
    content,
    size: content.length,
    hasNext: false,
    nextCursor: null
  };
}

function page(content, overrides = {}) {
  return {
    content,
    totalElements: content.length,
    totalPages: 1,
    page: 0,
    size: 25,
    totalElementsCapped: false,
    ...overrides
  };
}

function workQueueSlice(cases) {
  return {
    cases,
    nextCursor: null,
    hasNext: false,
    size: cases.length,
    sort: "createdAt,desc"
  };
}

function analytics(advisories) {
  return {
    status: "AVAILABLE",
    window: { days: 7 },
    totals: { advisories, reviewed: advisories, open: 0 },
    decision_distribution: {},
    lifecycle_distribution: {},
    reporting_metadata: {
      generated_at: "2026-04-26T12:00:00Z",
      advisory_sample_count: advisories,
      audit_sample_count: 0,
      review_timeliness_sample_count: 0,
      interval_semantics: "UTC_HALF_OPEN",
      display_timezone: "UTC",
      source_freshness: "UNKNOWN",
      freshness_reason_code: "SOURCE_WATERMARK_NOT_REPORTED"
    },
    review_timeliness: { status: "LOW_CONFIDENCE" }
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

function promotionReadinessReport() {
  return {
    reportType: "PROMOTION_REVIEW_READINESS_REPORT_V1",
    reportVersion: "1.0",
    generatedAt: "2026-06-13T03:00:00Z",
    governanceStatus: "DIAGNOSTIC_ONLY",
    readinessStatus: "REVIEWABLE",
    diagnosticOnly: true,
    notPromotionApproval: true,
    notThresholdRecommendation: true,
    notProductionDecisioning: true,
    notPaymentAuthorization: true,
    notAutomaticDecisioning: true,
    notAnalystRecommendation: true,
    inputs: {
      shadowPerformanceSummary: {
        present: true,
        reportType: "SHADOW_PERFORMANCE_SUMMARY_V2",
        summaryVersion: "shadow-performance-summary-v2",
        generatedAt: "2026-06-13T02:00:00Z"
      },
      minimumDiagnosticEvidenceRecords: 1,
      recordsEvaluated: 3
    },
    checkInputs: promotionReadinessCheckInputs(),
    checks: promotionReadinessChecks(),
    reasonCodes: [],
    warnings: [],
    limitations: [
      "DOES_NOT_AUTHORIZE_PAYMENTS",
      "DOES_NOT_CHANGE_SCORING",
      "DOES_NOT_RECOMMEND_THRESHOLDS",
      "HUMAN_REVIEW_START_ONLY",
      "OFFLINE_DIAGNOSTIC_AID_ONLY"
    ],
    banner: "Promotion review readiness is an offline diagnostic aid only. It is not model promotion approval, threshold recommendation, production decisioning approval, payment authorization, automatic approve / decline / block logic, or analyst recommendation logic."
  };
}

function promotionReadinessCheckInputs() {
  return {
    sourceShadowSummaryManifestSha256: "a".repeat(64),
    shadowPerformanceSummary: {
      present: true,
      reportType: "SHADOW_PERFORMANCE_SUMMARY_V2",
      summaryVersion: "shadow-performance-summary-v2",
      generatedAt: "2026-06-13T02:00:00Z",
      sourceEvaluationCardManifestSha256: "b".repeat(64)
    },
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
      evaluationReportType: "FEEDBACK_DATASET_OFFLINE_EVALUATION_V1"
    },
    metricBasis: "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK",
    minimumDiagnosticEvidenceRecords: 1,
    recordsEvaluated: 3,
    metrics: {
      alertRecommendedPrecision: metric(0.8),
      alertRecommendedRecall: metric(0.75),
      falsePositiveRate: metric(0.1),
      falseNegativeRate: metric(0.2)
    }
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

function promotionReadinessChecks() {
  return [
    check("CURRENT_SUMMARY_PRESENT"),
    check("CURRENT_SUMMARY_VERSION_SUPPORTED"),
    check("EVALUATION_CARD_PRESENT"),
    check("EVALUATION_CARD_VERSION_SUPPORTED"),
    check("GOVERNANCE_STATUS_DIAGNOSTIC_ONLY"),
    check("NOT_PRODUCTION_APPROVAL_TRUE"),
    check("NOT_PROMOTION_APPROVAL_TRUE"),
    check("NOT_THRESHOLD_RECOMMENDATION_TRUE"),
    check("NOT_PAYMENT_AUTHORIZATION_TRUE"),
    check("NOT_AUTOMATIC_DECISIONING_TRUE"),
    check("EVALUATION_REPORT_TYPE_SUPPORTED"),
    check("METRIC_BASIS_SUPPORTED"),
    check("MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS", "PASS", "HIGH"),
    check("ALERT_RECOMMENDED_PRECISION_AVAILABLE", "PASS", "MEDIUM"),
    check("ALERT_RECOMMENDED_RECALL_AVAILABLE", "PASS", "MEDIUM"),
    check("FALSE_POSITIVE_RATE_AVAILABLE", "PASS", "MEDIUM"),
    check("FALSE_NEGATIVE_RATE_AVAILABLE", "PASS", "MEDIUM")
  ];
}

function check(name, status = "PASS", severity = "INFO") {
  return { name, status, severity };
}
