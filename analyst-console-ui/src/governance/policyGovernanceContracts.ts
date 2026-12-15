import { MODEL_POLICY_AUTHORITY_PREFIX } from "../auth/modelPolicyAuthorities.js";
import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { isPlainObject, isSha256 } from "./modelEvaluationGovernanceValidation.js";

export const POLICY_STATES = ["DRAFT", "SUBMITTED", "APPROVED", "REJECTED", "PUBLICATION_PENDING", "PUBLISHED"] as const;
export const POLICY_ENVIRONMENTS = ["DEVELOPMENT", "TEST", "PRODUCTION"] as const;
export const POLICY_INTENDED_USE = "FRAUD_RISK_SCORING";

export type PolicyState = typeof POLICY_STATES[number];
export type PolicyEnvironment = typeof POLICY_ENVIRONMENTS[number];
type PolicyUse = typeof POLICY_INTENDED_USE;

export interface PolicyScope {
  institutionalScope: "CURRENT_INSTITUTION";
  environment: PolicyEnvironment;
}

export interface PolicyActor {
  actorId: string;
  authorities: string[];
}

export interface PolicyApprover extends PolicyScope {
  actorId: string;
  displayName: string;
  intendedUse: PolicyUse;
  mandateValidUntil: string;
}

interface CriterionDescription {
  criterion: string;
  evidenceSource: string;
  metricSemantics: string;
  populationDefinition: string;
  denominatorDefinition: string;
}

interface ThresholdDescription {
  key: string;
  unit: string;
  mustBePositive: boolean;
  maximumInclusive: string | null;
  integer: boolean;
}

export interface PolicyCriterionSchema extends CriterionDescription {
  requiredThresholdKeys: string[];
  thresholds: ThresholdDescription[];
  nonWaivable: boolean;
}

export interface PolicyCriterionRule<Threshold, Age> extends CriterionDescription {
  applicability: "MANDATORY" | "NOT_APPLICABLE_AUTHORIZED";
  thresholds: Record<string, Threshold>;
  maximumEvidenceAgeSeconds: Age;
  requiredVerificationLevel: string;
  applicabilityJustification: string | null;
}

export interface PolicyDraftIdentity {
  policyId: string;
  governanceScope: PolicyScope;
  intendedUse: PolicyUse;
  approvalReference: string;
  effectiveFromInclusive: string;
  effectiveToExclusive: string;
}

export interface PolicyDraftCommandInput extends PolicyDraftIdentity {
  revision: number;
  intendedApproverActorId: string;
  criteria: PolicyCriterionRule<string, number>[];
}

export interface PolicyProposal {
  id: string;
  status: PolicyState;
  authorActorId: string;
  draftSha256: string;
  version: number;
  approvalEvidenceReference?: string | null;
  publicationRequestId?: string | null;
  draft: PolicyDraftIdentity & {
    revision: number;
    authorIdentity: string;
    approverIdentity: string;
    criteria: PolicyCriterionRule<number, number>[];
  };
  exactThresholds?: Record<string, Record<string, string>> | null;
}

interface PolicyHistoryEvent {
  id: string;
  proposalId: string;
  version: number;
  action: string;
  fromStatus?: PolicyState | null;
  toStatus: PolicyState;
  committedAt: string;
  rationale?: string | null;
}

interface PolicyPage<Item, Cursor> {
  items: Item[];
  nextCursor: Cursor | null;
}

export interface PolicyReceiptExpectation {
  status: PolicyState;
  id?: string;
  policyId?: string;
  revision?: number;
  version?: number;
  draftSha256?: string;
}

export type PolicySignedAction = "submit" | "review";

export interface PolicyActionChallenge {
  challengeId: string;
  optionsJson: string;
  expiresAt: string;
}

export function isPolicyReceiptExpectation(value: unknown): value is PolicyReceiptExpectation {
  return isPlainObject(value) && isPolicyState(value.status)
    && (value.id === undefined || isText(value.id)) && (value.policyId === undefined || isText(value.policyId))
    && (value.revision === undefined || isPositiveInteger(value.revision))
    && (value.version === undefined || isNonnegativeInteger(value.version))
    && (value.draftSha256 === undefined || isSha256(value.draftSha256));
}

export function matchesPolicyReceipt(receipt: PolicyProposal | null | undefined, expected: PolicyReceiptExpectation): boolean {
  return !!receipt && isText(receipt.id) && isNonnegativeInteger(receipt.version) && receipt.status === expected.status
    && (!expected.id || receipt.id === expected.id)
    && (!expected.policyId || receipt.draft?.policyId === expected.policyId)
    && (expected.revision === undefined || receipt.draft?.revision === expected.revision)
    && (expected.version === undefined || receipt.version === expected.version)
    && (expected.draftSha256 === undefined || receipt.draftSha256 === expected.draftSha256);
}

export function isPolicyActionChallenge(value: unknown, operationId: string): value is PolicyActionChallenge {
  return isPlainObject(value) && value.challengeId === `action:${operationId}`
    && isText(value.optionsJson) && isCanonicalUtcTimestamp(value.expiresAt);
}

function isText(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isPositiveInteger(value: unknown): value is number {
  return isNonnegativeInteger(value) && value > 0;
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isPolicyState(value: unknown): value is PolicyState {
  return POLICY_STATES.some((state) => state === value);
}

export function isPolicyEnvironment(value: unknown): value is PolicyEnvironment {
  return POLICY_ENVIRONMENTS.some((environment) => environment === value);
}

function isPolicyScope(value: unknown): value is PolicyScope {
  return isPlainObject(value) && value.institutionalScope === "CURRENT_INSTITUTION"
    && isPolicyEnvironment(value.environment);
}

function isCriterionDescription(value: unknown): value is CriterionDescription & Record<string, unknown> {
  return isPlainObject(value) && isText(value.criterion) && isText(value.evidenceSource)
    && isText(value.metricSemantics) && isText(value.populationDefinition) && isText(value.denominatorDefinition);
}

function isThresholdDescription(value: unknown): value is ThresholdDescription {
  return isPlainObject(value) && isText(value.key) && isText(value.unit)
    && typeof value.mustBePositive === "boolean" && (value.maximumInclusive === null || isText(value.maximumInclusive))
    && typeof value.integer === "boolean";
}

function isCriterionSchema(value: unknown): value is PolicyCriterionSchema {
  if (!isCriterionDescription(value) || typeof value.nonWaivable !== "boolean") return false;
  const { requiredThresholdKeys, thresholds } = value;
  if (!Array.isArray(requiredThresholdKeys) || !requiredThresholdKeys.every(isText)
      || !Array.isArray(thresholds) || !thresholds.every(isThresholdDescription)) return false;
  const describedKeys = new Set(thresholds.map(({ key }) => key));
  return thresholds.length === requiredThresholdKeys.length && describedKeys.size === thresholds.length
    && new Set(requiredThresholdKeys).size === requiredThresholdKeys.length
    && requiredThresholdKeys.every((key) => describedKeys.has(key));
}

function isCriterionRule(value: unknown): value is PolicyCriterionRule<number, number> {
  return isCriterionDescription(value) && isPositiveInteger(value.maximumEvidenceAgeSeconds)
    && (value.applicability === "MANDATORY" || value.applicability === "NOT_APPLICABLE_AUTHORIZED")
    && isText(value.requiredVerificationLevel)
    && (value.applicabilityJustification === null || typeof value.applicabilityJustification === "string")
    && isPlainObject(value.thresholds) && Object.values(value.thresholds).every(Number.isFinite);
}

export function isPolicyProposal(value: unknown): value is PolicyProposal {
  if (!isPlainObject(value) || !isText(value.id) || !isPolicyState(value.status)
      || !isText(value.authorActorId) || !isSha256(value.draftSha256) || !isNonnegativeInteger(value.version)
      || (value.approvalEvidenceReference != null && !isText(value.approvalEvidenceReference))
      || (value.publicationRequestId != null && !isText(value.publicationRequestId))) return false;
  const { draft, exactThresholds } = value;
  return isPlainObject(draft) && isText(draft.policyId) && isPositiveInteger(draft.revision)
    && isPolicyScope(draft.governanceScope) && draft.intendedUse === POLICY_INTENDED_USE
    && draft.authorIdentity === value.authorActorId && isText(draft.approverIdentity) && isText(draft.approvalReference)
    && isOrderedCanonicalUtcTimestamp(draft.effectiveFromInclusive, draft.effectiveToExclusive)
    && draft.effectiveFromInclusive !== draft.effectiveToExclusive
    && Array.isArray(draft.criteria) && draft.criteria.every(isCriterionRule)
    && (exactThresholds == null || (isPlainObject(exactThresholds) && Object.values(exactThresholds).every(
      (thresholds) => isPlainObject(thresholds) && Object.values(thresholds).every(isText)
    )));
}

function isPolicyHistoryEvent(value: unknown): value is PolicyHistoryEvent {
  return isPlainObject(value) && isText(value.id) && isText(value.proposalId) && isNonnegativeInteger(value.version)
    && isText(value.action) && (value.fromStatus == null || isPolicyState(value.fromStatus))
    && isPolicyState(value.toStatus) && isCanonicalUtcTimestamp(value.committedAt)
    && (value.rationale == null || typeof value.rationale === "string");
}

export function isPolicyActor(value: unknown): value is PolicyActor {
  return isPlainObject(value) && isText(value.actorId) && Array.isArray(value.authorities)
    && value.authorities.every((authority: unknown) =>
      isText(authority) && authority.startsWith(MODEL_POLICY_AUTHORITY_PREFIX));
}

export function isPolicySchema(value: unknown): value is PolicyCriterionSchema[] {
  return Array.isArray(value) && value.every(isCriterionSchema)
    && new Set(value.map(({ criterion }) => criterion)).size === value.length;
}

export function isPolicyApproverDirectory(value: unknown, environment: string, intendedUse: string): value is PolicyApprover[] {
  return Array.isArray(value) && value.every((entry: unknown): entry is PolicyApprover =>
    isPolicyScope(entry) && isPlainObject(entry) && isText(entry.actorId) && isText(entry.displayName)
    && entry.environment === environment && entry.intendedUse === POLICY_INTENDED_USE
    && entry.intendedUse === intendedUse && isCanonicalUtcTimestamp(entry.mandateValidUntil)
  ) && new Set(value.map(({ actorId }) => actorId)).size === value.length;
}

export function isPolicyPage(value: unknown): value is PolicyPage<PolicyProposal, string> {
  return isPlainObject(value) && Array.isArray(value.items) && value.items.length <= 50
    && value.items.every(isPolicyProposal) && new Set(value.items.map(({ id }) => id)).size === value.items.length
    && (value.nextCursor === null || (value.items.length > 0 && typeof value.nextCursor === "string"
      && /^[A-Za-z0-9_-]{1,256}$/.test(value.nextCursor)));
}

export function isPolicyHistoryPage(value: unknown, proposalId: string, afterVersion: number | null): value is PolicyPage<PolicyHistoryEvent, number> {
  if (!isPlainObject(value) || !Array.isArray(value.items) || value.items.length > 50
      || !value.items.every(isPolicyHistoryEvent)) return false;
  let version = afterVersion ?? -1;
  for (const event of value.items) {
    if (event.proposalId !== proposalId || event.version <= version) return false;
    version = event.version;
  }
  return value.nextCursor === null || (value.items.length > 0 && value.nextCursor === version);
}
