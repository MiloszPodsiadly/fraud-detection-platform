import { isCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { isPlainObject, isSha256 } from "./modelEvaluationGovernanceValidation.js";
import { isPolicyActor } from "./policyGovernanceContracts.js";

const GRANT_PURPOSES = [
  "FIRST", "ADDITIONAL", "LOST_DEVICE_RECOVERY", "COMPROMISE_RECOVERY",
  "LOST_DEVICE_REVOCATION", "COMPROMISE_REVOCATION"
] as const;
const GRANT_STATES = ["REQUESTED", "APPROVED", "CLAIMED", "CONSUMED", "REJECTED", "EXPIRED", "REVOKED"] as const;
const REGISTRIES = ["ONLINE_ACTORS", "APPROVAL_KEYS", "ISSUER_KEYS"] as const;
const TRUST_ACTIONS = ["GRANT", "ADD", "ROTATE", "RETIRE", "REVOKE"] as const;
const ENVIRONMENTS = ["DEVELOPMENT", "TEST", "PRODUCTION"] as const;

export type GrantPurpose = (typeof GRANT_PURPOSES)[number];
export type GrantState = (typeof GRANT_STATES)[number];
export type PolicyTrustRegistry = (typeof REGISTRIES)[number];
export type PolicyTrustAction = (typeof TRUST_ACTIONS)[number];
export type PolicyTrustEnvironment = (typeof ENVIRONMENTS)[number];

export interface PolicySecurityActor {
  actorId: string;
  issuer: string;
  subject: string;
  authorities: string[];
}

export interface PolicySecurityOperations {
  blockedPublicationJobs: number | null;
  signingWorkerAvailability: string;
  mongoTransactionReadiness: string;
  oidcWebAuthnConfiguration: string;
  trustRegistryConsistency: string;
  checkedAt: string;
}

export interface PolicyCredential {
  credentialId: string;
  createdAt: string;
  updatedAt: string | null;
  status: string;
  label: string | null;
}

export interface PolicyCredentialSecurityEvent {
  id: string;
  action: string;
  targetActorId: string | null;
  targetIssuer: string | null;
  targetSubject: string | null;
  actorId: string;
  reviewerActorId: string | null;
  approvalReference: string | null;
  credentialId: string | null;
  occurredAt: string;
  grantId: string | null;
  operationId: string | null;
  reason: string | null;
  caseReference: string | null;
  originalApprovalReference: string | null;
  revocationKind: "ADMINISTRATIVE" | "SECURITY_INCIDENT" | null;
}

export interface WebAuthnCeremony {
  challengeId: string;
  optionsJson: string;
  expiresAt: string;
}

export interface CredentialGrantView {
  requestId: string;
  purpose: GrantPurpose;
  caseReference: string;
  expiresAt: string;
  alreadyClaimed: boolean;
}

export interface CredentialGrantRequestSummary {
  requestId: string;
  purpose: GrantPurpose;
  expiresAt: string;
}

export interface IssuedCredentialGrant {
  requestId: string;
  token: string;
  expiresAt: string;
}

export interface CredentialGrantReviewResult {
  requestId: string;
  decision: "APPROVE" | "REJECT";
  expiresAt: string;
}

export interface CredentialGrantReview {
  requestId: string;
  purpose: GrantPurpose;
  targetIssuer: string;
  targetSubject: string;
  requestedBy: string;
  caseReference: string;
  expiresAt: string;
  approved: boolean;
  rejected: boolean;
  reviewOperationId: string | null;
  reviewedBy: string | null;
}

export interface CredentialGrantEvent {
  action: string;
  actorId: string;
  reviewerActorId: string | null;
  occurredAt: string;
  operationId: string | null;
  reason: string | null;
  caseReference: string | null;
}

export interface CredentialGrantStatus {
  requestId: string;
  state: GrantState;
  purpose: GrantPurpose;
  targetIssuer: string;
  targetSubject: string;
  requestedBy: string;
  approvedBy: string | null;
  caseReference: string;
  approvalReference: string | null;
  expiresAt: string;
  consumedAt: string | null;
  credentialId: string | null;
  revokedAt: string | null;
  revokedBy: string | null;
  revocationReason: string | null;
  revocationCaseReference: string | null;
  revocationOperationId: string | null;
  revocationKind: "ADMINISTRATIVE" | "SECURITY_INCIDENT" | null;
  history: CredentialGrantEvent[];
}

export interface IncidentGrantPage {
  grants: CredentialGrantStatus[];
  nextAfterId: string | null;
}

export interface PolicyTrustIntent {
  registry: PolicyTrustRegistry;
  action: PolicyTrustAction;
  targetIdentity: string;
  keyId: string | null;
  publicKeySha256: string | null;
  publicKeySpkiBase64: string | null;
  roles: string[];
  environment: PolicyTrustEnvironment;
  intendedUse: "FRAUD_RISK_SCORING";
  requestedGeneration: number;
  candidateRegistrySha256: string | null;
  caseReference: string;
  targetIssuer: string | null;
  targetSubject: string | null;
  displayName: string | null;
  validFrom: string | null;
  validUntil: string | null;
  replacesKeyId: string | null;
  retireAt: string | null;
}

export interface PolicyTrustEntry {
  identity?: string | null;
  issuerIdentity?: string | null;
  actorId?: string | null;
  keyId?: string | null;
  publicKeySha256?: string | null;
  displayName?: string | null;
  status?: string | null;
  roles?: string[];
  environments?: string[];
  institutionalScopes?: string[];
  intendedUses?: string[];
  validFrom?: string | null;
  validUntil?: string | null;
}

export interface PolicyTrustDiff {
  action: string;
  targetIdentity: string;
  keyId: string | null;
  existingEntry: PolicyTrustEntry | null;
  proposedEntry: PolicyTrustEntry | null;
  updatedExistingEntry: PolicyTrustEntry | null;
  removedAuthorities: string[];
  addedAuthorities: string[];
  baseGeneration: number;
  candidateGeneration: number;
  candidateSha256: string;
}

export interface PolicyTrustRegistryView {
  registry: PolicyTrustRegistry;
  status: string;
  generation: number | null;
  digestSha256: string | null;
  rollbackFloor: number;
  entries: PolicyTrustEntry[];
}

export interface PolicyTrustChange {
  id: string;
  intent: PolicyTrustIntent;
  intentSha256: string;
  baseGeneration: number;
  baseRegistrySha256: string;
  candidateSha256: string;
  affectsProduction: boolean;
  requestedBy: string;
  requesterCredentialId: string;
  requestAssertionSha256: string;
  requestProofId: string;
  requestedAt: string;
  status: string;
  reviewedBy: string | null;
  reviewerCredentialId: string | null;
  reviewAssertionSha256: string | null;
  reviewProofId: string | null;
  reviewedAt: string | null;
}

export interface PolicyTrustAuditEvent {
  id: string;
  requestId: string;
  action: string;
  actorId: string;
  intentSha256: string;
  assertionSha256: string;
  proofId: string;
  occurredAt: string;
}

export interface PolicyTrustCandidate {
  requestId?: string;
  registry: PolicyTrustRegistry;
  action?: PolicyTrustAction;
  baseGeneration?: number;
  baseSha256?: string;
  candidateGeneration?: number;
  candidateSha256: string;
  diff: PolicyTrustDiff;
  reviewSummary?: string;
  requestStatus?: string;
}

export interface PolicyTrustMember {
  role: string;
  instanceId: string;
}

export interface PolicyTrustObservation {
  role: string;
  instanceId: string;
  deploymentId: string;
  processEpoch: string;
  generation: number;
  digestSha256: string;
  observedAt: string;
  fresh: boolean;
  reason: string;
}

export interface PolicyTrustDeployment {
  requestId: string;
  requestStatus: string;
  registry: PolicyTrustRegistry;
  requestedGeneration: number;
  candidateRegistrySha256: string;
  rollbackFloor: number;
  rolloutState: string;
  consistentObservedGeneration: number | null;
  consistentObservedRegistrySha256: string | null;
  observationSetTruncated: boolean;
  acknowledgements: PolicyTrustObservation[];
  deploymentId: string | null;
  membershipEvidence: string | null;
  observationEvidence: string | null;
  configuredFileGeneration: number | null;
  configuredFileDigestSha256: string | null;
  expectedInstances: PolicyTrustMember[];
  missingInstances: PolicyTrustMember[];
  staleInstances: PolicyTrustMember[];
  mismatchedInstances: PolicyTrustMember[];
  mismatchReason: string | null;
  activationConfirmed: boolean;
}

export interface AuditRecoveryView {
  operationId: string | null;
  outboxId: string;
  eventKind: string | null;
  eventId: string | null;
  commitmentSha256: string | null;
  auditRequestId: string | null;
  action: string;
  classification: string;
  attemptCount: number;
  recoveryCount: number;
  actorId: string | null;
  diagnostic: string | null;
  occurredAt: string | null;
  receiptSha256: string | null;
  localReceiptStatus: string;
  receiptIntegrityStatus: string;
  referencedEvidenceStatus: string;
  independentWitnessStatus: string;
}

export type AuditRecoveryReceipt = AuditRecoveryView & {
  operationId: string;
  eventKind: string;
  eventId: string;
  commitmentSha256: string;
  auditRequestId: string;
  actorId: string;
  occurredAt: string;
  receiptIntegrityStatus: "VALID";
};

export type AuditRecoveryHistory = AuditRecoveryView & {
  operationId: string;
  eventKind: string;
  eventId: string;
  commitmentSha256: string;
  auditRequestId: string;
  actorId: string;
  occurredAt: string;
  receiptIntegrityStatus: "VALID" | "INVALID";
};

export function isPolicySecurityActor(value: unknown): value is PolicySecurityActor {
  return isPlainObject(value) && isPolicyActor(value) && isNonblank(value.issuer) && isNonblank(value.subject);
}

export function isPolicySecurityOperations(value: unknown): value is PolicySecurityOperations {
  return isPlainObject(value) && (value.blockedPublicationJobs === null || isNonnegativeInteger(value.blockedPublicationJobs))
    && isNonblank(value.signingWorkerAvailability) && isNonblank(value.mongoTransactionReadiness)
    && isNonblank(value.oidcWebAuthnConfiguration) && isNonblank(value.trustRegistryConsistency)
    && isCanonicalUtcTimestamp(value.checkedAt);
}

export function isPolicyCredential(value: unknown): value is PolicyCredential {
  return isPlainObject(value) && isNonblank(value.credentialId) && isCanonicalUtcTimestamp(value.createdAt)
    && isNullableTimestamp(value.updatedAt) && isNonblank(value.status) && isNullableText(value.label);
}

export function isPolicyCredentialSecurityEvent(value: unknown): value is PolicyCredentialSecurityEvent {
  return isPlainObject(value) && isNonblank(value.id) && isNonblank(value.action)
    && isNullableText(value.targetActorId) && isNullableText(value.targetIssuer) && isNullableText(value.targetSubject)
    && isNonblank(value.actorId) && isNullableText(value.reviewerActorId) && isNullableText(value.approvalReference)
    && isNullableText(value.credentialId) && isCanonicalUtcTimestamp(value.occurredAt)
    && isNullableText(value.grantId) && isNullableText(value.operationId) && isNullableText(value.reason)
    && isNullableText(value.caseReference) && isNullableText(value.originalApprovalReference)
    && (value.revocationKind === null || value.revocationKind === "ADMINISTRATIVE" || value.revocationKind === "SECURITY_INCIDENT");
}

export function isWebAuthnCeremony(value: unknown): value is WebAuthnCeremony {
  return isPlainObject(value) && isNonblank(value.challengeId) && isNonblank(value.optionsJson)
    && isCanonicalUtcTimestamp(value.expiresAt);
}

export function isCredentialGrantView(value: unknown): value is CredentialGrantView {
  return isPlainObject(value) && isNonblank(value.requestId) && isGrantPurpose(value.purpose)
    && isNonblank(value.caseReference) && isCanonicalUtcTimestamp(value.expiresAt)
    && typeof value.alreadyClaimed === "boolean";
}

export function isCredentialGrantRequestSummary(value: unknown): value is CredentialGrantRequestSummary {
  return isPlainObject(value) && isNonblank(value.requestId) && isGrantPurpose(value.purpose)
    && isCanonicalUtcTimestamp(value.expiresAt);
}

export function isIssuedCredentialGrant(value: unknown, requestId: string): value is IssuedCredentialGrant {
  return isPlainObject(value) && value.requestId === requestId && isNonblank(value.token)
    && isCanonicalUtcTimestamp(value.expiresAt);
}

export function isCredentialGrantReviewResult(value: unknown, requestId: string): value is CredentialGrantReviewResult {
  return isPlainObject(value) && value.requestId === requestId
    && (value.decision === "APPROVE" || value.decision === "REJECT")
    && isCanonicalUtcTimestamp(value.expiresAt);
}

export function isCredentialGrantReview(value: unknown, requestId?: string): value is CredentialGrantReview {
  return isPlainObject(value) && isNonblank(value.requestId) && (!requestId || value.requestId === requestId)
    && isGrantPurpose(value.purpose) && isNonblank(value.targetIssuer) && isNonblank(value.targetSubject)
    && isNonblank(value.requestedBy) && isNonblank(value.caseReference) && isCanonicalUtcTimestamp(value.expiresAt)
    && typeof value.approved === "boolean" && typeof value.rejected === "boolean"
    && isNullableText(value.reviewOperationId) && isNullableText(value.reviewedBy)
    && !(value.approved && value.rejected);
}

export function isCredentialGrantStatus(value: unknown, requestId?: string): value is CredentialGrantStatus {
  return isPlainObject(value) && isNonblank(value.requestId) && (!requestId || value.requestId === requestId)
    && isGrantState(value.state) && isGrantPurpose(value.purpose) && isNonblank(value.targetIssuer)
    && isNonblank(value.targetSubject) && isNonblank(value.requestedBy) && isNullableText(value.approvedBy)
    && isNonblank(value.caseReference) && isNullableText(value.approvalReference)
    && isCanonicalUtcTimestamp(value.expiresAt) && isNullableTimestamp(value.consumedAt)
    && isNullableText(value.credentialId) && isNullableTimestamp(value.revokedAt) && isNullableText(value.revokedBy)
    && isNullableText(value.revocationReason) && isNullableText(value.revocationCaseReference)
    && isNullableText(value.revocationOperationId)
    && (value.revocationKind === null || value.revocationKind === "ADMINISTRATIVE" || value.revocationKind === "SECURITY_INCIDENT")
    && Array.isArray(value.history) && value.history.length <= 1_000 && value.history.every(isCredentialGrantEvent);
}

export function isCredentialGrantPage(value: unknown): value is IncidentGrantPage {
  return isPlainObject(value) && Array.isArray(value.grants) && value.grants.length <= 100
    && value.grants.every((grant: unknown) => isCredentialGrantStatus(grant))
    && isNullableText(value.nextAfterId);
}

export function isPolicyTrustIntent(value: unknown): value is PolicyTrustIntent {
  return isPlainObject(value) && isRegistry(value.registry) && isTrustAction(value.action)
    && isNonblank(value.targetIdentity) && isNullableText(value.keyId) && isNullableSha256(value.publicKeySha256)
    && isNullableText(value.publicKeySpkiBase64) && isStringList(value.roles) && isEnvironment(value.environment)
    && value.intendedUse === "FRAUD_RISK_SCORING" && isNonnegativeInteger(value.requestedGeneration)
    && isNullableSha256(value.candidateRegistrySha256) && isNonblank(value.caseReference)
    && isNullableText(value.targetIssuer) && isNullableText(value.targetSubject) && isNullableText(value.displayName)
    && isNullableText(value.validFrom) && isNullableText(value.validUntil)
    && isNullableText(value.replacesKeyId) && isNullableText(value.retireAt);
}

export function isPolicyTrustRegistryView(value: unknown): value is PolicyTrustRegistryView {
  return isPlainObject(value) && isRegistry(value.registry) && isNonblank(value.status)
    && (value.generation === null || isNonnegativeInteger(value.generation))
    && isNullableSha256(value.digestSha256) && isNonnegativeInteger(value.rollbackFloor)
    && Array.isArray(value.entries) && value.entries.length <= 10_000 && value.entries.every(isPolicyTrustEntry);
}

export function isPolicyTrustChange(value: unknown, requestId?: string): value is PolicyTrustChange {
  return isPlainObject(value) && isNonblank(value.id) && (!requestId || value.id === requestId)
    && isPolicyTrustIntent(value.intent) && isSha256(value.intentSha256)
    && isNonnegativeInteger(value.baseGeneration) && isSha256(value.baseRegistrySha256)
    && isSha256(value.candidateSha256) && typeof value.affectsProduction === "boolean"
    && isNonblank(value.requestedBy) && isNonblank(value.requesterCredentialId)
    && isSha256(value.requestAssertionSha256) && isNonblank(value.requestProofId)
    && isCanonicalUtcTimestamp(value.requestedAt) && isNonblank(value.status)
    && isNullableText(value.reviewedBy) && isNullableText(value.reviewerCredentialId)
    && isNullableSha256(value.reviewAssertionSha256) && isNullableText(value.reviewProofId)
    && isNullableTimestamp(value.reviewedAt);
}

export function isPolicyTrustAuditEvent(value: unknown, requestId: string): value is PolicyTrustAuditEvent {
  return isPlainObject(value) && isNonblank(value.id) && value.requestId === requestId
    && isNonblank(value.action) && isNonblank(value.actorId) && isSha256(value.intentSha256)
    && isSha256(value.assertionSha256) && isNonblank(value.proofId) && isCanonicalUtcTimestamp(value.occurredAt);
}

export function isPolicyTrustCandidate(value: unknown, requestId?: string): value is PolicyTrustCandidate {
  return isPlainObject(value) && isRegistry(value.registry)
    && (value.requestId === undefined || isNonblank(value.requestId) && (!requestId || value.requestId === requestId))
    && (value.action === undefined || isTrustAction(value.action))
    && (value.baseGeneration === undefined || isNonnegativeInteger(value.baseGeneration))
    && (value.baseSha256 === undefined || isSha256(value.baseSha256))
    && (value.candidateGeneration === undefined || isNonnegativeInteger(value.candidateGeneration))
    && isSha256(value.candidateSha256) && isPolicyTrustDiff(value.diff)
    && (value.reviewSummary === undefined || isNonblank(value.reviewSummary))
    && (value.requestStatus === undefined || isNonblank(value.requestStatus));
}

export function isPolicyTrustDeployment(value: unknown, requestId: string): value is PolicyTrustDeployment {
  return isPlainObject(value) && value.requestId === requestId && isNonblank(value.requestStatus)
    && isRegistry(value.registry) && isNonnegativeInteger(value.requestedGeneration)
    && isSha256(value.candidateRegistrySha256) && isNonnegativeInteger(value.rollbackFloor)
    && isNonblank(value.rolloutState)
    && (value.consistentObservedGeneration === null || isNonnegativeInteger(value.consistentObservedGeneration))
    && isNullableSha256(value.consistentObservedRegistrySha256) && typeof value.observationSetTruncated === "boolean"
    && Array.isArray(value.acknowledgements) && value.acknowledgements.length <= 100
    && value.acknowledgements.every(isPolicyTrustObservation)
    && isNullableText(value.deploymentId) && isNullableText(value.membershipEvidence)
    && isNullableText(value.observationEvidence)
    && (value.configuredFileGeneration === null || isNonnegativeInteger(value.configuredFileGeneration))
    && isNullableSha256(value.configuredFileDigestSha256)
    && isPolicyTrustMembers(value.expectedInstances) && isPolicyTrustMembers(value.missingInstances)
    && isPolicyTrustMembers(value.staleInstances) && isPolicyTrustMembers(value.mismatchedInstances)
    && isNullableText(value.mismatchReason) && typeof value.activationConfirmed === "boolean";
}

export function isAuditRecoveryView(value: unknown): value is AuditRecoveryView {
  return isPlainObject(value) && isNullableText(value.operationId) && isNonblank(value.outboxId)
    && isNullableText(value.eventKind) && isNullableText(value.eventId) && isNullableSha256(value.commitmentSha256)
    && isNullableText(value.auditRequestId) && isNonblank(value.action) && isNonblank(value.classification)
    && isNonnegativeInteger(value.attemptCount) && isNonnegativeInteger(value.recoveryCount)
    && isNullableText(value.actorId) && isNullableText(value.diagnostic)
    && (value.occurredAt === null || isCanonicalUtcTimestamp(value.occurredAt))
    && isNullableSha256(value.receiptSha256) && isNonblank(value.localReceiptStatus)
    && isNonblank(value.receiptIntegrityStatus) && isNonblank(value.referencedEvidenceStatus)
    && isNonblank(value.independentWitnessStatus);
}

export function isAuditRecoveryReceipt(value: AuditRecoveryView): value is AuditRecoveryReceipt {
  return isNonblank(value.operationId) && isNonblank(value.eventKind) && isNonblank(value.eventId)
    && isSha256(value.commitmentSha256) && isNonblank(value.auditRequestId) && isNonblank(value.actorId)
    && value.occurredAt !== null && isCanonicalUtcTimestamp(value.occurredAt)
    && value.receiptIntegrityStatus === "VALID" && isSha256(value.receiptSha256);
}

export function isAuditRecoveryHistory(value: unknown): value is AuditRecoveryHistory {
  return isAuditRecoveryView(value) && isNonblank(value.operationId) && isNonblank(value.eventKind)
    && isNonblank(value.eventId) && isSha256(value.commitmentSha256) && isNonblank(value.auditRequestId)
    && isNonblank(value.actorId) && value.occurredAt !== null && isCanonicalUtcTimestamp(value.occurredAt)
    && (value.receiptIntegrityStatus === "VALID" || value.receiptIntegrityStatus === "INVALID");
}

function isCredentialGrantEvent(value: unknown): value is CredentialGrantEvent {
  return isPlainObject(value) && isNonblank(value.action) && isNonblank(value.actorId)
    && isNullableText(value.reviewerActorId) && isCanonicalUtcTimestamp(value.occurredAt)
    && isNullableText(value.operationId) && isNullableText(value.reason) && isNullableText(value.caseReference);
}

function isPolicyTrustEntry(value: unknown): value is PolicyTrustEntry {
  return isPlainObject(value) && isOptionalText(value.identity) && isOptionalText(value.issuerIdentity)
    && isOptionalText(value.actorId) && isOptionalText(value.keyId) && isOptionalSha256(value.publicKeySha256)
    && isOptionalText(value.displayName) && isOptionalText(value.status)
    && isOptionalStringList(value.roles) && isOptionalStringList(value.environments)
    && isOptionalStringList(value.institutionalScopes) && isOptionalStringList(value.intendedUses)
    && isOptionalText(value.validFrom) && isOptionalText(value.validUntil);
}

function isPolicyTrustDiff(value: unknown): value is PolicyTrustDiff {
  return isPlainObject(value) && isNonblank(value.action) && isNonblank(value.targetIdentity)
    && isNullableText(value.keyId) && isNullableTrustEntry(value.existingEntry)
    && isNullableTrustEntry(value.proposedEntry) && isNullableTrustEntry(value.updatedExistingEntry)
    && isStringList(value.removedAuthorities) && isStringList(value.addedAuthorities)
    && isNonnegativeInteger(value.baseGeneration) && isNonnegativeInteger(value.candidateGeneration)
    && isSha256(value.candidateSha256);
}

function isPolicyTrustObservation(value: unknown): value is PolicyTrustObservation {
  return isPlainObject(value) && isNonblank(value.role) && isNonblank(value.instanceId)
    && isNonblank(value.deploymentId) && isNonblank(value.processEpoch)
    && isNonnegativeInteger(value.generation) && isSha256(value.digestSha256)
    && isCanonicalUtcTimestamp(value.observedAt) && typeof value.fresh === "boolean" && isNonblank(value.reason);
}

function isPolicyTrustMembers(value: unknown): value is PolicyTrustMember[] {
  return Array.isArray(value) && value.length <= 100
    && value.every((member: unknown) => isPlainObject(member) && isNonblank(member.role) && isNonblank(member.instanceId));
}

function isNullableTrustEntry(value: unknown): value is PolicyTrustEntry | null {
  return value === null || isPolicyTrustEntry(value);
}

function isGrantPurpose(value: unknown): value is GrantPurpose {
  return GRANT_PURPOSES.some((purpose) => purpose === value);
}

function isGrantState(value: unknown): value is GrantState {
  return GRANT_STATES.some((state) => state === value);
}

function isRegistry(value: unknown): value is PolicyTrustRegistry {
  return REGISTRIES.some((registry) => registry === value);
}

function isTrustAction(value: unknown): value is PolicyTrustAction {
  return TRUST_ACTIONS.some((action) => action === value);
}

function isEnvironment(value: unknown): value is PolicyTrustEnvironment {
  return ENVIRONMENTS.some((environment) => environment === value);
}

function isNonblank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isNullableText(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isOptionalText(value: unknown): boolean {
  return value === undefined || isNullableText(value);
}

function isNullableTimestamp(value: unknown): value is string | null {
  return value === null || isCanonicalUtcTimestamp(value);
}

function isNullableSha256(value: unknown): value is string | null {
  return value === null || isSha256(value);
}

function isOptionalSha256(value: unknown): boolean {
  return value === undefined || isNullableSha256(value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(isNonblank);
}

function isOptionalStringList(value: unknown): boolean {
  return value === undefined || isStringList(value);
}
