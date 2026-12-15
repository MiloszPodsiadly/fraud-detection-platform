import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { emptyPolicyDraft, normalizedPolicyDraft, PolicyDraftWizard, validExactDecimal, validatePolicyDraft } from "./PolicyDraftWizard.js";

const schema = [{ criterion: "FALSE_POSITIVE_RATE", requiredThresholdKeys: ["maximumRate"],
  evidenceSource: "exact-evidence", metricSemantics: "false positives / negatives",
  populationDefinition: "labeled records", denominatorDefinition: "negative labels",
  nonWaivable: false }];
const approvers = [{ actorId: "oidc:mandated-reviewer", displayName: "Mandated reviewer",
  institutionalScope: "CURRENT_INSTITUTION", environment: "TEST", intendedUse: "FRAUD_RISK_SCORING",
  mandateValidUntil: "2027-01-01T00:00:00Z" }];

describe("institutional policy draft wizard", () => {
  it("starts with backend criterion structure but invents no metric, PASS result or approval", () => {
    const draft = emptyPolicyDraft(schema);
    expect(draft.criteria).toHaveLength(1);
    expect(draft.criteria[0].thresholds).toEqual({ maximumRate: "" });
    expect(draft.criteria[0].maximumEvidenceAgeSeconds).toBe("");
    expect(draft.intendedApproverActorId).toBe("");
    expect(draft.approvalReference).toBe("");
    expect(validatePolicyDraft(draft, schema, [])).toContain(
      "FALSE_POSITIVE_RATE: maximumRate needs a plain, nonnegative exact decimal (up to 34 digits and 24 fractional places).");
  });

  it("rejects an approver missing from the authorized scoped directory", () => {
    const draft = { ...emptyPolicyDraft(schema), intendedApproverActorId: "oidc:alien" };
    expect(validatePolicyDraft(draft, schema, [])).toContain(
      "Select a currently eligible independent approver.");
  });

  it("sends exact decimal text to the server without Number conversion", () => {
    const value = "0.12345678901234567890";
    const draft = emptyPolicyDraft(schema);
    draft.criteria[0].thresholds.maximumRate = value;
    expect(normalizedPolicyDraft(draft).criteria[0].thresholds.maximumRate).toBe(value);
    for (const valid of [value, "0", "1", "0.000000000000000000000001", "1234567890123456789012345678901234"])
      expect(validExactDecimal(valid)).toBe(true);
    for (const invalid of ["-0", "-1", "1.1e-2", "1,2", "", "NaN", "Infinity",
      "0.0000000000000000000000001", "12345678901234567890123456789012345"])
      expect(validExactDecimal(invalid)).toBe(false);
  });

  it("keeps draft save as an explicit final step after setup, criteria and review", () => {
    const draft = {
      ...emptyPolicyDraft(schema), policyId: "fraud-policy", revision: 1,
      intendedApproverActorId: approvers[0].actorId, approvalReference: "CASE-42",
      effectiveFromInclusive: "2027-01-01T00:00:00Z", effectiveToExclusive: "2027-02-01T00:00:00Z",
      criteria: [{ ...emptyPolicyDraft(schema).criteria[0], thresholds: { maximumRate: "0.01" }, maximumEvidenceAgeSeconds: "3600" }]
    };
    const onSave = vi.fn();
    render(<PolicyDraftWizard draft={draft} onChange={vi.fn()} schema={schema} approvers={approvers}
      savedDraft={null} busy={false} onSave={onSave} />);

    expect(screen.getByRole("button", { name: /Policy setup/ })).toHaveAttribute("aria-current", "step");
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByText("Evaluation criteria and policy limits")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Save draft" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("heading", { name: "Draft summary" })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));
    expect(onSave).toHaveBeenCalledOnce();
    expect(onSave.mock.calls[0][0].criteria[0].thresholds.maximumRate).toBe("0.01");
  });

  it("keeps an invalid draft on the review step and reports validation without saving", () => {
    const onSave = vi.fn();
    render(<PolicyDraftWizard draft={emptyPolicyDraft(schema)} onChange={vi.fn()} schema={schema} approvers={[]}
      savedDraft={null} busy={false} onSave={onSave} />);
    fireEvent.click(screen.getByRole("button", { name: /Review and save/ }));
    fireEvent.click(screen.getByRole("button", { name: "Save draft" }));

    expect(screen.getByRole("alert", { name: "Policy draft validation errors" })).toBeInTheDocument();
    expect(onSave).not.toHaveBeenCalled();
  });
});
