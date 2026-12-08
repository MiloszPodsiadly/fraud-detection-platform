import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ExactModelShadowPerformancePanel } from "./ExactModelShadowPerformancePanel.tsx";
import { modelCard as validModelCard, modelCardWithoutEvaluation } from "../test-utils/modelCardFixtures.js";

describe("ExactModelShadowPerformancePanel", () => {
  it("renders verified provenance and diagnostic-only performance for the selected exact artifact", () => {
    const summary = fixture();
    const card = modelCardFor(summary);
    const selection = selectorFor(card);
    render(<ExactModelShadowPerformancePanel state={state({ summary, selector: selection })} canRead modelCard={card} />);

    expect(screen.getByText("Model Shadow Performance")).toBeInTheDocument();
    expect(screen.getAllByText("50.00%").length).toBeGreaterThan(0);
    expect(screen.getByText("Analyst-labeled fraud by disagreement category")).toBeInTheDocument();
    expect(screen.getByText("Evaluation provenance")).toBeInTheDocument();
    expect(screen.getByText(/Source dataset bytes were verified at the upstream evaluation validation and publication boundary/)).toBeInTheDocument();
    expect(screen.getByText("VERIFIED_AGAINST_SOURCE_BYTES")).toBeInTheDocument();
    expect(screen.getByText(/The Java runtime verifies the local published artifact and manifest/)).toHaveTextContent(
      "It does not re-read the upstream evaluation artifact."
    );
    expect(screen.getByText("Immutable storage guarantee")).toBeInTheDocument();
    expect(screen.getByText("Confusion matrix")).toBeInTheDocument();
    expect(screen.getByText("Ranking metrics")).toBeInTheDocument();
    expect(screen.getByText("Governance boundary")).toBeInTheDocument();
    expect(screen.getByText("UNAVAILABLE: EXACT_ARTIFACT_LATENCY_EVIDENCE_UNAVAILABLE")).toBeInTheDocument();
    expect(screen.getByText(/Diagnostic evidence only; production authority: NONE/)).toBeInTheDocument();
  });

  it("renders claim-only provenance as an explicit source-verification limitation", () => {
    const summary = fixture("python-generated-claim-only-v1");
    const card = modelCardFor(summary);
    render(<ExactModelShadowPerformancePanel state={state({ summary, selector: selectorFor(card) })} canRead modelCard={card} />);

    expect(screen.getByText("CLAIM_ONLY")).toBeInTheDocument();
    expect(screen.getByText(/contains a source dataset identity claim/)).toHaveTextContent(
      "Source dataset bytes were not independently checked during exact-model Shadow Performance generation."
    );
    expect(screen.queryByText(/Source dataset bytes were verified/)).not.toBeInTheDocument();
    expect(screen.getByText(/External attestation remains NOT_PROVIDED/)).toHaveTextContent(
      "immutable storage remains NOT_CLAIMED"
    );
  });

  it.each(["python-generated-v1", "python-generated-claim-only-v1"])(
    "preserves the exact response identity, evaluation window and diagnostic boundary for %s",
    (directory) => {
      const summary = fixture(directory);
      const card = modelCardFor(summary);
      render(<ExactModelShadowPerformancePanel state={state({ summary, selector: selectorFor(card) })} canRead modelCard={card} />);

      expect(screen.getAllByText("python-logistic-fraud-model").length).toBeGreaterThan(0);
      expect(screen.getAllByText("2026-10-15.shadow").length).toBeGreaterThan(0);
      expect(screen.getAllByText("feature-contract-v2").length).toBeGreaterThan(0);
      expect(screen.getAllByText("a".repeat(64)).length).toBeGreaterThan(0);
      expect(screen.getAllByText("2026-06-01T00:00:00Z").length).toBeGreaterThan(0);
      expect(screen.getAllByText("2026-06-09T23:59:59Z").length).toBeGreaterThan(0);
      expect(screen.getByText(/Diagnostic evidence only; production authority: NONE/)).toBeInTheDocument();
      expect(screen.queryByText(/\bWORM\b/i)).not.toBeInTheDocument();
    }
  );

  it("automatically loads the configured current card identity and its supported evidence window", async () => {
    const card = validModelCard();
    const read = state();
    render(<ExactModelShadowPerformancePanel state={read} canRead modelCard={card} />);

    await waitFor(() => expect(read.load).toHaveBeenCalledWith(selectorFor(card)));
    expect(read.load).toHaveBeenCalledOnce();
    expect(screen.getByText(/configured current Model Card/)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /load exact artifact/i })).not.toBeInTheDocument();
    expect(read.load.mock.calls[0][0]).not.toHaveProperty("environment");
    expect(read.load.mock.calls[0][0]).not.toHaveProperty("intendedUse");

    fireEvent.click(screen.getByText("Show exact model identity and evidence window"));
    expect(screen.getByText(card.subject.modelArtifactSha256)).toBeInTheDocument();
  });

  it("does not invent a model selector when no trusted current card is available", () => {
    const read = state();
    render(<ExactModelShadowPerformancePanel state={read} canRead modelCard={null} />);

    expect(screen.getByText("No trusted current model")).toBeInTheDocument();
    expect(screen.getByText(/no candidate catalog to guess from/)).toBeInTheDocument();
    expect(read.load).not.toHaveBeenCalled();
  });

  it("does not request exact shadow evidence when the current card has no evaluation window", () => {
    const read = state();
    render(<ExactModelShadowPerformancePanel state={read} canRead modelCard={modelCardWithoutEvaluation()} />);

    expect(screen.getByText("Model evaluation is not configured")).toBeInTheDocument();
    expect(screen.getByText(/Exact shadow evidence was not requested/)).toBeInTheDocument();
    expect(read.load).not.toHaveBeenCalled();
  });

  it("does not load or expose exact model details without read authority", () => {
    const read = state();
    render(<ExactModelShadowPerformancePanel state={read} canRead={false} modelCard={validModelCard()} />);

    expect(screen.getByText("Required permission: model-shadow-performance:read.")).toBeInTheDocument();
    expect(screen.queryByText("Show exact model identity and evidence window")).not.toBeInTheDocument();
    expect(read.load).not.toHaveBeenCalled();
    expect(read.clear).toHaveBeenCalledOnce();
  });

  it("treats same-label versions with a different digest as a new exact selection and hides stale evidence", async () => {
    const firstReport = fixture();
    const firstCard = modelCardFor(firstReport);
    const read = state({ summary: firstReport, selector: selectorFor(firstCard) });
    const view = render(<ExactModelShadowPerformancePanel state={read} canRead modelCard={firstCard} />);
    const nextReport = structuredClone(firstReport);
    nextReport.evaluationSummary.evaluationSubject.modelArtifactSha256 = "b".repeat(64);
    const nextCard = modelCardFor(nextReport);

    view.rerender(<ExactModelShadowPerformancePanel state={read} canRead modelCard={nextCard} />);

    await waitFor(() => expect(read.load).toHaveBeenCalledTimes(2));
    expect(read.load.mock.calls[1][0]).toEqual({
      ...selectorFor(firstCard),
      modelArtifactSha256: "b".repeat(64)
    });
    expect(screen.queryByText("Analyst-labeled fraud by disagreement category")).not.toBeInTheDocument();
  });

  it("re-reads the exact selector when the authenticated read owner changes", async () => {
    const card = validModelCard();
    const oldOwner = state({ selector: selectorFor(card), summary: fixture() });
    const view = render(<ExactModelShadowPerformancePanel state={oldOwner} canRead modelCard={card} />);
    const nextOwner = state();

    view.rerender(<ExactModelShadowPerformancePanel state={nextOwner} canRead modelCard={card} />);

    await waitFor(() => expect(nextOwner.load).toHaveBeenCalledWith(selectorFor(card)));
    expect(screen.queryByText("Analyst-labeled fraud by disagreement category")).not.toBeInTheDocument();
  });

  it("keeps exact not-found and invalid-response states without falling back to another artifact", () => {
    const card = validModelCard();
    const read = state({ selector: selectorFor(card), error: { status: 404 } });
    render(<ExactModelShadowPerformancePanel state={read} canRead modelCard={card} />);

    expect(screen.getByText("Artifact not found")).toBeInTheDocument();
    expect(screen.getByText("No artifact matches the complete selector.")).toBeInTheDocument();
    expect(read.load).toHaveBeenCalledOnce();
    expect(read.load).toHaveBeenCalledWith(selectorFor(card));

    const invalid = state({ selector: selectorFor(card), error: { state: "invalid-response" } });
    render(<ExactModelShadowPerformancePanel state={invalid} canRead modelCard={card} />);
    expect(screen.getByText("Unsupported contract")).toBeInTheDocument();
    expect(screen.getByText("The response does not match the exact-artifact contract.")).toBeInTheDocument();
  });
});

function state(overrides = {}) {
  return {
    summary: null,
    selector: null,
    isLoading: false,
    error: null,
    load: vi.fn().mockResolvedValue(null),
    refresh: vi.fn(),
    clear: vi.fn(),
    ...overrides
  };
}

function fixture(directory = "python-generated-v1") {
  return JSON.parse(readFileSync(resolve(
    "..", "alert-service", "src", "test", "resources", "fixtures",
    "exact-model-shadow-performance", directory, "exact_model_shadow_performance.json"
  ), "utf8"));
}

function modelCardFor(summary) {
  const card = validModelCard();
  const evaluationSummary = summary.evaluationSummary;
  const subject = evaluationSummary.evaluationSubject;
  return {
    ...card,
    generatedAt: evaluationSummary.generatedAt,
    subject,
    modelArtifactVerification: { ...card.modelArtifactVerification, sha256: subject.modelArtifactSha256 },
    evaluationEvidence: { ...card.evaluationEvidence, reportGeneratedAt: evaluationSummary.generatedAt },
    evaluationSummary
  };
}

function selectorFor(card) {
  return {
    modelName: card.subject.modelName,
    modelVersion: card.subject.modelVersion,
    featureContractVersion: card.subject.featureContractVersion,
    modelArtifactSha256: card.subject.modelArtifactSha256,
    fromInclusive: card.evaluationSummary.evaluationWindow.fromInclusive,
    toInclusive: card.evaluationSummary.evaluationWindow.toInclusive
  };
}
