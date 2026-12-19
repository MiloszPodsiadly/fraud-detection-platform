import { render, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createAlertsApiClient } from "../api/alertsApi.js";
import { createDemoAuthProvider } from "../auth/authProvider.js";
import {
  dedicatedEngineIntelligenceFixture,
  readSharedEngineIntelligenceFixture
} from "../test-utils/engineIntelligenceBoundaryFixtures.js";
import { EngineIntelligencePanel } from "./EngineIntelligencePanel.jsx";

describe("EngineIntelligencePanel", () => {
  it("rendersLoadingStateWithoutBlockingPage", () => {
    render(
      <>
        <p>Open case</p>
        <EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={() => new Promise(() => {})} />
      </>
    );

    expect(screen.getByText("Open case")).toBeInTheDocument();
    expect(screen.getByText("Loading engine intelligence...")).toBeInTheDocument();
  });

  it("rendersNotProjectedEmptyState", async () => {
    renderPanel({ state: "not-projected", available: false, reason: "NOT_PROJECTED" });

    expect(await screen.findByText("Engine intelligence is not available for this transaction.")).toBeInTheDocument();
    expect(screen.getByText("This may happen for older transactions or periods when diagnostic emission was disabled.")).toBeInTheDocument();
  });

  it.each([
    ["rendersTemporaryUnavailableStateFor503", { state: "unavailable" }],
    ["rendersNetworkErrorSafely", () => Promise.reject(new Error("network raw failure token stacktrace"))],
    ["rendersCorruptedResponseShapeAsSafeUnavailable", { state: "unavailable", rawEvidence: "secret" }]
  ])("%s", async (_name, result) => {
    const getEngineIntelligence = typeof result === "function"
      ? vi.fn().mockImplementation(result)
      : vi.fn().mockResolvedValue(result);
    render(<EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={getEngineIntelligence} />);

    expect(await screen.findByText("Engine intelligence is temporarily unavailable.")).toBeInTheDocument();
    expect(screen.queryByText(/raw failure|token|stacktrace|secret/i)).not.toBeInTheDocument();
  });

  it("renders an unavailable state without engine or model details for an invalid dedicated API response", async () => {
    const dedicatedResponse = dedicatedEngineIntelligenceFixture("txn-1");
    dedicatedResponse.status = "DEGRADED";
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(dedicatedResponse), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    }));
    const apiClient = createAlertsApiClient({ session: null, authProvider: createDemoAuthProvider() });

    render(<EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={apiClient.getEngineIntelligence} />);

    expect(await screen.findByText("Engine intelligence is temporarily unavailable.")).toBeInTheDocument();
    const panel = screen.getByTestId("engine-intelligence-panel");
    expect(panel).not.toHaveTextContent(/velocity\.primary|python-logistic-fraud-model|synthetic-version|NOT_APPLICABLE/);
    expect(within(panel).queryByRole("article")).not.toBeInTheDocument();
  });

  it("rendersUnauthorizedAndNotFoundStates", async () => {
    const { rerender } = renderPanel({ state: "unauthorized" });

    expect(await screen.findByText("Engine intelligence access denied.")).toBeInTheDocument();

    rerender(<EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={vi.fn().mockResolvedValue({ state: "not-found" })} />);

    expect(await screen.findByText("Engine intelligence transaction was not found.")).toBeInTheDocument();
  });

  it("rendersAvailableEngineIntelligence", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(screen.getByText("Diagnostic engine output for this transaction.")).toBeInTheDocument();
    expect(screen.getByText("Diagnostic only. Operational statuses and disagreement are investigation context.")).toBeInTheDocument();
    expect(screen.getByText("Velocity score is a deterministic normalized risk-severity signal. It is not a calibrated fraud probability and must not be interpreted as model confidence.")).toBeInTheDocument();
    expect(screen.getByText("Device Risk is not production-ready: evidence admission is not independently authenticated, and score calibration is unavailable. History coverage is not fraud confidence. It does not change Rules/ML decisions.")).toBeInTheDocument();
    expect(screen.getByText("Rules")).toBeInTheDocument();
    expect(panelText()).toContain("rules.primary / RULES");
    expect(screen.getAllByText("HIGH_VELOCITY").length).toBeGreaterThan(0);
  });

  it.each([
    ["dedicated_read_model_full_response.json", "txn-full", "Not evaluated. No risk or score is reported.", "Engine timed out"],
    ["dedicated_read_model_fallback_response.json", "txn-fallback", "Fallback result used", "ML_MODEL_UNAVAILABLE"]
  ])("renders Java-serialized dedicated response %s", async (fixtureName, transactionId, expectedCopy, expectedDiagnostic) => {
    const response = readSharedEngineIntelligenceFixture(fixtureName);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify(response), {
      status: 200,
      headers: { "Content-Type": "application/json" }
    }));
    const apiClient = createAlertsApiClient({ session: null, authProvider: createDemoAuthProvider() });

    render(<EngineIntelligencePanel transactionId={transactionId} getEngineIntelligence={apiClient.getEngineIntelligence} />);

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(await within(panel).findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(panel).toHaveTextContent(expectedCopy);
    expect(panel).toHaveTextContent(expectedDiagnostic);
  });

  it("renders the shared canonical six-engine golden fixture", async () => {
    renderPanel(goldenPanelResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(screen.getByText("Rules")).toBeInTheDocument();
    expect(screen.getByText("ML model")).toBeInTheDocument();
    expect(screen.getByText("Velocity")).toBeInTheDocument();
    expect(panelText()).toContain("velocity.primary / VELOCITY");
    expect(screen.getAllByText("Not evaluated. No risk or score is reported.").length).toBeGreaterThan(0);
  });

  it("renders both canonical candidate slots as uncalibrated diagnostic content", async () => {
    renderPanel(candidateDiagnosticPanelResult());

    const panel = await screen.findByTestId("engine-intelligence-panel");
    for (const [label, engineId] of [
      ["Merchant diagnostic", "merchant.primary"],
      ["Graph diagnostic", "graph.primary"]
    ]) {
      const candidateCard = within(panel).getByText(label).closest("article");
      expect(candidateCard).toHaveTextContent(engineId);
      expect(within(candidateCard).getByText("Diagnostic-only candidate. No calibrated risk or score is reported.")).toBeInTheDocument();
      expect(within(candidateCard).getByText("UNAVAILABLE")).toBeInTheDocument();
      expect(within(candidateCard).queryByText("Risk level")).not.toBeInTheDocument();
      expect(candidateCard?.textContent ?? "").not.toMatch(/\bLOW\b|\bMEDIUM\b|\bHIGH\b|\bCRITICAL\b/);
    }
    expect(panel).toHaveTextContent("velocity.primary");
    expect(panel).toHaveTextContent("device.primary");
    expect(panel).toHaveTextContent("Not evaluated. No risk or score is reported.");
  });

  it("rendersFeedbackControlsBelowEngineIntelligencePanelWhenSubmitClientIsProvided", async () => {
    render(
      <EngineIntelligencePanel
        transactionId="txn-1"
        getEngineIntelligence={vi.fn().mockResolvedValue(availableResult())}
        submitEngineIntelligenceFeedback={vi.fn().mockResolvedValue({ state: "saved" })}
        canSubmitFeedback
      />
    );

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(within(panel).getByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(await within(panel).findByRole("heading", { name: "Was this engine intelligence useful?" })).toBeInTheDocument();
    expect(within(panel).getByRole("button", { name: "Submit feedback" })).toBeDisabled();
  });

  it("rendersFeedbackControlsForNotProjectedStateWhenSubmitClientIsProvided", async () => {
    render(
      <EngineIntelligencePanel
        transactionId="txn-1"
        getEngineIntelligence={vi.fn().mockResolvedValue({ state: "not-projected", available: false, reason: "NOT_PROJECTED" })}
        submitEngineIntelligenceFeedback={vi.fn().mockResolvedValue({ state: "saved" })}
        canSubmitFeedback
      />
    );

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(within(panel).getByText("Engine intelligence is not available for this transaction.")).toBeInTheDocument();
    expect(within(panel).getByRole("heading", { name: "Was this engine intelligence useful?" })).toBeInTheDocument();
  });

  it.each([
    ["unavailable", { state: "unavailable" }],
    ["unauthorized", { state: "unauthorized" }],
    ["not-found", { state: "not-found" }]
  ])("doesNotRenderFeedbackControlsFor%sState", async (_state, result) => {
    render(
      <EngineIntelligencePanel
        transactionId="txn-1"
        getEngineIntelligence={vi.fn().mockResolvedValue(result)}
        submitEngineIntelligenceFeedback={vi.fn().mockResolvedValue({ state: "saved" })}
        canSubmitFeedback
      />
    );

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(within(panel).queryByRole("heading", { name: "Was this engine intelligence useful?" })).not.toBeInTheDocument();
    expect(within(panel).queryByRole("button", { name: "Submit feedback" })).not.toBeInTheDocument();
  });

  it("rendersDiagnosticOnlyDisclaimer", async () => {
    renderPanel(availableResult());

    expect(await screen.findByText("Diagnostic only. Operational statuses and disagreement are investigation context.")).toBeInTheDocument();
  });

  it("disclaimerDoesNotUseDecisioningActionLanguage", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(panelText()).not.toMatch(/recommended action|final result|decision source|approve|decline|block/i);
    expect(panelText()).not.toMatch(/95% probability/i);
  });

  it("rendersComparisonSection", async () => {
    renderPanel(availableResult());

    const comparison = await screen.findByRole("heading", { name: "Diagnostic comparison" });
    const section = comparison.closest("section");
    expect(within(section).getByText("Rules vs ML agreement")).toBeInTheDocument();
    expect(within(section).getByText("DISAGREEMENT")).toBeInTheDocument();
    expect(within(section).getByText("Risk mismatch")).toBeInTheDocument();
    expect(within(section).getByText("MATERIAL_RISK_MISMATCH")).toBeInTheDocument();
    expect(within(section).getByText("Score delta")).toBeInTheDocument();
    expect(within(section).getByText("LARGE")).toBeInTheDocument();
  });

  it("rendersEngineResultsBoundedly", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine results" })).toBeInTheDocument();
    expect(screen.getByText("Rules")).toBeInTheDocument();
    expect(panelText()).toContain("rules.primary / RULES");
    expect(screen.getAllByText("Engine result available").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Score bucket").length).toBeGreaterThan(0);
    expect(screen.getAllByText("HIGH").length).toBeGreaterThan(0);
  });

  it("rendersDiagnosticSignalsBoundedly", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Diagnostic signals" })).toBeInTheDocument();
    expect(screen.getByText("FRAUD_SIGNAL")).toBeInTheDocument();
    expect(screen.getByText("OPERATIONAL_SIGNAL")).toBeInTheDocument();
  });

  it("rendersWarningsBoundedly", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Warnings" })).toBeInTheDocument();
    expect(screen.getByText("EVIDENCE_UNSAFE_DROPPED")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("rendersTimeoutAsOperationalStatus", async () => {
    renderPanel(availableResult({ engineStatus: "TIMEOUT", engineRiskLevel: "", engineScoreBucket: "UNAVAILABLE" }));

    expect(await screen.findByText("Engine timed out")).toBeInTheDocument();
  });

  it("rendersUnavailableAsOperationalStatus", async () => {
    renderPanel(availableResult({ engineStatus: "UNAVAILABLE", engineRiskLevel: "", engineScoreBucket: "UNAVAILABLE" }));

    expect((await screen.findAllByText("Engine result unavailable")).length).toBeGreaterThan(0);
  });

  it("rendersDegradedAsOperationalStatus", async () => {
    renderPanel(availableResult({ engineStatus: "DEGRADED", engineRiskLevel: "", engineScoreBucket: "UNAVAILABLE" }));

    expect(await screen.findByText("Engine result degraded")).toBeInTheDocument();
  });

  it("doesNotRenderSafeTransactionForOperationalFailure", async () => {
    renderPanel(availableResult({ engineStatus: "UNAVAILABLE", engineRiskLevel: "", engineScoreBucket: "UNAVAILABLE" }));

    expect((await screen.findAllByText("Engine result unavailable")).length).toBeGreaterThan(0);
    expect(panelText()).not.toMatch(/LOW risk|\bsafe\b|no fraud|less severe|not suspicious|low risk because ML unavailable/i);
  });

  it("rendersDiagnosticDisagreementAsDiagnosticOnly", async () => {
    renderPanel(availableResult());

    expect(await screen.findByText("DISAGREEMENT")).toBeInTheDocument();
    expect(panelText()).not.toMatch(/decline recommendation|approve signal|platform verdict/i);
  });

  it("rendersOperationalSignalWithoutFraudSeverity", async () => {
    renderPanel(availableResult());

    const operationalSignal = await screen.findByText("OPERATIONAL_SIGNAL");
    const card = operationalSignal.closest("article");
    expect(within(card).getByText("Engine result unavailable")).toBeInTheDocument();
    expect(within(card).queryByText("Risk level")).not.toBeInTheDocument();
  });

  it("operationalSignalUsesSignalCategory", async () => {
    renderPanel(availableResult());

    const operationalSignal = await screen.findByText("OPERATIONAL_SIGNAL");
    expect(operationalSignal.closest("article")).toHaveTextContent("Engine result unavailable");
  });

  it.each([
    ["doesNotRenderUnknownFields", "unknownInternalField"],
    ["doesNotRenderRawJson", "{\"available\":true"],
    ["doesNotRenderRawEvidence", "rawEvidence"],
    ["doesNotRenderRawContribution", "rawContribution"],
    ["doesNotRenderFeatureVector", "featureVector"],
    ["doesNotRenderEndpointTokenSecretStacktrace", "token-secret"],
    ["doesNotRenderMongoMetadata", "_id"],
    ["doesNotRenderInternalProjectionClassNames", "EngineIntelligenceProjection"],
    ["doesNotRenderRawErrorResponseBody", "raw error response body"],
    ["doesNotRenderRawDebugPayload", "rawPayload"]
  ])("%s", async (_name, forbidden) => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(panelText()).not.toContain(forbidden);
  });

  it.each([
    ["doesNotRenderFinalDecision", /finalDecision|Final decision/i],
    ["doesNotRenderRecommendedAction", /recommendedAction|Recommended action/i],
    ["doesNotRenderApproveDeclineBlock", /\bApprove\b|\bDecline\b|\bBlock\b/],
    ["doesNotRenderPaymentAuthorization", /paymentAuthorization|Payment decision/i],
    ["doesNotRenderWinningEngine", /winningEngine|Winning engine/i],
    ["doesNotRenderPlatformRiskScore", /platformRiskScore|Platform risk score/i],
    ["doesNotRenderPlatformVerdict", /Platform verdict/i],
    ["doesNotRenderFraudConfirmed", /Fraud confirmed/i],
    ["doesNotRenderSafeTransaction", /Safe transaction/i]
  ])("%s", async (_name, forbidden) => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(panelText()).not.toMatch(forbidden);
  });

  it("doesNotRenderActionButtons", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(within(screen.getByTestId("engine-intelligence-panel")).queryByRole("button")).not.toBeInTheDocument();
  });

  it("doesNotRenderFeedbackForm", async () => {
    renderPanel(availableResult());

    expect(await screen.findByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(within(screen.getByTestId("engine-intelligence-panel")).queryByRole("form")).not.toBeInTheDocument();
    expect(panelText()).not.toMatch(/feedback submit|analyst action submit/i);
  });

  it("engineIntelligencePanelHasAccessibleHeading", async () => {
    renderPanel(availableResult());

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(within(panel).getByRole("heading", { name: "Engine intelligence" })).toBeInTheDocument();
    expect(panel).toHaveAttribute("aria-labelledby");
  });

  it("statusLabelsAreTextualNotColorOnly", async () => {
    renderPanel(availableResult());

    expect((await screen.findAllByText("Status")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("Engine result available").length).toBeGreaterThan(0);
  });

  it.each([
    ["availableStateWithoutComparisonRendersUnavailable", { ...availableResult(), comparison: null }],
    ["availableStateWithMissingEnginesArrayRendersUnavailable", omitAvailableField("engines")],
    ["availableStateWithMissingDiagnosticSignalsArrayRendersUnavailable", omitAvailableField("diagnosticSignals")],
    ["availableStateWithMissingWarningsArrayRendersUnavailable", omitAvailableField("warnings")],
    ["unknownPanelStateRendersUnavailable", { state: "unexpected" }]
  ])("%s", async (_name, result) => {
    renderPanel(result);

    expect(await screen.findByText("Engine intelligence is temporarily unavailable.")).toBeInTheDocument();
    expect(panelText()).not.toContain("rawEvidence");
  });

  it("malformedAvailableStateDoesNotThrowRuntimeException", async () => {
    renderPanel({ state: "available", comparison: {}, rawEvidence: "rawEvidence" });

    expect(await screen.findByText("Engine intelligence is temporarily unavailable.")).toBeInTheDocument();
  });

  it("loadingStateIsAccessible", () => {
    render(<EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={() => new Promise(() => {})} />);

    expect(screen.getByText("Loading engine intelligence...").closest("[aria-live='polite']")).toBeInTheDocument();
  });

  it("errorStateIsAccessible", async () => {
    renderPanel({ state: "unavailable" });

    expect((await screen.findByText("Engine intelligence is temporarily unavailable.")).closest("[role='status']")).toBeInTheDocument();
  });

  it("emptyStateIsAccessible", async () => {
    renderPanel({ state: "not-projected" });

    expect((await screen.findByText("Engine intelligence is not available for this transaction.")).closest("[role='status']")).toBeInTheDocument();
  });

  it("panelIsKeyboardFriendly", async () => {
    renderPanel(availableResult());

    const panel = await screen.findByTestId("engine-intelligence-panel");
    expect(panel.querySelector("button")).toBeNull();
    expect(panel.querySelector("input")).toBeNull();
  });
});

function renderPanel(result) {
  const getEngineIntelligence = vi.fn().mockResolvedValue(result);
  return render(<EngineIntelligencePanel transactionId="txn-1" getEngineIntelligence={getEngineIntelligence} />);
}

function availableResult({ engineStatus = "AVAILABLE", engineRiskLevel = "HIGH", engineScoreBucket = "HIGH" } = {}) {
  return {
    state: "available",
    available: true,
    transactionId: "txn-1",
    comparison: {
      comparisonType: "RULES_VS_ML",
      comparedEngineIds: ["rules.primary", "ml.python.primary"],
      agreementStatus: "DISAGREEMENT",
      riskMismatchStatus: "MATERIAL_RISK_MISMATCH",
      scoreDeltaBucket: "LARGE"
    },
    engines: [{
      engineId: "rules.primary",
      engineType: "RULES",
      status: engineStatus,
      scoreBucket: engineScoreBucket,
      riskLevel: engineRiskLevel,
      reasonCodes: ["HIGH_VELOCITY"],
      rawEvidence: "rawEvidence"
    }],
    diagnosticSignals: [{
      signalCategory: "FRAUD_SIGNAL",
      engineStatus: "AVAILABLE",
      scoreBucket: "HIGH",
      riskLevel: "HIGH",
      reasonCodes: ["HIGH_VELOCITY"]
    }, {
      signalCategory: "OPERATIONAL_SIGNAL",
      engineStatus: "UNAVAILABLE",
      scoreBucket: "UNAVAILABLE",
      reasonCodes: ["MODEL_TIMEOUT"]
    }],
    warnings: [{
      warningCode: "EVIDENCE_UNSAFE_DROPPED",
      count: 1,
      rawPayload: "rawPayload"
    }]
  };
}

function goldenPanelResult() {
  const golden = JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_canonical_six_engine_golden.json"
  ), "utf8"));
  return {
    state: "available",
    available: true,
    transactionId: "txn-golden",
    ...golden,
    diagnosticSignals: golden.diagnosticSignals.map((signal) => ({
      ...signal,
      reasonCodes: [signal.reasonCode]
    }))
  };
}

function candidateDiagnosticPanelResult() {
  const summary = JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_candidate_diagnostics_golden.json"
  ), "utf8"));
  return {
    state: "available",
    available: true,
    transactionId: "txn-1",
    ...summary,
    engines: summary.engines.map((engine) => ({ ...engine, riskLevel: engine.riskLevel ?? "" })),
    diagnosticSignals: summary.diagnosticSignals.map((signal) => ({
      ...signal,
      riskLevel: signal.riskLevel ?? "",
      reasonCodes: [signal.reasonCode]
    }))
  };
}

function omitAvailableField(fieldName) {
  const result = availableResult();
  delete result[fieldName];
  return result;
}

function panelText() {
  return screen.getByTestId("engine-intelligence-panel").textContent;
}
