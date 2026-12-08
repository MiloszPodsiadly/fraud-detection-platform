import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PolicyGovernancePage } from "./PolicyGovernancePage.jsx";
import { confirmPolicyAssertion } from "../governance/policyWebAuthn.js";

vi.mock("../governance/policyWebAuthn.js", () => ({
  confirmPolicyAssertion: vi.fn(), registerPolicyCredential: vi.fn()
}));

const author = "oidc:" + "a".repeat(64);
const reviewer = "oidc:" + "b".repeat(64);
const draft = {
  policyId: "risk-policy", revision: 1, governanceScope: {
    institutionalScope: "CURRENT_INSTITUTION", environment: "PRODUCTION"
  }, intendedUse: "FRAUD_RISK_SCORING", authorIdentity: author, approverIdentity: reviewer,
  approvalReference: "approval-1", effectiveFromInclusive: "2026-11-01T00:00:00Z",
  effectiveToExclusive: "2027-01-01T00:00:00Z", criteria: []
};
const proposal = (status = "SUBMITTED") => ({
  id: "proposal-1", draft, draftSha256: "f".repeat(64), status, version: 1,
  authorActorId: author, approvalEvidenceReference: null, exactThresholds: {}
});
const policyRecovery = (overrides = {}) => ({
  publicationRequestId: "job-1", draftSha256: "f".repeat(64), state: "BLOCKED",
  proposalState: "PUBLICATION_PENDING", attempts: 5, recoveryCount: 0, reconciliationCount: 0,
  classification: "NO_COMMIT_PROVEN", classificationDiagnostic: "ATTEMPTS_EXHAUSTED",
  alreadyCommitted: false, retrySafe: true, reconcileSafe: false, publicationReceipt: null,
  attemptHistory: [], recoveryHistory: [], reconciliationHistory: [], ...overrides
});
function api({ actorId = reviewer, authorities = ["model-policy:read", "model-policy:approve", "model-policy:reject", "model-policy:audit:read"],
  items = [proposal()], publication = { state: "PUBLISHED", requestId: "job-1", policySha256: "a".repeat(64),
    publishedAt: "2026-11-01T10:00:00Z", signatureStatus: "VERIFIED", approvalEvidenceStatus: "UNVERIFIED",
    verificationStatus: "UNVERIFIED", verificationReason: "EVIDENCE_MISSING", failureCode: null } } = {}) {
  return {
    getPolicyGovernanceActor: vi.fn().mockResolvedValue({ actorId, authorities }),
    getPolicyPage: vi.fn().mockResolvedValue({ items, nextCursor: null }),
    getPolicySchema: vi.fn().mockResolvedValue([]),
    listPolicyApprovers: vi.fn().mockResolvedValue([]),
    getPolicyOperation: vi.fn().mockRejectedValue({ status: 404 }),
    getPolicyHistoryPage: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    getPolicyPublication: vi.fn().mockResolvedValue(publication),
    getPolicyPublicationRecovery: vi.fn().mockResolvedValue(policyRecovery()),
    requestPolicyPublicationRecovery: vi.fn().mockImplementation(async (proposalId, { operationId }) => policyRecovery({
      state: "RETRYABLE", recoveryCount: 1, retrySafe: false,
      recoveryHistory: [{ operationId, proposalId, publicationRequestId: "job-1", draftSha256: "f".repeat(64),
        actorId, requestedAt: "2026-12-06T12:00:00Z", previousFailureCode: "ATTEMPTS_EXHAUSTED", previousAttempts: 5 }]
    })),
    startPolicyAction: vi.fn().mockResolvedValue({ challengeId: "action:op", optionsJson: "{}" }),
    finishPolicyAction: vi.fn().mockResolvedValue({ ...items[0], status: "APPROVED", version: 2 }),
    requestPolicyPublication: vi.fn().mockResolvedValue(items[0]),
    listPolicyCredentials: vi.fn().mockResolvedValue([])
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  window.sessionStorage.clear();
  vi.stubGlobal("confirm", vi.fn(() => true));
});

describe("Policy Governance workspace", () => {
  it("offers navigation shortcuts only for sections available to the authorized actor", async () => {
    const client = api({ authorities: ["model-policy:read", "model-policy:approve"] });
    render(<PolicyGovernancePage apiClient={client} enabled />);

    const policiesLink = await screen.findByRole("link", { name: "Policies" });
    expect(policiesLink).toHaveAttribute("href", "#policy-governance-list");
    expect(screen.getByRole("link", { name: "Assigned reviews" })).toHaveAttribute("href", "#policy-review-queue");
    expect(screen.queryByRole("link", { name: "Draft editor" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "WebAuthn credentials" })).not.toBeInTheDocument();
  });

  it("does not append a previous proposal's pending history page to the current proposal", async () => {
    const other = { ...proposal(), id: "proposal-2", draft: { ...draft, policyId: "other-policy" } };
    const client = api({ items: [proposal(), other] });
    const originalPage = { items: [{ id: "original", action: "Original history" }], nextCursor: 1 };
    const currentPage = { items: [{ id: "current", action: "Current history" }], nextCursor: null };
    let resolveOlderPage;
    const olderPage = new Promise((resolve) => { resolveOlderPage = resolve; });
    client.getPolicyHistoryPage
      .mockResolvedValueOnce(originalPage)
      .mockReturnValueOnce(olderPage)
      .mockResolvedValueOnce(currentPage);
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Load more history" }));
    fireEvent.click(screen.getByRole("button", { name: /other-policy.*SUBMITTED/ }));
    await screen.findByText(/Current history/);

    await act(async () => {
      resolveOlderPage({ items: [{ id: "stale", action: "Previous proposal history" }], nextCursor: 2 });
      await olderPage;
    });

    expect(screen.queryByText(/Previous proposal history/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Load more history" })).not.toBeInTheDocument();
  });

  it("shows the author editor without inventing reviewer rights from analyst roles", async () => {
    const client = api({ actorId: author, authorities: ["model-policy:read", "model-policy:create", "model-policy:submit"],
      items: [proposal("DRAFT")] });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · DRAFT/ }));
    expect(screen.getByRole("textbox", { name: /Policy ID/ })).toHaveValue("risk-policy");
    expect(screen.getByRole("button", { name: /submit with WebAuthn/i })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Approve with WebAuthn/ })).not.toBeInTheDocument();
  });

  it("shows the assigned reviewer queue, exact draft and separate trust statuses", async () => {
    const client = api();
    render(<PolicyGovernancePage apiClient={client} enabled />);
    expect(await screen.findByText("Pending approval queue")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    expect(screen.getByText(/immutable draft SHA-256/)).toBeInTheDocument();
    expect(await screen.findByText("Issuer signature: VERIFIED")).toBeInTheDocument();
    expect(screen.getByText("Independent approval evidence: UNVERIFIED")).toBeInTheDocument();
    expect(screen.getByText(/Full policy authorization: UNVERIFIED/)).toBeInTheDocument();
    expect(screen.getByText(/Runtime deployment authorization: separate control/)).toBeInTheDocument();
  });

  it("renders the server exact threshold string instead of the lossy JSON number", async () => {
    const item = proposal();
    item.draft = { ...draft, criteria: [{ criterion: "FALSE_POSITIVE_RATE", maximumEvidenceAgeSeconds: 60, thresholds: {
      maximumRate: 0.12345678901234568 } }] };
    item.exactThresholds = { FALSE_POSITIVE_RATE: { maximumRate: "0.12345678901234567890" } };
    const client = api({ items: [item] });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    expect(screen.getByText(/0\.12345678901234567890/)).toBeInTheDocument();
  });

  it("disables self-review even if review authorities are present", async () => {
    const client = api({ actorId: author, items: [{ ...proposal(), draft: { ...draft, approverIdentity: author } }] });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    expect(screen.getByText("You authored this policy and cannot review it.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Approve with WebAuthn" })).not.toBeInTheDocument();
  });

  it("handles cancellation without committing a decision", async () => {
    const client = api();
    confirmPolicyAssertion.mockRejectedValue(Object.assign(new Error("Cancelled"), { name: "NotAllowedError" }));
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }), { target: { value: "Reviewed thresholds" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("WebAuthn was cancelled");
    expect(client.finishPolicyAction).not.toHaveBeenCalled();
  });

  it("still reports backend denial when a visible reviewer control is rejected", async () => {
    const client = api();
    client.startPolicyAction.mockRejectedValue({ status: 403 });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }), { target: { value: "Insufficient evidence" } });
    fireEvent.click(screen.getByRole("button", { name: "Reject with WebAuthn" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("backend denied");
    expect(client.finishPolicyAction).not.toHaveBeenCalled();
  });

  it("keeps publication unavailable separate from a rejected policy", async () => {
    const client = api({ items: [proposal("PUBLICATION_PENDING")], publication: {
      state: "RETRYABLE", failureCode: "WORKER_UNAVAILABLE", verificationStatus: "UNAVAILABLE",
      signatureStatus: null, approvalEvidenceStatus: null
    } });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · PUBLICATION_PENDING/ }));
    expect(await screen.findByText(/Job: RETRYABLE/)).toBeInTheDocument();
    expect(screen.getByText("Full policy authorization: UNAVAILABLE")).toBeInTheDocument();
    expect(screen.queryByText("Status: REJECTED")).not.toBeInTheDocument();
  });

  it("offers bounded recovery only with the dedicated mandate", async () => {
    const client = api({ actorId: "oidc:" + "c".repeat(64),
      authorities: ["model-policy:read", "model-policy:publication:recover"],
      items: [proposal("PUBLICATION_PENDING")], publication: {
        requestId: "job-1", state: "BLOCKED", failureCode: "ATTEMPTS_EXHAUSTED",
        verificationStatus: "UNAVAILABLE" } });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*revision 1.*PUBLICATION_PENDING/ }));
    expect(await screen.findByText(/Publication is blocked/)).toBeInTheDocument();
    fireEvent.click(await screen.findByRole("button", { name: "Retry new signing attempt" }));
    await waitFor(() => expect(client.requestPolicyPublicationRecovery).toHaveBeenCalledTimes(1));
    expect(await screen.findByText(/Recovery queued for worker/)).toBeInTheDocument();
  });

  it("shows an uncertain claimed job without presenting it as published", async () => {
    const client = api({ actorId: "oidc:" + "c".repeat(64),
      authorities: ["model-policy:read", "model-policy:publication:recover"],
      items: [proposal("PUBLICATION_PENDING")], publication: {
        requestId: "job-1", state: "CLAIMED", signatureStatus: null,
        approvalEvidenceStatus: null, verificationStatus: "UNAVAILABLE" } });
    client.getPolicyPublicationRecovery.mockResolvedValue({ publicationRequestId: "job-1",
      state: "CLAIMED", attempts: 1, recoveryCount: 0, retrySafe: false,
      alreadyCommitted: false, attemptHistory: [{ id: "job-1:1", attempt: 1,
        outcome: "LEASE_EXPIRED_UNCONFIRMED", failureCode: null }], recoveryHistory: [] });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*revision 1.*PUBLICATION_PENDING/ }));
    expect(await screen.findByText(/commit outcome may be uncertain/i)).toBeInTheDocument();
    expect(screen.getByText(/Attempt 1: LEASE_EXPIRED_UNCONFIRMED/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry new signing attempt" })).toBeDisabled();
    expect(screen.queryByText(/publication commit and job acknowledgement are confirmed/i))
      .not.toBeInTheDocument();
  });

  it("reconciles an exact committed publication without requesting another signing attempt", async () => {
    const client = api({ actorId: "oidc:" + "c".repeat(64),
      authorities: ["model-policy:read", "model-policy:publication:recover"],
      items: [proposal("PUBLICATION_PENDING")], publication: {
        requestId: "job-1", state: "BLOCKED", failureCode: "RECONCILIATION_UNAVAILABLE",
        verificationStatus: "UNAVAILABLE" } });
    client.getPolicyPublicationRecovery.mockResolvedValue(policyRecovery({
      attempts: 1, reconciliationCount: 3, classification: "COMMITTED_EXACT",
      classificationDiagnostic: "SIGNED_PUBLICATION_VERIFIED", reconcileSafe: true, retrySafe: false,
      alreadyCommitted: true, publicationReceipt: { policyId: "risk-policy", revision: 1,
        canonicalSha256: "a".repeat(64), publishedAt: "2026-11-01T10:00:00Z" }
    }));
    client.reconcileCommittedPolicyPublication = vi.fn().mockImplementation(async (proposalId, { operationId }) => policyRecovery({
      state: "PUBLISHED", proposalState: "PUBLISHED", classification: "COMMITTED_EXACT",
      classificationDiagnostic: "SIGNED_PUBLICATION_VERIFIED", reconcileSafe: false, retrySafe: false,
      alreadyCommitted: true, publicationReceipt: { policyId: "risk-policy", revision: 1,
        canonicalSha256: "a".repeat(64), publishedAt: "2026-11-01T10:00:00Z" },
      reconciliationCount: 4,
      reconciliationHistory: [{ operationId, proposalId, publicationRequestId: "job-1", draftSha256: "f".repeat(64),
        actorId: "oidc:" + "c".repeat(64), reconciledAt: "2026-12-06T12:00:00Z",
        policyCanonicalSha256: "a".repeat(64), publishedAt: "2026-11-01T10:00:00Z" }]
    }));
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*revision 1.*PUBLICATION_PENDING/ }));
    expect(await screen.findByText(/Committed publication: COMMITTED_EXACT/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry new signing attempt" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "Reconcile committed publication" }));
    expect(await screen.findByText(/Committed publication reconciliation confirmed/)).toBeInTheDocument();
    expect(client.reconcileCommittedPolicyPublication).toHaveBeenCalledTimes(1);
    expect(client.requestPolicyPublicationRecovery).not.toHaveBeenCalled();
  });

  it("keeps a recovery pending when its response has no event for the signed-in operator", async () => {
    const client = api({ actorId: reviewer, authorities: ["model-policy:read", "model-policy:publication:recover"],
      items: [proposal("PUBLICATION_PENDING")] });
    client.requestPolicyPublicationRecovery.mockImplementation(async (proposalId, { operationId }) => policyRecovery({
      state: "RETRYABLE", retrySafe: false,
      recoveryHistory: [{ operationId, proposalId, publicationRequestId: "job-1", draftSha256: "f".repeat(64),
        actorId: author, requestedAt: "2026-12-06T12:00:00Z", previousFailureCode: "ATTEMPTS_EXHAUSTED", previousAttempts: 5 }]
    }));
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*PUBLICATION_PENDING/ }));
    fireEvent.click(await screen.findByRole("button", { name: "Retry new signing attempt" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome uncertain for recovery operation");
    expect(screen.queryByText(/Recovery queued for worker/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Check operation status" })).toBeInTheDocument();
    expect(client.requestPolicyPublicationRecovery).toHaveBeenCalledTimes(1);
  });

  it("prevents duplicate clicks and reports a backend conflict without claiming approval", async () => {
    const client = api();
    let release;
    client.startPolicyAction.mockImplementation(() => new Promise((resolve) => { release = resolve; }));
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }), { target: { value: "Independent review" } });
    const approve = screen.getByRole("button", { name: "Approve with WebAuthn" });
    fireEvent.click(approve);
    fireEvent.click(approve);
    expect(client.startPolicyAction).toHaveBeenCalledTimes(1);
    release({ challengeId: "action:op", optionsJson: "{}" });
    confirmPolicyAssertion.mockResolvedValue("{}");
    client.finishPolicyAction.mockRejectedValue({ status: 409 });
    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome uncertain");
    expect(screen.getByRole("button", { name: "Check operation status" })).toBeInTheDocument();
    expect(screen.queryByText(/APPROVED committed/)).not.toBeInTheDocument();
  });

  it("recovers a lost approval response from the durable operation receipt", async () => {
    const client = api();
    confirmPolicyAssertion.mockResolvedValue("{}");
    client.finishPolicyAction.mockRejectedValue(new Error("network response lost"));
    client.getPolicyOperation.mockResolvedValue({ ...proposal("APPROVED"), version: 2 });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }),
      { target: { value: "Independent review" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    expect(await screen.findByText(/APPROVED committed/)).toBeInTheDocument();
    expect(client.getPolicyOperation).toHaveBeenCalledWith(
      client.finishPolicyAction.mock.calls[0][2].operationId);
    expect(client.finishPolicyAction).toHaveBeenCalledTimes(1);
  });

  it("does not confirm a successful response for a different draft digest or version", async () => {
    const client = api();
    confirmPolicyAssertion.mockResolvedValue("{}");
    client.finishPolicyAction.mockResolvedValue({ ...proposal("APPROVED"), draftSha256: "e".repeat(64), version: 2 });
    client.getPolicyOperation.mockResolvedValue({ ...proposal("APPROVED"), version: 1 });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }), { target: { value: "Reviewed the exact draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("conflicts with the intended action");
    expect(screen.queryByText(/APPROVED committed/)).not.toBeInTheDocument();
    expect(client.getPolicyOperation).toHaveBeenCalledTimes(1);
  });

  it("discards a WebAuthn assertion returned after the session view is closed", async () => {
    const client = api();
    let finishAssertion;
    const assertion = new Promise((resolve) => { finishAssertion = resolve; });
    confirmPolicyAssertion.mockReturnValue(assertion);
    const view = render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }), { target: { value: "Reviewed the exact draft" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    await waitFor(() => expect(confirmPolicyAssertion).toHaveBeenCalledTimes(1));
    view.unmount();
    await act(async () => {
      finishAssertion("signed-response");
      await assertion;
    });

    expect(client.finishPolicyAction).not.toHaveBeenCalled();
    expect(window.sessionStorage.getItem("policy-governance-pending-operation")).toBeNull();
  });

  it("does not call a conflicting receipt an approval", async () => {
    const client = api();
    confirmPolicyAssertion.mockResolvedValue("signed-response");
    client.finishPolicyAction.mockRejectedValue(new Error("network response lost"));
    client.getPolicyOperation.mockResolvedValue(proposal("REJECTED"));
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }),
      { target: { value: "Independent review" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("conflicts with the intended action");
    expect(screen.queryByText(/APPROVED committed/)).not.toBeInTheDocument();
    expect(JSON.stringify(window.sessionStorage)).not.toContain("signed-response");
  });

  it("keeps an uncertain command in memory and checks the same ID on retry", async () => {
    const client = api();
    confirmPolicyAssertion.mockResolvedValue("{}");
    client.finishPolicyAction.mockRejectedValue(new Error("network response lost"));
    client.getPolicyOperation.mockRejectedValueOnce({ status: 404 })
      .mockResolvedValue({ ...proposal("APPROVED"), version: 2 });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }),
      { target: { value: "Independent review" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome uncertain");
    const operationId = client.finishPolicyAction.mock.calls[0][2].operationId;
    fireEvent.click(screen.getByRole("button", { name: "Check operation status" }));
    expect(await screen.findByText(/Committed receipt recovered/)).toBeInTheDocument();
    expect(client.getPolicyOperation).toHaveBeenLastCalledWith(operationId);
    expect(client.finishPolicyAction).toHaveBeenCalledTimes(1);
  });

  it("restores a read-only approval check after a browser view remount", async () => {
    const client = api();
    confirmPolicyAssertion.mockResolvedValue("signed-response");
    client.finishPolicyAction.mockRejectedValue(new Error("offline"));
    client.getPolicyOperation.mockRejectedValue({ status: 404 });
    const view = render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ }));
    fireEvent.change(screen.getByRole("textbox", { name: "Rationale" }),
      { target: { value: "Independent review" } });
    fireEvent.click(screen.getByRole("button", { name: "Approve with WebAuthn" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Outcome uncertain");
    const operationId = client.finishPolicyAction.mock.calls[0][2].operationId;
    view.unmount();
    render(<PolicyGovernancePage apiClient={client} enabled />);
    expect(await screen.findByRole("button", { name: "Check operation status" })).toBeInTheDocument();
    expect(window.sessionStorage.getItem("policy-governance-pending-operation")).toContain(operationId);
    expect(window.sessionStorage.getItem("policy-governance-pending-operation")).not.toContain("signed-response");
    expect(client.finishPolicyAction).toHaveBeenCalledTimes(1);
  });

  it("clears actor-specific selection on a session boundary remount", async () => {
    const first = api();
    const rendered = render(<PolicyGovernancePage key="reviewer" apiClient={first} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: /risk-policy · revision 1 · SUBMITTED/ }));
    expect(screen.getByText(/Policy detail/)).toBeInTheDocument();
    const second = api({ actorId: author, authorities: ["model-policy:read"] });
    rendered.rerender(<PolicyGovernancePage key="author" apiClient={second} enabled />);
    await waitFor(() => expect(second.getPolicyPage).toHaveBeenCalled());
    expect(screen.queryByText(/Policy detail/)).not.toBeInTheDocument();
  });

  it("loads a bounded next page without losing the first page", async () => {
    const client = api({ items: [proposal("DRAFT")] });
    client.getPolicyPage.mockResolvedValueOnce({ items: [proposal("DRAFT")], nextCursor: "cursor-a" })
      .mockResolvedValueOnce({ items: [{ ...proposal("SUBMITTED"), id: "proposal-2" }], nextCursor: null });
    render(<PolicyGovernancePage apiClient={client} enabled />);
    fireEvent.click(await screen.findByRole("button", { name: "Load more policies" }));
    expect(await screen.findByRole("button", { name: /risk-policy.*SUBMITTED/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /risk-policy.*DRAFT/ })).toBeInTheDocument();
    expect(client.getPolicyPage.mock.calls[1][0]).toMatchObject({ size: 25, cursor: "cursor-a" });
  });
});
