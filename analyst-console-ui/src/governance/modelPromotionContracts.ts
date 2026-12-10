import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { ModelEvidenceSelector } from "./exactModelShadowPerformanceValidation.js";
import { isPlainObject, isSha256 } from "./modelEvaluationGovernanceValidation.js";

type ArtifactIdentity = Omit<ModelEvidenceSelector, "fromInclusive" | "toInclusive">;
export interface ModelPromotionSelector extends ModelEvidenceSelector {
  environment: string;
  intendedUse: string;
}

const IDENTITY_FIELDS = ["modelName", "modelVersion", "featureContractVersion", "modelArtifactSha256"] as const;
const ENVIRONMENTS = ["DEVELOPMENT", "TEST", "PRODUCTION"] as const;
const LIFECYCLE_STATES = ["CANDIDATE", "CHALLENGER", "SHADOW_APPROVED", "PROMOTION_RECOMMENDED", "CHAMPION", "RETIRED", "REJECTED"] as const;
const REVIEW_STATUSES = ["PENDING", "REVIEW_IN_PROGRESS", "APPROVED", "REJECTED"] as const;
const ASSESSMENT_STATUSES = ["NOT_REVIEWABLE", "REVIEWABLE_BLOCKED", "ELIGIBLE_FOR_FORMAL_RECOMMENDATION"] as const;
const CRITERION_OUTCOMES = ["PASS", "FAIL", "INCONCLUSIVE", "UNAVAILABLE", "NOT_APPLICABLE"] as const;
const DEPLOYMENT_STATUS = "NOT_AUTHORIZED_BY_MODEL_PROMOTION_GOVERNANCE";

export type LifecycleState = (typeof LIFECYCLE_STATES)[number];
export type ReviewOutcome = "APPROVED" | "REJECTED";
type Environment = (typeof ENVIRONMENTS)[number];
type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

interface ResponseSelection {
  artifactIdentity: ArtifactIdentity;
  governanceScope: { institutionalScope: "CURRENT_INSTITUTION"; environment: Environment };
  intendedUse: "FRAUD_RISK_SCORING";
  deploymentStatus: typeof DEPLOYMENT_STATUS;
}

interface PromotionDecision {
  committedAt: CanonicalUtcTimestamp;
  eventType: string;
  resultingState: LifecycleState;
  resultingRevision: number;
}

interface PromotionProposal {
  proposalId: string;
  requestedTargetState: LifecycleState;
  submittedAt: CanonicalUtcTimestamp;
  reviewStatus: (typeof REVIEW_STATUSES)[number];
  reviewOutcome?: ReviewOutcome | null;
}

export interface ModelPromotionState extends ResponseSelection {
  lifecycleState: LifecycleState;
  currentRevision: number;
  runtimeActivationAuthorized: false;
  structurallyAllowedTargetStates: LifecycleState[];
  decisionHistory: PromotionDecision[];
  proposals: PromotionProposal[];
}

type AppliedPolicy =
  | {
    resolutionStatus: "AVAILABLE";
    resolutionReason: "NONE";
    policyId: string;
    revision: number;
    canonicalSha256: string;
    authority: "INSTITUTIONAL_APPROVED" | "NON_INSTITUTIONAL_TEST";
  }
  | {
    resolutionStatus: "MISSING" | "UNAVAILABLE";
    resolutionReason: string;
    policyId: null;
    revision: null;
    canonicalSha256: null;
    authority: null;
  };

interface Criterion {
  criterion: string;
  outcome: (typeof CRITERION_OUTCOMES)[number];
  reason: string;
  evidenceSource: string;
  requiredVerificationLevel: string;
}

export interface ModelPromotionAssessment extends ResponseSelection {
  assessmentSha256: string;
  assessmentCreatedAt: CanonicalUtcTimestamp;
  appliedPolicy: AppliedPolicy;
  sourceEvidence: {
    evidenceBundleSha256: string;
    modelCardManifestSha256: string;
    shadowPerformanceManifestSha256: string;
    fromInclusive: CanonicalUtcTimestamp;
    toInclusive: CanonicalUtcTimestamp;
  };
  criteria: Criterion[];
  assessmentStatus: AssessmentStatus;
  diagnosticEvidenceAvailable: boolean;
  humanReviewable: boolean;
  formalRecommendationEligible: boolean;
  governanceApproved: false;
  deploymentAuthorized: false;
  blockers: string[];
  limitations: string[];
}

export function isModelPromotionState(value: unknown, selector: ModelPromotionSelector): value is ModelPromotionState {
  return isPlainObject(value) && matchesSelection(value, selector)
    && isLifecycleState(value.lifecycleState)
    && isNonnegativeInteger(value.currentRevision)
    && value.runtimeActivationAuthorized === false
    && Array.isArray(value.structurallyAllowedTargetStates) && value.structurallyAllowedTargetStates.every(isLifecycleState)
    && Array.isArray(value.decisionHistory) && value.decisionHistory.every(isDecision)
    && Array.isArray(value.proposals) && value.proposals.every(isProposal);
}

export function isModelPromotionAssessment(
  value: unknown, selector: ModelPromotionSelector
): value is ModelPromotionAssessment {
  return isPlainObject(value) && matchesSelection(value, selector)
    && isSha256(value.assessmentSha256) && isCanonicalUtcTimestamp(value.assessmentCreatedAt)
    && isAppliedPolicy(value.appliedPolicy)
    && isPlainObject(value.sourceEvidence)
    && isSha256(value.sourceEvidence.evidenceBundleSha256)
    && isSha256(value.sourceEvidence.modelCardManifestSha256)
    && isSha256(value.sourceEvidence.shadowPerformanceManifestSha256)
    && value.sourceEvidence.fromInclusive === selector.fromInclusive
    && value.sourceEvidence.toInclusive === selector.toInclusive
    && isOrderedCanonicalUtcTimestamp(value.sourceEvidence.fromInclusive, value.sourceEvidence.toInclusive)
    && Array.isArray(value.criteria) && value.criteria.every(isCriterion)
    && ASSESSMENT_STATUSES.some((status) => status === value.assessmentStatus)
    && typeof value.diagnosticEvidenceAvailable === "boolean"
    && value.humanReviewable === (value.assessmentStatus !== "NOT_REVIEWABLE")
    && value.formalRecommendationEligible === (value.assessmentStatus === "ELIGIBLE_FOR_FORMAL_RECOMMENDATION")
    && value.governanceApproved === false && value.deploymentAuthorized === false
    && isStringList(value.blockers) && isStringList(value.limitations);
}

function matchesSelection(value: Record<string, unknown>, selector: ModelPromotionSelector): boolean {
  const { artifactIdentity, governanceScope } = value;
  return isPlainObject(artifactIdentity)
    && IDENTITY_FIELDS.every((field) => artifactIdentity[field] === selector[field])
    && isSha256(artifactIdentity.modelArtifactSha256)
    && isPlainObject(governanceScope)
    && governanceScope.institutionalScope === "CURRENT_INSTITUTION"
    && governanceScope.environment === selector.environment
    && ENVIRONMENTS.some((environment) => environment === governanceScope.environment)
    && value.intendedUse === selector.intendedUse && value.intendedUse === "FRAUD_RISK_SCORING"
    && value.deploymentStatus === DEPLOYMENT_STATUS;
}

function isAppliedPolicy(policy: unknown): policy is AppliedPolicy {
  if (!isPlainObject(policy)) {
    return false;
  }
  if (policy.resolutionStatus === "AVAILABLE") {
    return policy.resolutionReason === "NONE" && isNonblank(policy.policyId)
      && isNonnegativeInteger(policy.revision) && policy.revision > 0 && isSha256(policy.canonicalSha256)
      && (policy.authority === "INSTITUTIONAL_APPROVED" || policy.authority === "NON_INSTITUTIONAL_TEST");
  }
  return (policy.resolutionStatus === "MISSING" || policy.resolutionStatus === "UNAVAILABLE")
    && isNonblank(policy.resolutionReason) && policy.resolutionReason !== "NONE"
    && policy.policyId === null && policy.revision === null && policy.canonicalSha256 === null && policy.authority === null;
}

function isDecision(value: unknown): value is PromotionDecision {
  return isPlainObject(value) && isNonblank(value.eventType) && isLifecycleState(value.resultingState)
    && isNonnegativeInteger(value.resultingRevision) && isCanonicalUtcTimestamp(value.committedAt);
}

function isProposal(value: unknown): value is PromotionProposal {
  return isPlainObject(value) && isNonblank(value.proposalId) && isLifecycleState(value.requestedTargetState)
    && isCanonicalUtcTimestamp(value.submittedAt) && REVIEW_STATUSES.some((status) => status === value.reviewStatus)
    && (value.reviewOutcome == null || value.reviewOutcome === "APPROVED" || value.reviewOutcome === "REJECTED");
}

function isCriterion(value: unknown): value is Criterion {
  return isPlainObject(value) && isNonblank(value.criterion) && CRITERION_OUTCOMES.some((outcome) => outcome === value.outcome)
    && isNonblank(value.reason) && isNonblank(value.evidenceSource) && isNonblank(value.requiredVerificationLevel);
}

function isLifecycleState(value: unknown): value is LifecycleState {
  return LIFECYCLE_STATES.some((state) => state === value);
}

function isNonnegativeInteger(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item: unknown) => typeof item === "string");
}

function isNonblank(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
