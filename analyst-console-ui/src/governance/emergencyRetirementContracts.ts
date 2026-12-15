import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { isPlainObject, isSha256 } from "./modelEvaluationGovernanceValidation.js";

const GRANT_STATUSES = ["REQUESTED", "AUTHORIZED", "CLAIMED", "CONSUMED", "REVOKED"] as const;
const ACTIVE_GRANT_STATUSES = ["REQUESTED", "AUTHORIZED", "CLAIMED"] as const;
const LIFECYCLE_STATES = ["CANDIDATE", "CHALLENGER", "SHADOW_APPROVED", "PROMOTION_RECOMMENDED", "CHAMPION", "RETIRED", "REJECTED"] as const;
const ENVIRONMENTS = ["DEVELOPMENT", "TEST", "PRODUCTION"] as const;
const AUDIT_ACTIONS = ["REQUESTED", "AUTHORIZED", "CLAIMED", "CONSUMED", "REVOKED"] as const;

export type EmergencyGrantStatus = (typeof GRANT_STATUSES)[number];

export interface EmergencyRetirementRequestCommand {
  authorizationId: string;
  reviewOperationId: string;
  approvalId: string;
  incidentId: string;
  incidentEvidenceReference: string;
  reason: string;
}

export interface EmergencyRetirementAuthorizationCommand {
  intentSha256: string;
  incidentEvidenceReference: string;
  authorizationRationale: string;
}

export interface EmergencyAffectedSelector {
  actorId: string | null;
  incidentId: string | null;
}

export interface EmergencyGrantSummary {
  authorizationId: string;
  proposalId: string;
  status: EmergencyGrantStatus;
  expiresAt: string;
}

export interface IssuedEmergencyGrant extends Pick<EmergencyGrantSummary, "authorizationId" | "expiresAt"> {
  token: string;
}

export interface EmergencyGrantList {
  grants: EmergencyGrantSummary[];
  hasMore: boolean;
}

export interface EmergencyArtifactIdentity {
  modelName: string;
  modelVersion: string;
  featureContractVersion: string;
  modelArtifactSha256: string;
}

export interface EmergencyAuthorizationReview {
  authorizationId: string;
  proposalId: string;
  proposalSha256: string;
  artifactIdentity: EmergencyArtifactIdentity;
  governanceScope: { institutionalScope: "CURRENT_INSTITUTION"; environment: (typeof ENVIRONMENTS)[number] };
  intendedUse: "FRAUD_RISK_SCORING";
  currentState: (typeof LIFECYCLE_STATES)[number];
  currentRevision: number;
  requiredOutcome: "RETIRED";
  reviewOperationId: string;
  approvalId: string;
  requesterActorId: string;
  incidentId: string;
  incidentEvidenceReference: string;
  reason: string;
  intentSha256: string;
  createdAt: string;
  expiresAt: string;
  status: EmergencyGrantStatus;
}

interface EmergencyAuditEvent {
  id: string;
  authorizationId: string;
  proposalId: string;
  action: (typeof AUDIT_ACTIONS)[number];
  actorId: string;
  issuer: string;
  subject: string;
  intentSha256: string;
  incidentId: string;
  occurredAt: string;
}

interface EmergencyTransition {
  artifactIdentity: EmergencyArtifactIdentity;
  governanceScope: EmergencyAuthorizationReview["governanceScope"];
  intendedUse: "FRAUD_RISK_SCORING";
  sourceState: (typeof LIFECYCLE_STATES)[number];
  expectedRevision: number;
  requestedTargetState: "RETIRED";
  operationId: string;
}

export interface EmergencyRetirementAudit {
  authorizationId: string;
  proposalId: string;
  incidentId: string;
  incidentEvidenceReference: string;
  reason: string;
  reasonSha256: string;
  authorizationRationale: string | null;
  transition: EmergencyTransition;
  currentState: (typeof LIFECYCLE_STATES)[number];
  currentRevision: number;
  requesterActorId: string;
  authorizedByActorId: string | null;
  reviewOperationId: string;
  intentSha256: string;
  status: EmergencyGrantStatus;
  createdAt: string;
  expiresAt: string;
  authorizedAt: string | null;
  consumedAt: string | null;
  revokedAt: string | null;
  proofStatus: "INDEPENDENT_AUTHORIZATION_AND_RETIREMENT_COMMITTED" | "NO_COMMITTED_EMERGENCY_RETIREMENT_PROOF";
  events: EmergencyAuditEvent[];
  incidentEvidenceState: "INCIDENT_REFERENCE_DECLARED" | "INDEPENDENT_HUMAN_ATTESTATION";
  requesterAcr: string | null;
  requesterAuthenticatedAt: string | null;
  authorizerAcr: string | null;
  authorizerAuthenticatedAt: string | null;
  authorizationEvidenceSha256: string | null;
}

export interface EmergencyRetirementReceipt {
  proposalId: string;
  requestedTargetState: "RETIRED";
  reviewStatus: "APPROVED";
  reviewOutcome: "APPROVED";
}

export function isEmergencyGrantSummary(
  value: unknown,
  expected: { authorizationId?: string; proposalId?: string; status?: EmergencyGrantStatus } = {}
): value is EmergencyGrantSummary {
  return isPlainObject(value) && isNonblank(value.authorizationId) && isNonblank(value.proposalId)
    && isGrantStatus(value.status) && isCanonicalUtcTimestamp(value.expiresAt)
    && (!expected.authorizationId || value.authorizationId === expected.authorizationId)
    && (!expected.proposalId || value.proposalId === expected.proposalId)
    && (!expected.status || value.status === expected.status);
}

export function isIssuedEmergencyGrant(value: unknown, authorizationId: string): value is IssuedEmergencyGrant {
  return isPlainObject(value) && value.authorizationId === authorizationId && isNonblank(value.token)
    && isCanonicalUtcTimestamp(value.expiresAt);
}

export function isEmergencyGrantList(value: unknown, revoked = false): value is EmergencyGrantList {
  const allowed = revoked ? ["REVOKED"] : ACTIVE_GRANT_STATUSES;
  return isPlainObject(value) && typeof value.hasMore === "boolean" && Array.isArray(value.grants)
    && value.grants.length <= 100
    && value.grants.every((grant: unknown) => isEmergencyGrantSummary(grant)
      && allowed.some((status) => status === grant.status));
}

export function isEmergencyAuthorizationReview(
  value: unknown, authorizationId: string
): value is EmergencyAuthorizationReview {
  return isPlainObject(value) && value.authorizationId === authorizationId && isNonblank(value.proposalId)
    && isSha256(value.proposalSha256) && isArtifactIdentity(value.artifactIdentity)
    && isGovernanceScope(value.governanceScope) && value.intendedUse === "FRAUD_RISK_SCORING"
    && isLifecycleState(value.currentState) && isNonnegativeInteger(value.currentRevision)
    && value.requiredOutcome === "RETIRED" && isNonblank(value.reviewOperationId) && isNonblank(value.approvalId)
    && isNonblank(value.requesterActorId) && isNonblank(value.incidentId)
    && isNonblank(value.incidentEvidenceReference) && isNonblank(value.reason)
    && isSha256(value.intentSha256) && isCanonicalUtcTimestamp(value.createdAt)
    && isCanonicalUtcTimestamp(value.expiresAt) && isFiveMinuteGrant(value.createdAt, value.expiresAt)
    && isGrantStatus(value.status);
}

export function isEmergencyRetirementAudit(
  value: unknown, authorizationId: string
): value is EmergencyRetirementAudit {
  if (!isPlainObject(value)) return false;
  const rawEvents = value.events;
  if (!Array.isArray(rawEvents)) return false;
  const events: EmergencyAuditEvent[] = [];
  for (const event of rawEvents) {
    if (!isEmergencyAuditEvent(event, value)) return false;
    events.push(event);
  }
  if (value.authorizationId !== authorizationId || !isNonblank(value.proposalId)
      || !isNonblank(value.incidentId) || !isNonblank(value.incidentEvidenceReference)
      || !isNonblank(value.reason) || !isSha256(value.reasonSha256)
      || !(value.authorizationRationale === null || isNonblank(value.authorizationRationale))
      || !isEmergencyTransition(value.transition) || !isLifecycleState(value.currentState)
      || !isNonnegativeInteger(value.currentRevision) || !isNonblank(value.requesterActorId)
      || !(value.authorizedByActorId === null || isNonblank(value.authorizedByActorId))
      || !isNonblank(value.reviewOperationId) || !isSha256(value.intentSha256) || !isGrantStatus(value.status)
      || !isCanonicalUtcTimestamp(value.createdAt) || !isCanonicalUtcTimestamp(value.expiresAt)
      || !isFiveMinuteGrant(value.createdAt, value.expiresAt) || !isNullableTimestamp(value.authorizedAt)
      || !isNullableTimestamp(value.consumedAt) || !isNullableTimestamp(value.revokedAt)
      || (value.proofStatus !== "INDEPENDENT_AUTHORIZATION_AND_RETIREMENT_COMMITTED"
        && value.proofStatus !== "NO_COMMITTED_EMERGENCY_RETIREMENT_PROOF")
      || events.length > 5
      || (value.incidentEvidenceState !== "INCIDENT_REFERENCE_DECLARED"
        && value.incidentEvidenceState !== "INDEPENDENT_HUMAN_ATTESTATION")
      || !isNullableNonblank(value.requesterAcr) || !isNullableTimestamp(value.requesterAuthenticatedAt)
      || !isNullableNonblank(value.authorizerAcr) || !isNullableTimestamp(value.authorizerAuthenticatedAt)
      || !isNullableSha256(value.authorizationEvidenceSha256)) {
    return false;
  }

  const hasAction = (action: string, actorId?: string | null) => events.some((event) =>
    event.action === action && (!actorId || event.actorId === actorId));
  if (!hasAction("REQUESTED", value.requesterActorId)) return false;
  if (value.authorizedAt !== null && (!value.authorizedByActorId || !hasAction("AUTHORIZED", value.authorizedByActorId))) return false;
  if (value.consumedAt !== null && !hasAction("CONSUMED", value.requesterActorId)) return false;
  if (value.revokedAt !== null && !hasAction("REVOKED")) return false;
  return value.proofStatus === "INDEPENDENT_AUTHORIZATION_AND_RETIREMENT_COMMITTED"
    ? value.status === "CONSUMED" && value.incidentEvidenceState === "INDEPENDENT_HUMAN_ATTESTATION"
      && value.authorizedAt !== null && value.consumedAt !== null
    : value.status !== "CONSUMED";
}

export function isEmergencyRetirementReceipt(value: unknown, proposalId: string): value is EmergencyRetirementReceipt {
  return isPlainObject(value) && value.proposalId === proposalId && value.requestedTargetState === "RETIRED"
    && value.reviewStatus === "APPROVED" && value.reviewOutcome === "APPROVED";
}

function isEmergencyTransition(value: unknown): value is EmergencyTransition {
  return isPlainObject(value) && isArtifactIdentity(value.artifactIdentity) && isGovernanceScope(value.governanceScope)
    && value.intendedUse === "FRAUD_RISK_SCORING" && isLifecycleState(value.sourceState)
    && isNonnegativeInteger(value.expectedRevision) && value.requestedTargetState === "RETIRED"
    && isNonblank(value.operationId);
}

function isEmergencyAuditEvent(value: unknown, audit: Record<string, unknown>): value is EmergencyAuditEvent {
  return isPlainObject(value) && isNonblank(value.id) && value.authorizationId === audit.authorizationId
    && value.proposalId === audit.proposalId && AUDIT_ACTIONS.some((action) => action === value.action)
    && isNonblank(value.actorId) && isNonblank(value.issuer) && isNonblank(value.subject)
    && value.intentSha256 === audit.intentSha256 && value.incidentId === audit.incidentId
    && isCanonicalUtcTimestamp(value.occurredAt);
}

function isArtifactIdentity(value: unknown): value is EmergencyArtifactIdentity {
  return isPlainObject(value) && isBoundedIdentifier(value.modelName, 64) && isBoundedIdentifier(value.modelVersion, 64)
    && isBoundedIdentifier(value.featureContractVersion, 96) && isSha256(value.modelArtifactSha256);
}

function isGovernanceScope(value: unknown): value is EmergencyAuthorizationReview["governanceScope"] {
  return isPlainObject(value) && value.institutionalScope === "CURRENT_INSTITUTION"
    && ENVIRONMENTS.some((environment) => environment === value.environment);
}

function isLifecycleState(value: unknown): value is (typeof LIFECYCLE_STATES)[number] {
  return LIFECYCLE_STATES.some((state) => state === value);
}

function isGrantStatus(value: unknown): value is EmergencyGrantStatus {
  return GRANT_STATUSES.some((status) => status === value);
}

function isBoundedIdentifier(value: unknown, maxLength: number): value is string {
  return isNonblank(value) && value.length <= maxLength && /^[A-Za-z0-9._-]+$/.test(value);
}

function isNonblank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isFiveMinuteGrant(createdAt: string, expiresAt: string): boolean {
  return isOrderedCanonicalUtcTimestamp(createdAt, expiresAt)
    && Date.parse(expiresAt) - Date.parse(createdAt) === 5 * 60 * 1000;
}

function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || isCanonicalUtcTimestamp(value);
}

function isNullableNonblank(value: unknown): value is string | null {
  return value === null || isNonblank(value);
}

function isNullableSha256(value: unknown): value is string | null {
  return value === null || isSha256(value);
}
