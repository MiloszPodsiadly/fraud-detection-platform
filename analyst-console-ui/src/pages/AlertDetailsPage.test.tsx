import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { normalizeSession } from "../auth/session.js";
import { WORKSPACE_DETAIL_RUNTIME_STATE } from "../workspace/workspaceRuntimeStates.js";
import { AlertDetailsPage } from "./AlertDetailsPage.jsx";

describe("AlertDetailsPage", () => {
  it("organizes alert data into investigation sections without changing decision ownership", async () => {
    const alertId = "alert-with-a-long-identifier-1234567890";
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue({
        ...alertDetails(alertId, "High amount activity"),
        fraudScore: 0,
        reasonCodes: ["HIGH_AMOUNT_ACTIVITY"],
        merchantInfo: { merchantName: "Example Merchant", merchantId: "merchant-123", merchantCategoryCode: "5411" }
      }),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };
    render(page({ alertId, apiClient }));

    expect(await screen.findByRole("navigation", { name: "Alert investigation sections" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Overview" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Risk explanation" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Transaction context" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Evidence" })).toBeInTheDocument();
    expect(screen.getByText("An alert is an investigation signal. It does not confirm fraud or make a payment decision.")).toBeInTheDocument();
    expect(screen.getByText("HIGH_AMOUNT_ACTIVITY")).toBeInTheDocument();
    expect(screen.getAllByText(alertId).length).toBeGreaterThan(0);
    expect(screen.getByText("0.00", { selector: ".metricCard strong" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute("href", "#alert-review");
    expect(screen.getByRole("complementary", { name: "Alert decision actions" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Analyst decision" })).toBeInTheDocument();
  });

  it("renders the recorded Rules vs ML shadow evidence without inferring disagreement from risk levels", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue({
        ...alertDetails("alert-shadow", "Shadow comparison alert"),
        scoreDetails: shadowScoreDetails()
      }),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-shadow"))
    };
    render(page({ alertId: "alert-shadow", apiClient }));

    const comparison = await screen.findByRole("region", { name: "Rules vs ML" });
    expect(within(comparison).getByText("0.8678")).toBeInTheDocument();
    expect(within(comparison).getByText("0.0722")).toBeInTheDocument();
    expect(within(comparison).getByText("+0.7956")).toBeInTheDocument();
    expect(within(comparison).getAllByText("Rules engine").length).toBeGreaterThan(0);
    expect(within(comparison).getByText("No")).toBeInTheDocument();
    expect(within(comparison).getByText("Yes")).toBeInTheDocument();
    expect(within(comparison).getByRole("meter", { name: "Rules engine recorded score" })).toHaveAttribute("aria-valuenow", "0.8678");
    expect(within(comparison).getByRole("meter", { name: "ML model: risk-model recorded score" })).toHaveAttribute("aria-valuenow", "0.0722");
    expect(screen.queryByLabelText("Score details raw JSON")).not.toBeInTheDocument();

    fireEvent.click(screen.getByText(/Technical evidence.*Score details/));
    expect(await screen.findByLabelText("Score details raw JSON")).toHaveTextContent('"decisionDisagreement": false');
  });

  it("keeps read-only alert review full-width while preserving the decision permission notice", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue({
        ...alertDetails("alert-read-only", "Read-only investigation"),
        scoreDetails: shadowScoreDetails()
      }),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-read-only"))
    };
    render(page({ alertId: "alert-read-only", apiClient, sessionValue: readOnlySession() }));

    await screen.findByText("Read-only investigation");
    expect(document.querySelector(".investigationLayout")).toHaveAttribute("data-layout", "full-width");
    expect(screen.getByRole("link", { name: "Review" })).toHaveAttribute("href", "#alert-review");
    expect(screen.getByText("Insufficient permission")).toBeInTheDocument();
    expect(screen.getByText("This action requires submit analyst decision in the active analyst session.")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Review access" }).closest("section")).toHaveAttribute("id", "alert-review");
    expect(screen.getByRole("heading", { name: "Review access" }).closest(".detailsMain")).toBeInTheDocument();
    expect(screen.queryByRole("complementary", { name: "Alert decision actions" })).not.toBeInTheDocument();
    expect(await screen.findByRole("meter", { name: "Rules engine recorded score" })).toHaveAttribute("aria-valuenow", "0.8678");
  });

  it("keeps the opsadmin decision capability available in the actionable rail", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-opsadmin", "Opsadmin review")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-opsadmin")),
      submitAnalystDecision: vi.fn().mockResolvedValue({ resultingStatus: "RESOLVED" })
    };
    const opsadminSession = normalizeSession({ userId: "opsadmin", roles: ["FRAUD_OPS_ADMIN"] });
    expect(opsadminSession.authorities).toContain("alert:read");
    expect(opsadminSession.authorities).toContain("alert:decision:submit");
    render(page({ alertId: "alert-opsadmin", apiClient, sessionValue: opsadminSession }));

    await screen.findByText("Opsadmin review");
    expect(document.querySelector(".investigationLayout")).toHaveAttribute("data-layout", "decision-rail");
    expect(screen.getByRole("button", { name: "Submit decision" })).toBeInTheDocument();
  });

  it("ignores stale alert detail response after alertId changes", async () => {
    const firstAlert = deferred();
    const secondAlert = deferred();
    const apiClient = {
      getAlert: vi.fn()
        .mockReturnValueOnce(firstAlert.promise)
        .mockReturnValueOnce(secondAlert.promise),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };
    const { rerender } = render(page({ alertId: "alert-old", apiClient }));
    await waitFor(() => expect(apiClient.getAlert).toHaveBeenCalledWith("alert-old", expect.objectContaining({ signal: expect.any(AbortSignal) })));

    rerender(page({ alertId: "alert-new", apiClient }));
    await waitFor(() => expect(apiClient.getAlert).toHaveBeenCalledWith("alert-new", expect.objectContaining({ signal: expect.any(AbortSignal) })));
    secondAlert.resolve(alertDetails("alert-new", "New alert reason"));
    await screen.findByText("New alert reason");
    firstAlert.resolve(alertDetails("alert-old", "Old alert reason"));

    await waitFor(() => expect(screen.queryByText("Old alert reason")).not.toBeInTheDocument());
    expect(screen.getByText("New alert reason")).toBeInTheDocument();
  });

  it("ignores stale assistant summary response after alertId changes", async () => {
    const firstSummary = deferred();
    const secondSummary = deferred();
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-old", "Old alert reason"))
        .mockResolvedValueOnce(alertDetails("alert-new", "New alert reason")),
      getAssistantSummary: vi.fn()
        .mockReturnValueOnce(firstSummary.promise)
        .mockReturnValueOnce(secondSummary.promise)
    };
    const { rerender } = render(page({ alertId: "alert-old", apiClient }));
    await screen.findByText("Old alert reason");

    rerender(page({ alertId: "alert-new", apiClient }));
    await screen.findByText("New alert reason");
    secondSummary.resolve(summary("new summary"));
    await screen.findByText("new summary");
    firstSummary.resolve(summary("old summary"));

    await waitFor(() => expect(screen.queryByText("old summary")).not.toBeInTheDocument());
    expect(screen.getByText("new summary")).toBeInTheDocument();
  });

  it("does not show an error for aborted alert detail request", async () => {
    const apiClient = {
      getAlert: vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError")),
      getAssistantSummary: vi.fn()
    };
    render(page({ alertId: "alert-1", apiClient }));

    await waitFor(() => expect(screen.queryByRole("heading", { name: "Unable to load data" })).not.toBeInTheDocument());
    expect(apiClient.getAssistantSummary).not.toHaveBeenCalled();
  });

  it("refetches with a new apiClient and ignores the old client response", async () => {
    const firstAlert = deferred();
    const apiClientA = {
      getAlert: vi.fn().mockReturnValue(firstAlert.promise),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-a"))
    };
    const apiClientB = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Client B reason")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-b"))
    };
    const { rerender } = render(page({ alertId: "alert-1", apiClient: apiClientA }));
    await waitFor(() => expect(apiClientA.getAlert).toHaveBeenCalledTimes(1));

    rerender(page({ alertId: "alert-1", apiClient: apiClientB }));
    await waitFor(() => expect(apiClientB.getAlert).toHaveBeenCalledTimes(1));
    expect(await screen.findByText("Client B reason")).toBeInTheDocument();
    firstAlert.resolve(alertDetails("alert-1", "Client A reason"));

    await waitFor(() => expect(screen.queryByText("Client A reason")).not.toBeInTheDocument());
  });

  it("aborts in-flight detail requests on unmount", async () => {
    const pendingAlert = deferred();
    const apiClient = {
      getAlert: vi.fn().mockReturnValue(pendingAlert.promise),
      getAssistantSummary: vi.fn()
    };
    const { unmount } = render(page({ alertId: "alert-1", apiClient }));
    await waitFor(() => expect(apiClient.getAlert).toHaveBeenCalledTimes(1));
    const signal = apiClient.getAlert.mock.calls[0][1].signal;

    unmount();

    expect(signal.aborted).toBe(true);
  });

  it("calls the dashboard callback only after a current decision refresh loads", async () => {
    const onDecisionSubmitted = vi.fn();
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-1", "Open alert"))
        .mockResolvedValueOnce(alertDetails("alert-1", "Refreshed alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current")),
      submitAnalystDecision: vi.fn().mockResolvedValue({ resultingStatus: "RESOLVED" })
    };
    render(page({ alertId: "alert-1", apiClient, onDecisionSubmitted }));
    await screen.findByText("Open alert");

    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Reviewed manually" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit decision" }));

    expect(await screen.findByText("Refreshed alert")).toBeInTheDocument();
    expect(onDecisionSubmitted).toHaveBeenCalledTimes(1);
  });

  it("does not call the dashboard callback when the post-decision refresh fails", async () => {
    const onDecisionSubmitted = vi.fn();
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-1", "Open alert"))
        .mockRejectedValueOnce(new Error("refresh failed")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current")),
      submitAnalystDecision: vi.fn().mockResolvedValue({ resultingStatus: "RESOLVED" })
    };
    render(page({ alertId: "alert-1", apiClient, onDecisionSubmitted }));
    await screen.findByText("Open alert");

    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Reviewed manually" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit decision" }));

    expect(await screen.findByText(/Refresh alert detail successfully before submitting a decision/)).toBeInTheDocument();
    expect(screen.getByText("Decision saved. Dashboard refresh failed; retry refresh.")).toBeInTheDocument();
    expect(onDecisionSubmitted).not.toHaveBeenCalled();
  });

  it("locks decision submission while showing stale alert detail and re-enables after retry", async () => {
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-1", "Open alert"))
        .mockRejectedValueOnce(new Error("refresh failed"))
        .mockResolvedValueOnce(alertDetails("alert-1", "Recovered alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current")),
      submitAnalystDecision: vi.fn().mockResolvedValue({ resultingStatus: "RESOLVED" })
    };
    render(page({ alertId: "alert-1", apiClient }));
    await screen.findByText("Open alert");

    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Reviewed manually" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit decision" }));

    expect(await screen.findByText(/Refresh alert detail successfully before submitting a decision/)).toBeInTheDocument();
    expect(screen.getByText("Decision action unavailable: refresh required")).toBeInTheDocument();
    expect(screen.getByText("Refresh alert details successfully before submitting a decision.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit decision" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Submit decision" }));
    expect(apiClient.submitAnalystDecision).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByRole("button", { name: /Retry alert alert-1 detail/ }));
    expect(await screen.findByText("Recovered alert")).toBeInTheDocument();
    expect(screen.getByText("Decision action available")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Submit decision" })).toBeEnabled();
  });

  it("shows permission notice instead of stale decision controls when submit authority is missing", async () => {
    const apiClientA = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Open alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };
    const apiClientB = {
      getAlert: vi.fn().mockRejectedValue(new Error("refresh failed")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };
    const { rerender } = render(page({ alertId: "alert-1", apiClient: apiClientA, sessionValue: readOnlySession() }));
    await screen.findByText("Open alert");

    rerender(page({ alertId: "alert-1", apiClient: apiClientB, sessionValue: readOnlySession() }));

    expect(await screen.findByText(/Refresh alert detail successfully before submitting a decision/)).toBeInTheDocument();
    expect(screen.getByText("Insufficient permission")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Submit decision" })).not.toBeInTheDocument();
  });

  it("does not call the dashboard callback when a post-decision refresh becomes stale", async () => {
    const refresh = deferred();
    const onDecisionSubmitted = vi.fn();
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-old", "Old alert"))
        .mockReturnValueOnce(refresh.promise)
        .mockResolvedValueOnce(alertDetails("alert-new", "New alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current")),
      submitAnalystDecision: vi.fn().mockResolvedValue({ resultingStatus: "RESOLVED" })
    };
    const { rerender } = render(page({ alertId: "alert-old", apiClient, onDecisionSubmitted }));
    await screen.findByText("Old alert");

    fireEvent.change(screen.getByLabelText("Reason"), { target: { value: "Reviewed manually" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit decision" }));
    await waitFor(() => expect(apiClient.getAlert).toHaveBeenCalledTimes(2));
    rerender(page({ alertId: "alert-new", apiClient, onDecisionSubmitted }));
    await screen.findByText("New alert");
    refresh.resolve(alertDetails("alert-old", "Stale refreshed alert"));

    await waitFor(() => expect(screen.queryByText("Stale refreshed alert")).not.toBeInTheDocument());
    expect(onDecisionSubmitted).not.toHaveBeenCalled();
  });

  it("clears old assistant summary while loading a different alert", async () => {
    const nextAlert = deferred();
    const apiClient = {
      getAlert: vi.fn()
        .mockResolvedValueOnce(alertDetails("alert-old", "Old alert"))
        .mockReturnValueOnce(nextAlert.promise),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("old summary"))
    };
    const { rerender } = render(page({ alertId: "alert-old", apiClient }));
    await screen.findByText("old summary");

    rerender(page({ alertId: "alert-new", apiClient }));

    await waitFor(() => expect(screen.queryByText("old summary")).not.toBeInTheDocument());
  });

  it("does not render assistant summary from a stale apiClient context", async () => {
    const staleSummary = deferred();
    const apiClientA = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Client A alert")),
      getAssistantSummary: vi.fn().mockReturnValue(staleSummary.promise)
    };
    const apiClientB = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Client B alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("current summary"))
    };
    const { rerender } = render(page({ alertId: "alert-1", apiClient: apiClientA }));
    await screen.findByText("Client A alert");

    rerender(page({ alertId: "alert-1", apiClient: apiClientB }));
    await screen.findByText("Client B alert");
    staleSummary.resolve(summary("stale summary"));

    await waitFor(() => expect(screen.queryByText("stale summary")).not.toBeInTheDocument());
    expect(screen.getByText("current summary")).toBeInTheDocument();
  });

  it("does not show an error for aborted assistant summary request", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Open alert")),
      getAssistantSummary: vi.fn().mockRejectedValue(new DOMException("aborted", "AbortError"))
    };
    render(page({ alertId: "alert-1", apiClient }));

    await screen.findByText("Open alert");

    await waitFor(() => expect(screen.queryByText("AbortError")).not.toBeInTheDocument());
    expect(screen.queryByText("aborted")).not.toBeInTheDocument();
  });

  it("marks missing alert queue owner as runtime-not-ready instead of fake empty summary", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Open alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };

    render(page({
      alertId: "alert-1",
      apiClient,
      alertSummaryRuntimeState: WORKSPACE_DETAIL_RUNTIME_STATE.NOT_MOUNTED
    }));

    await screen.findByText("Open alert");
    expect(screen.getByText(/Alert queue summary is not mounted/)).toBeInTheDocument();
  });

  it("treats unknown alert queue runtime state as not mounted", async () => {
    const apiClient = {
      getAlert: vi.fn().mockResolvedValue(alertDetails("alert-1", "Open alert")),
      getAssistantSummary: vi.fn().mockResolvedValue(summary("summary-current"))
    };

    render(page({ alertId: "alert-1", apiClient, alertSummaryRuntimeState: "notMounted" }));

    await screen.findByText("Open alert");
    expect(screen.getByText(/Alert queue summary is not mounted/)).toBeInTheDocument();
  });

  it("AlertDetailsPageDoesNotAcceptReadOnlyContextTest", () => {
    expect(pageSource()).not.toContain("readOnlyContext");
  });

  it("AlertDetailsPageDoesNotAcceptSourceSuspiciousTransactionTest", () => {
    expect(pageSource()).not.toContain("sourceSuspiciousTransaction");
  });

  it("AlertDetailsPageDoesNotContainReadOnlyAlertContextBannerTest", () => {
    expect(pageSource()).not.toContain("ReadOnlyAlertContextBanner");
  });

  it("AlertDetailsPageDoesNotContainLinkedAlertContextMismatchTest", () => {
    const source = pageSource();
    expect(source).not.toContain("linkedAlertContextMismatch");
    expect(source).not.toContain("linkedAlertContextMatches");
  });

  it("AlertDetailsPageDoesNotContainReadOnlyBridgeCopyTest", () => {
    const source = pageSource();
    expect(source).not.toContain("Alert detail is investigation context");
    expect(source).not.toContain("Not confirmed fraud");
    expect(source).not.toContain("Not an analyst decision");
    expect(source).not.toContain("Not a final outcome");
    expect(source).not.toContain("Not a case lifecycle action");
  });
});

function page({
  alertId,
  apiClient,
  onDecisionSubmitted = vi.fn(),
  sessionValue = session(),
  alertSummaryRuntimeState = WORKSPACE_DETAIL_RUNTIME_STATE.AVAILABLE
}) {
  return (
    <AlertDetailsPage
      alertId={alertId}
      alertSummary={null}
      alertSummaryRuntimeState={alertSummaryRuntimeState}
      session={sessionValue}
      apiClient={apiClient}
      onBack={vi.fn()}
      onDecisionSubmitted={onDecisionSubmitted}
    />
  );
}

function session() {
  return {
    userId: "analyst-1",
    roles: ["ANALYST"],
    authorities: ["alert:read", "assistant-summary:read", "alert:decision:submit"]
  };
}

function readOnlySession() {
  return {
    userId: "readonly-1",
    roles: ["READ_ONLY_ANALYST"],
    authorities: ["alert:read", "assistant-summary:read"]
  };
}

function alertDetails(alertId, alertReason) {
  return {
    alertId,
    alertReason,
    createdAt: "2026-05-14T10:00:00Z",
    alertTimestamp: "2026-05-14T10:00:00Z",
    correlationId: "corr-1",
    riskLevel: "HIGH",
    fraudScore: 0.91,
    alertStatus: "OPEN",
    customerId: "customer-1",
    transactionId: "txn-1",
    reasonCodes: [],
    featureSnapshot: {},
    scoreDetails: {}
  };
}

function shadowScoreDetails() {
  return {
    rulesInputVersion: "v2",
    baseScore: 0.2,
    finalScore: 0.8678,
    riskLevel: "HIGH",
    mlDiagnostics: {
      modelMonitoring: {
        mode: "SHADOW",
        modelAvailable: true,
        modelName: "risk-model",
        modelVersion: "2026.12",
        finalDecisionSource: "RULE_BASED",
        ruleBasedScore: 0.8678,
        ruleBasedRiskLevel: "HIGH",
        ruleBasedScoreBucket: "0.75-0.90",
        mlScore: 0.0722,
        mlRiskLevel: "LOW",
        mlScoreBucket: "0.00-0.25",
        scoreDelta: 0.7956,
        absoluteScoreDelta: 0.7956,
        decisionDisagreement: false,
        riskLevelMismatch: true
      }
    }
  };
}

function summary(title) {
  return {
    recommendedNextAction: { title, rationale: "Review manually.", suggestedReviewSteps: [] },
    mainFraudReasons: [],
    supportingEvidence: {},
    customerRecentBehaviorSummary: {}
  };
}

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((promiseResolve, promiseReject) => {
    resolve = promiseResolve;
    reject = promiseReject;
  });
  return { promise, resolve, reject };
}

function pageSource() {
  return readFileSync(resolve(process.cwd(), "src/pages/AlertDetailsPage.tsx"), "utf8");
}
