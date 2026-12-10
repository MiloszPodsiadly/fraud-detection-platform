import { isCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { isPlainObject, isSha256 } from "./modelEvaluationGovernanceValidation.js";
import { POLICY_STATES } from "./policyGovernanceContracts.js";
import type { PolicyState } from "./policyGovernanceContracts.js";

const JOB_STATES = ["PENDING", "CLAIMED", "PUBLISHED", "RETRYABLE", "BLOCKED"] as const;
const CLASSIFICATIONS = [
  "COMMITTED_EXACT", "NO_COMMIT_PROVEN", "IMMUTABLE_CONFLICT", "INCOMPLETE_OR_UNAVAILABLE_EVIDENCE", "OUTCOME_UNKNOWN"
] as const;

type JobState = typeof JOB_STATES[number];
type Classification = typeof CLASSIFICATIONS[number];
type SignatureStatus = "VERIFIED" | "REJECTED" | "UNAVAILABLE";
type ApprovalEvidenceStatus = "APPROVAL_EVIDENCE_VERIFIED" | "UNVERIFIED" | "UNAVAILABLE";

export type PolicyPublicationStatus = {
  state: "PUBLISHED";
  requestId: string;
  policySha256: string;
  publishedAt: string;
  verificationStatus: "FULLY_AUTHORIZED" | "UNVERIFIED" | "UNAVAILABLE";
  verificationReason: string;
  signatureStatus: SignatureStatus;
  approvalEvidenceStatus: ApprovalEvidenceStatus;
  failureCode: null;
} | {
  state: Exclude<JobState, "PUBLISHED"> | "NOT_REQUESTED";
  requestId: string | null;
  policySha256: null;
  publishedAt: null;
  verificationStatus: "UNAVAILABLE";
  verificationReason: "NOT_PUBLISHED" | "NO_PUBLICATION";
  signatureStatus: null;
  approvalEvidenceStatus: null;
  failureCode: string | null;
};

interface PublishedReceipt {
  policyId: string;
  revision: number;
  canonicalSha256: string;
  publishedAt: string;
}

interface OperatorEvent {
  operationId: string;
  publicationRequestId: string;
  proposalId: string;
  actorId: string;
  draftSha256: string;
}

interface RecoveryEvent extends OperatorEvent {
  requestedAt: string;
  previousFailureCode: string | null;
  previousAttempts: number;
}

interface ReconciliationEvent extends OperatorEvent {
  reconciledAt: string;
  policyCanonicalSha256: string;
  publishedAt: string;
}

interface AttemptEvent {
  id: string;
  publicationRequestId: string;
  attempt: number;
  failureCode: string | null;
  outcome: string;
}

export interface PolicyPublicationRecovery {
  publicationRequestId: string;
  draftSha256: string;
  state: JobState;
  proposalState: PolicyState;
  attempts: number;
  recoveryCount: number;
  reconciliationCount: number;
  classification: Classification;
  classificationDiagnostic: string;
  alreadyCommitted: boolean;
  retrySafe: boolean;
  reconcileSafe: boolean;
  publicationReceipt: PublishedReceipt | null;
  attemptHistory: AttemptEvent[];
  recoveryHistory: RecoveryEvent[];
  reconciliationHistory: ReconciliationEvent[];
}

export interface PolicyPublicationIdentity {
  publicationRequestId?: string | null;
  draftSha256?: string;
}

export interface PolicyPublicationOperation extends PolicyPublicationIdentity {
  kind: "recovery" | "reconciliation";
  operationId: string;
  proposalId: string;
  actorId: string;
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCount(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

export function isPolicyPublicationStatus(value: unknown, requestId?: string | null): value is PolicyPublicationStatus {
  if (!isPlainObject(value) || (requestId && value.requestId !== requestId)) return false;
  if (value.state === "PUBLISHED") {
    const signatureVerified = value.signatureStatus === "VERIFIED";
    const approvalVerified = value.approvalEvidenceStatus === "APPROVAL_EVIDENCE_VERIFIED";
    return isText(value.requestId) && isSha256(value.policySha256) && isCanonicalUtcTimestamp(value.publishedAt)
      && (signatureVerified || value.signatureStatus === "REJECTED" || value.signatureStatus === "UNAVAILABLE")
      && (approvalVerified || value.approvalEvidenceStatus === "UNVERIFIED" || value.approvalEvidenceStatus === "UNAVAILABLE")
      && (value.verificationStatus === "UNVERIFIED" || value.verificationStatus === "UNAVAILABLE"
        || (value.verificationStatus === "FULLY_AUTHORIZED" && signatureVerified && approvalVerified))
      && isText(value.verificationReason) && value.failureCode === null;
  }
  const requested = value.state !== "NOT_REQUESTED";
  return (requested ? JOB_STATES.some((state) => state === value.state) && isText(value.requestId) : value.requestId === null)
    && value.verificationStatus === "UNAVAILABLE" && value.verificationReason === (requested ? "NOT_PUBLISHED" : "NO_PUBLICATION")
    && value.policySha256 === null && value.publishedAt === null && value.signatureStatus === null
    && value.approvalEvidenceStatus === null && (value.failureCode === null || (requested && isText(value.failureCode)));
}

function isPublishedReceipt(value: unknown): value is PublishedReceipt {
  return isPlainObject(value) && isText(value.policyId) && isCount(value.revision) && value.revision > 0
    && isSha256(value.canonicalSha256) && isCanonicalUtcTimestamp(value.publishedAt);
}

export function isPolicyPublicationRecovery(
  value: unknown, proposalId: string, expected: PolicyPublicationIdentity
): value is PolicyPublicationRecovery {
  if (!isPlainObject(value) || !isText(value.publicationRequestId) || !isSha256(value.draftSha256)
      || (expected.publicationRequestId && value.publicationRequestId !== expected.publicationRequestId)
      || (expected.draftSha256 && value.draftSha256 !== expected.draftSha256)
      || !JOB_STATES.some((state) => state === value.state) || !POLICY_STATES.some((state) => state === value.proposalState)
      || !isCount(value.attempts) || !isCount(value.recoveryCount) || !isCount(value.reconciliationCount)
      || !CLASSIFICATIONS.some((classification) => classification === value.classification)
      || !isText(value.classificationDiagnostic)
      || typeof value.retrySafe !== "boolean" || typeof value.reconcileSafe !== "boolean") return false;

  const exact = value.classification === "COMMITTED_EXACT";
  if (value.alreadyCommitted !== exact || (exact ? !isPublishedReceipt(value.publicationReceipt) : value.publicationReceipt !== null)
      || (value.retrySafe && value.classification !== "NO_COMMIT_PROVEN") || (value.reconcileSafe && !exact)) return false;
  const { publicationRequestId, draftSha256 } = value;
  const isOperatorEvent = (event: unknown): event is OperatorEvent & Record<string, unknown> =>
    isPlainObject(event) && event.publicationRequestId === publicationRequestId && event.proposalId === proposalId
    && event.draftSha256 === draftSha256 && isText(event.operationId) && isText(event.actorId);
  return Array.isArray(value.attemptHistory) && value.attemptHistory.every((event: unknown) =>
    isPlainObject(event) && event.publicationRequestId === publicationRequestId && isText(event.id)
    && isCount(event.attempt) && event.attempt > 0 && isText(event.outcome) && (event.failureCode === null || isText(event.failureCode))
  ) && Array.isArray(value.recoveryHistory) && value.recoveryHistory.every((event: unknown) =>
    isOperatorEvent(event) && isCanonicalUtcTimestamp(event.requestedAt) && isCount(event.previousAttempts)
    && (event.previousFailureCode === null || isText(event.previousFailureCode))
  ) && Array.isArray(value.reconciliationHistory) && value.reconciliationHistory.every((event: unknown) =>
    isOperatorEvent(event) && isCanonicalUtcTimestamp(event.reconciledAt)
    && isCanonicalUtcTimestamp(event.publishedAt) && isSha256(event.policyCanonicalSha256)
  );
}

export function policyPublicationOutcome(
  result: PolicyPublicationRecovery | undefined, operation: PolicyPublicationOperation
): "queued" | "reconciled" | null {
  if (!result || (operation.publicationRequestId && operation.publicationRequestId !== result.publicationRequestId)
      || (operation.draftSha256 && operation.draftSha256 !== result.draftSha256)) return null;
  const matches = (event: OperatorEvent) => event.operationId === operation.operationId
    && event.actorId === operation.actorId && event.proposalId === operation.proposalId
    && event.publicationRequestId === result.publicationRequestId && event.draftSha256 === result.draftSha256;
  const receipt = result.publicationReceipt;
  if (result.state === "PUBLISHED" && result.classification === "COMMITTED_EXACT" && receipt
      && result.reconciliationHistory.some((event) => matches(event) && event.policyCanonicalSha256 === receipt.canonicalSha256
        && event.publishedAt === receipt.publishedAt)) return "reconciled";
  return operation.kind === "recovery" && result.recoveryHistory.some(matches) ? "queued" : null;
}
