import { describe, expect, it } from "vitest";
import {
  isEmergencyAuthorizationReview, isEmergencyGrantList, isEmergencyGrantSummary,
  isEmergencyRetirementAudit, isEmergencyRetirementReceipt, isIssuedEmergencyGrant
} from "./emergencyRetirementContracts.js";
import type { EmergencyAuthorizationReview, EmergencyRetirementAudit } from "./emergencyRetirementContracts.js";

const authorizationId = "grant-1";
const proposalId = "retirement-1";
const artifactIdentity = {
  modelName: "fraud-model",
  modelVersion: "v1",
  featureContractVersion: "features-v4",
  modelArtifactSha256: "b".repeat(64)
};
const governanceScope = { institutionalScope: "CURRENT_INSTITUTION", environment: "PRODUCTION" } as const;
const review: EmergencyAuthorizationReview = {
  authorizationId,
  proposalId,
  proposalSha256: "a".repeat(64),
  artifactIdentity,
  governanceScope,
  intendedUse: "FRAUD_RISK_SCORING",
  currentState: "CHAMPION",
  currentRevision: 4,
  requiredOutcome: "RETIRED",
  reviewOperationId: "review-operation-1",
  approvalId: "approval-1",
  requesterActorId: `oidc:${"1".repeat(64)}`,
  incidentId: "case-12345",
  incidentEvidenceReference: "incident-ledger:case-12345",
  reason: "An independently confirmed incident requires immediate retirement",
  intentSha256: "c".repeat(64),
  createdAt: "2026-10-23T12:00:00Z",
  expiresAt: "2026-10-23T12:05:00Z",
  status: "REQUESTED"
};

function audit(): EmergencyRetirementAudit {
  const eventBase = {
    authorizationId,
    proposalId,
    issuer: "https://identity.example.test",
    subject: "requester-subject",
    intentSha256: "c".repeat(64),
    incidentId: "case-12345"
  };
  return {
    authorizationId,
    proposalId,
    incidentId: "case-12345",
    incidentEvidenceReference: "incident-ledger:case-12345",
    reason: "An independently confirmed incident requires immediate retirement",
    reasonSha256: "d".repeat(64),
    authorizationRationale: "The independent incident record confirms immediate risk",
    transition: {
      artifactIdentity,
      governanceScope,
      intendedUse: "FRAUD_RISK_SCORING",
      sourceState: "CHAMPION",
      expectedRevision: 4,
      requestedTargetState: "RETIRED",
      operationId: "review-operation-1"
    },
    currentState: "CHAMPION",
    currentRevision: 4,
    requesterActorId: `oidc:${"1".repeat(64)}`,
    authorizedByActorId: `oidc:${"2".repeat(64)}`,
    reviewOperationId: "review-operation-1",
    intentSha256: "c".repeat(64),
    status: "CONSUMED",
    createdAt: "2026-10-23T12:00:00Z",
    expiresAt: "2026-10-23T12:05:00Z",
    authorizedAt: "2026-10-23T12:01:00Z",
    consumedAt: "2026-10-23T12:02:00Z",
    revokedAt: null,
    proofStatus: "INDEPENDENT_AUTHORIZATION_AND_RETIREMENT_COMMITTED",
    events: [
      { ...eventBase, id: "grant-1:requested", action: "REQUESTED", actorId: `oidc:${"1".repeat(64)}`, occurredAt: "2026-10-23T12:00:00Z" },
      { ...eventBase, id: "grant-1:authorized", action: "AUTHORIZED", actorId: `oidc:${"2".repeat(64)}`, occurredAt: "2026-10-23T12:01:00Z" },
      { ...eventBase, id: "grant-1:consumed", action: "CONSUMED", actorId: `oidc:${"1".repeat(64)}`, occurredAt: "2026-10-23T12:02:00Z" }
    ],
    incidentEvidenceState: "INDEPENDENT_HUMAN_ATTESTATION",
    requesterAcr: "urn:example:phishing-resistant",
    requesterAuthenticatedAt: "2026-10-23T11:59:30Z",
    authorizerAcr: "urn:example:phishing-resistant",
    authorizerAuthenticatedAt: "2026-10-23T12:00:30Z",
    authorizationEvidenceSha256: "e".repeat(64)
  };
}

describe("emergency retirement response contracts", () => {
  it("binds request receipts and one-time claims to the requested authorization and proposal", () => {
    const summary = { authorizationId, proposalId, status: "REQUESTED", expiresAt: review.expiresAt };
    expect(isEmergencyGrantSummary(summary, { authorizationId, proposalId, status: "REQUESTED" })).toBe(true);
    expect(isEmergencyGrantSummary({ ...summary, proposalId: "other-proposal" }, { proposalId })).toBe(false);
    expect(isIssuedEmergencyGrant({ authorizationId, token: "one-use-secret", expiresAt: review.expiresAt }, authorizationId)).toBe(true);
    expect(isIssuedEmergencyGrant({ authorizationId: "other-grant", token: "one-use-secret", expiresAt: review.expiresAt }, authorizationId)).toBe(false);
  });

  it("requires exact production identity and a retirement outcome before an authorizer can review", () => {
    expect(isEmergencyAuthorizationReview(review, authorizationId)).toBe(true);
    expect(isEmergencyAuthorizationReview({ ...review, authorizationId: "other-grant" }, authorizationId)).toBe(false);
    expect(isEmergencyAuthorizationReview({ ...review, governanceScope: { ...governanceScope, institutionalScope: "bank" } }, authorizationId)).toBe(false);
    expect(isEmergencyAuthorizationReview({ ...review, requiredOutcome: "CHAMPION" }, authorizationId)).toBe(false);
    expect(isEmergencyAuthorizationReview({ ...review, expiresAt: "2026-10-23T12:06:00Z" }, authorizationId)).toBe(false);
  });

  it("requires internally bound audit events and committed proof for a consumed grant", () => {
    const committed = audit();
    expect(isEmergencyRetirementAudit(committed, authorizationId)).toBe(true);
    expect(isEmergencyRetirementAudit({ ...committed, authorizationId: "other-grant" }, authorizationId)).toBe(false);
    expect(isEmergencyRetirementAudit({ ...committed, events: committed.events.map((event) => ({ ...event, intentSha256: "f".repeat(64) })) }, authorizationId)).toBe(false);
    expect(isEmergencyRetirementAudit({ ...committed, proofStatus: "NO_COMMITTED_EMERGENCY_RETIREMENT_PROOF" }, authorizationId)).toBe(false);
  });

  it("keeps incident grant discovery bounded and verifies retirement receipts", () => {
    expect(isEmergencyGrantList({
      grants: [{ authorizationId, proposalId, status: "CLAIMED", expiresAt: review.expiresAt }], hasMore: false
    })).toBe(true);
    expect(isEmergencyGrantList({ grants: [{ authorizationId, proposalId, status: "CONSUMED", expiresAt: review.expiresAt }], hasMore: false })).toBe(false);
    expect(isEmergencyGrantList({ grants: [], hasMore: true }, true)).toBe(true);
    expect(isEmergencyRetirementReceipt({ proposalId, requestedTargetState: "RETIRED", reviewStatus: "APPROVED", reviewOutcome: "APPROVED" }, proposalId)).toBe(true);
    expect(isEmergencyRetirementReceipt({ proposalId, requestedTargetState: "RETIRED", reviewStatus: "PENDING", reviewOutcome: null }, proposalId)).toBe(false);
  });
});
