import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { ModelPromotionPanel } from "./ModelPromotionPanel.jsx";
import { modelCard, modelCardWithoutEvaluation } from "../test-utils/modelCardFixtures.js";

function workflow(overrides = {}) {
  return {
    clear: vi.fn(), load: vi.fn(), register: vi.fn(), propose: vi.fn(), retire: vi.fn(), review: vi.fn(),
    retryLastMutation: vi.fn(), isLoading: false, isMutating: false,
    state: {
      artifactIdentity: { modelName: "fraud", modelVersion: "1", featureContractVersion: "v1", modelArtifactSha256: "a".repeat(64) },
      governanceScope: { institutionalScope: "CURRENT_INSTITUTION", environment: "TEST" },
      intendedUse: "FRAUD_RISK_SCORING", lifecycleState: "CHALLENGER", currentRevision: 1,
      structurallyAllowedTargetStates: ["SHADOW_APPROVED", "REJECTED"],
      deploymentStatus: "NOT_AUTHORIZED_BY_MODEL_PROMOTION_GOVERNANCE", decisionHistory: [], proposals: []
    },
    assessment: {
      assessmentCreatedAt: "2026-06-11T12:00:00Z", assessmentStatus: "REVIEWABLE_BLOCKED",
      appliedPolicy: { policyId: "test-policy", canonicalSha256: "b".repeat(64) },
      sourceEvidence: { evidenceBundleSha256: "c".repeat(64), modelCardManifestSha256: "d".repeat(64), shadowPerformanceManifestSha256: "e".repeat(64) },
      humanReviewable: true, formalRecommendationEligible: false, governanceApproved: false,
      deploymentAuthorized: false, deploymentStatus: "NOT_AUTHORIZED_BY_MODEL_PROMOTION_GOVERNANCE",
      criteria: [], blockers: ["MATCHED_COMPARISON_UNAVAILABLE"], limitations: []
    },
    ...overrides
  };
}

describe("ModelPromotionPanel governance semantics", () => {
  it("requires explicit environment and intended-use selection and sources identity only from the current card", () => {
    const current = workflow({ state: null, assessment: null });
    const card = modelCard();
    render(<ModelPromotionPanel workflow={current} modelCard={card} canRead canRegister />);

    expect(screen.getByLabelText("Governance environment")).toHaveValue("");
    expect(screen.getByLabelText("Intended use")).toHaveValue("");
    expect(screen.queryByLabelText("Model name")).not.toBeInTheDocument();
    expect(screen.queryByLabelText("Artifact SHA-256")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Load authoritative governance" })).toBeDisabled();
    expect(current.load).not.toHaveBeenCalled();
    expect(current.register).not.toHaveBeenCalled();
  });

  it("loads governance with the exact current-card identity and bounded window after explicit governance choices", () => {
    const current = workflow({ state: null, assessment: null });
    const card = modelCard();
    render(<ModelPromotionPanel workflow={current} modelCard={card} canRead canRegister />);

    fireEvent.change(screen.getByLabelText("Governance environment"), { target: { value: "DEVELOPMENT" } });
    fireEvent.change(screen.getByLabelText("Intended use"), { target: { value: "FRAUD_RISK_SCORING" } });
    expect(screen.getByRole("button", { name: "Load authoritative governance" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Load authoritative governance" }));

    expect(current.load).toHaveBeenCalledWith({
      modelName: card.subject.modelName,
      modelVersion: card.subject.modelVersion,
      featureContractVersion: card.subject.featureContractVersion,
      modelArtifactSha256: card.subject.modelArtifactSha256,
      fromInclusive: card.evaluationSummary.evaluationWindow.fromInclusive,
      toInclusive: card.evaluationSummary.evaluationWindow.toInclusive,
      environment: "DEVELOPMENT",
      intendedUse: "FRAUD_RISK_SCORING"
    });
    expect(current.register).not.toHaveBeenCalled();
  });

  it("does not invent a governance window when the current card has no evaluation", () => {
    const current = workflow({ state: null, assessment: null });
    render(<ModelPromotionPanel workflow={current} modelCard={modelCardWithoutEvaluation()} canRead canRegister />);

    expect(screen.getByRole("heading", { name: "Bounded evaluation window unavailable" })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Governance environment"), { target: { value: "TEST" } });
    fireEvent.change(screen.getByLabelText("Intended use"), { target: { value: "FRAUD_RISK_SCORING" } });
    expect(screen.getByRole("button", { name: "Load authoritative governance" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Load authoritative governance" }));
    const card = modelCardWithoutEvaluation();
    expect(current.load).toHaveBeenCalledWith({
      modelName: card.subject.modelName,
      modelVersion: card.subject.modelVersion,
      featureContractVersion: card.subject.featureContractVersion,
      modelArtifactSha256: card.subject.modelArtifactSha256,
      fromInclusive: "",
      toInclusive: "",
      environment: "TEST",
      intendedUse: "FRAUD_RISK_SCORING"
    });
  });

  it("allows explicit candidate registration from an exact model card without inventing evidence dates", () => {
    const current = workflow({ state: null, assessment: null, stateError: { status: 404 } });
    render(<ModelPromotionPanel workflow={current} modelCard={modelCardWithoutEvaluation()} canRead canRegister />);
    fireEvent.change(screen.getByLabelText("Governance environment"), { target: { value: "TEST" } });
    fireEvent.change(screen.getByLabelText("Intended use"), { target: { value: "FRAUD_RISK_SCORING" } });

    expect(screen.getByRole("button", { name: "Register candidate" })).toBeEnabled();
    fireEvent.click(screen.getByRole("button", { name: "Register candidate" }));
    expect(current.register).toHaveBeenCalledOnce();
  });

  it("does not expose new transition proposals when the current card has no supported evaluation window", () => {
    const current = workflow();
    render(<ModelPromotionPanel workflow={current} modelCard={modelCardWithoutEvaluation()} canRead canPropose canRetire />);

    expect(screen.queryByRole("button", { name: "Submit independent-review proposal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Propose retirement" })).not.toBeInTheDocument();
  });

  it("resets governance scope when the configured model artifact digest changes", () => {
    const current = workflow({ state: null, assessment: null });
    const first = modelCard();
    const view = render(<ModelPromotionPanel workflow={current} modelCard={first} canRead />);
    fireEvent.change(screen.getByLabelText("Governance environment"), { target: { value: "TEST" } });
    fireEvent.change(screen.getByLabelText("Intended use"), { target: { value: "FRAUD_RISK_SCORING" } });
    const next = structuredClone(first);
    next.subject.modelArtifactSha256 = "b".repeat(64);
    next.modelArtifactVerification.sha256 = "b".repeat(64);
    next.evaluationSummary.evaluationSubject.modelArtifactSha256 = "b".repeat(64);

    view.rerender(<ModelPromotionPanel workflow={current} modelCard={next} canRead />);

    expect(screen.getByLabelText("Governance environment")).toHaveValue("");
    expect(screen.getByLabelText("Intended use")).toHaveValue("");
    expect(current.clear).toHaveBeenCalled();
  });

  it("shows a structural target without claiming that blocked evidence authorizes it", () => {
    const current = workflow();
    render(<ModelPromotionPanel workflow={current} modelCard={modelCard()} canRead canPropose />);

    expect(screen.getByText("Structurally supported targets (not eligibility)")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Formal recommendation assessment blocked" })).toBeInTheDocument();
    expect(screen.getAllByText("MATCHED_COMPARISON_UNAVAILABLE")).toHaveLength(2);
    expect(screen.getByText(/CHAMPION never authorizes runtime deployment/)).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Structurally supported target (not approved)" })).toHaveValue("SHADOW_APPROVED");
    expect(current.propose).not.toHaveBeenCalled();

    fireEvent.change(screen.getByRole("textbox", { name: "Operator rationale" }),
      { target: { value: "Request independent review" } });
    fireEvent.click(screen.getByRole("button", { name: "Submit independent-review proposal" }));
    expect(current.propose).toHaveBeenCalledWith("SHADOW_APPROVED", "Request independent review");
    expect(current.review).not.toHaveBeenCalled();
  });

  it("requires an explicit independent-review action for a pending proposal", () => {
    const current = workflow({
      state: {
        ...workflow().state,
        proposals: [{ proposalId: "proposal-1", requestedTargetState: "SHADOW_APPROVED", reviewStatus: "PENDING", submittedAt: "2026-06-11T12:00:00Z" }]
      }
    });
    render(<ModelPromotionPanel workflow={current} canRead canApprove />);

    expect(screen.getByText("Pending proposal: SHADOW_APPROVED")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Independently approve" })).toBeDisabled();
    expect(current.review).not.toHaveBeenCalled();
    fireEvent.change(screen.getByRole("textbox", { name: "Operator rationale" }),
      { target: { value: "Independent assessment" } });
    fireEvent.click(screen.getByRole("button", { name: "Independently approve" }));
    expect(current.review).toHaveBeenCalledWith("proposal-1", "APPROVED", "Independent assessment");
  });

  it("distinguishes verified policy trust from model approval and deployment", () => {
    const current = workflow({
      assessment: {
        ...workflow().assessment,
        appliedPolicy: { policyId: "approved-policy", canonicalSha256: "b".repeat(64),
          resolutionStatus: "AVAILABLE", authority: "INSTITUTIONAL_APPROVED" }
      }
    });
    render(<ModelPromotionPanel workflow={current} canRead />);

    expect(screen.getByText("Signed policy trust")).toBeInTheDocument();
    expect(screen.getByText("VERIFIED")).toBeInTheDocument();
    expect(screen.getByText("Policy approval authority (not model approval)")).toBeInTheDocument();
    expect(screen.getByText("INSTITUTIONAL_APPROVED")).toBeInTheDocument();
    expect(screen.getByText("Governance approved")).toBeInTheDocument();
    expect(screen.getAllByText("NO")).not.toHaveLength(0);
    expect(screen.getAllByText("NOT_AUTHORIZED_BY_MODEL_PROMOTION_GOVERNANCE")).not.toHaveLength(0);
  });

  it("shows a reviewed model proposal separately from lifecycle and evidence eligibility", () => {
    const current = workflow({
      state: {
        ...workflow().state,
        proposals: [{ proposalId: "proposal-2", requestedTargetState: "CHALLENGER",
          reviewStatus: "REVIEWED", reviewOutcome: "APPROVED", submittedAt: "2026-06-11T12:00:00Z" }]
      }
    });
    render(<ModelPromotionPanel workflow={current} canRead />);

    expect(screen.getByText(/CHALLENGER — REVIEWED \(APPROVED\)/)).toBeInTheDocument();
    expect(screen.getByText("Current lifecycle state")).toBeInTheDocument();
    expect(screen.getByText("Formal recommendation eligible")).toBeInTheDocument();
    expect(screen.getAllByText("NO")).not.toHaveLength(0);
    expect(screen.getAllByText("NOT_AUTHORIZED_BY_MODEL_PROMOTION_GOVERNANCE")).not.toHaveLength(0);
  });

  it("does not label a non-institutional test policy as verified", () => {
    const current = workflow({
      assessment: {
        ...workflow().assessment,
        appliedPolicy: { policyId: "test-policy", canonicalSha256: "b".repeat(64),
          resolutionStatus: "AVAILABLE", authority: "NON_INSTITUTIONAL_TEST" }
      }
    });
    render(<ModelPromotionPanel workflow={current} canRead />);

    expect(screen.getByText("NOT_INSTITUTIONAL")).toBeInTheDocument();
    expect(screen.queryByText("VERIFIED")).not.toBeInTheDocument();
  });
});
