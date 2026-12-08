import { isCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import {
  hasExactKeys,
  isPlainObject,
  isSha256,
  isValidModelEvaluationSubject,
  isValidModelEvaluationSummary,
  sameOrderedValues
} from "./modelEvaluationGovernanceValidation.js";
import type { ModelEvaluationSubject, ModelEvaluationSummary } from "./modelEvaluationGovernanceValidation.js";

const ROOT_FIELDS = [
  "schemaVersion", "cardType", "generatedAt", "subject", "promotionState",
  "modelArtifactVerification", "evaluationEvidence", "evaluationSummary", "verifiedUsageBoundary"
];
const AVAILABLE_EVIDENCE_FIELDS = [
  "status", "reportType", "artifactSetVersion", "reportGeneratedAt", "manifestSha256",
  "integrityVerification", "sourceDatasetVerificationLevel"
];
const ALLOWED_MODES = ["COMPARE", "OFFLINE_EVALUATION", "SHADOW"];
const INTENDED_USE = [
  "EXACT_MODEL_OFFLINE_EVALUATION", "RULES_VS_ML_DIAGNOSTIC_COMPARISON", "SHADOW_MODEL_MONITORING"
];
const NOT_INTENDED_USE = [
  "AUTOMATIC_APPROVE_DECLINE_OR_BLOCK", "MODEL_PROMOTION_APPROVAL", "PAYMENT_AUTHORIZATION",
  "PRIMARY_PRODUCTION_FRAUD_DECISIONING", "SCORING_THRESHOLD_CHANGE", "WORKFLOW_OR_ANALYST_RECOMMENDATION"
];
const USE_LIMITATIONS = [
  "ANALYST_FEEDBACK_IS_REVIEW_SIGNAL_NOT_GROUND_TRUTH", "BOUNDED_RETURNED_POPULATION_ONLY",
  "DOES_NOT_ESTABLISH_GLOBAL_DATASET_COMPLETENESS", "DOES_NOT_ESTABLISH_MODEL_CALIBRATION",
  "DOES_NOT_ESTABLISH_PRODUCTION_READINESS", "SOURCE_VERIFICATION_LEVEL_MUST_BE_INTERPRETED_EXPLICITLY"
];

export type ModelCard = {
  schemaVersion: "ml-model-card-v1";
  cardType: "ML_MODEL_CARD_V1";
  generatedAt: CanonicalUtcTimestamp;
  subject: ModelEvaluationSubject;
  promotionState: "NOT_EVALUATED_FOR_PROMOTION";
  modelArtifactVerification: { status: "VERIFIED_AGAINST_ARTIFACT_BYTES"; sha256: string };
  verifiedUsageBoundary: {
    allowedModes: string[];
    intendedUse: string[];
    notIntendedUse: string[];
    useLimitations: string[];
    runtimeDecisionAuthority: "NONE";
    promotionAuthority: "NONE";
    thresholdChangeAuthority: "NONE";
    paymentAuthorizationAuthority: "NONE";
    workflowAuthority: "NONE";
  };
} & (
  | {
    evaluationEvidence: { status: "NOT_AVAILABLE"; reason: "MODEL_EVALUATION_NOT_CONFIGURED" };
    evaluationSummary: null;
  }
  | {
    evaluationEvidence: {
      status: "AVAILABLE";
      reportType: "ML_MODEL_FEEDBACK_DATASET_EVALUATION_V1";
      artifactSetVersion: "ml-model-feedback-dataset-evaluation-artifact-set-v1";
      reportGeneratedAt: CanonicalUtcTimestamp;
      manifestSha256: string;
      integrityVerification: "VERIFIED_REPORT_AND_MANIFEST";
      sourceDatasetVerificationLevel: "CLAIM_ONLY" | "VERIFIED_AGAINST_SOURCE_BYTES";
    };
    evaluationSummary: ModelEvaluationSummary;
  }
);

export function isValidModelCard(card: unknown): card is ModelCard {
  if (!hasExactKeys(card, ROOT_FIELDS)
      || card.schemaVersion !== "ml-model-card-v1"
      || card.cardType !== "ML_MODEL_CARD_V1"
      || !isCanonicalUtcTimestamp(card.generatedAt)
      || card.promotionState !== "NOT_EVALUATED_FOR_PROMOTION"
      || !isValidModelEvaluationSubject(card.subject)
      || !isValidArtifactVerification(card.modelArtifactVerification, card.subject)
      || !isValidUsageBoundary(card.verifiedUsageBoundary)) {
    return false;
  }
  return isValidEvaluation(card.evaluationEvidence, card.evaluationSummary, card.subject, card.generatedAt);
}

function isValidEvaluation(evidence: unknown, summary: unknown, subject: ModelEvaluationSubject, cardGeneratedAt: CanonicalUtcTimestamp) {
  if (!isPlainObject(evidence)) return false;
  if (evidence.status === "NOT_AVAILABLE") {
    return hasExactKeys(evidence, ["status", "reason"])
      && evidence.reason === "MODEL_EVALUATION_NOT_CONFIGURED"
      && summary === null;
  }
  if (evidence.status !== "AVAILABLE"
      || !hasExactKeys(evidence, AVAILABLE_EVIDENCE_FIELDS)
      || evidence.reportType !== "ML_MODEL_FEEDBACK_DATASET_EVALUATION_V1"
      || evidence.artifactSetVersion !== "ml-model-feedback-dataset-evaluation-artifact-set-v1"
      || !isCanonicalUtcTimestamp(evidence.reportGeneratedAt)
      || !isSha256(evidence.manifestSha256)
      || evidence.integrityVerification !== "VERIFIED_REPORT_AND_MANIFEST"
      || (evidence.sourceDatasetVerificationLevel !== "CLAIM_ONLY"
        && evidence.sourceDatasetVerificationLevel !== "VERIFIED_AGAINST_SOURCE_BYTES")) {
    return false;
  }
  return isValidModelEvaluationSummary(summary, subject, evidence.reportGeneratedAt, cardGeneratedAt);
}

function isValidArtifactVerification(verification: unknown, subject: ModelEvaluationSubject) {
  return hasExactKeys(verification, ["status", "sha256"])
    && verification.status === "VERIFIED_AGAINST_ARTIFACT_BYTES"
    && verification.sha256 === subject.modelArtifactSha256;
}

function isValidUsageBoundary(boundary: unknown) {
  return hasExactKeys(boundary, [
      "allowedModes", "intendedUse", "notIntendedUse", "useLimitations", "runtimeDecisionAuthority",
      "promotionAuthority", "thresholdChangeAuthority", "paymentAuthorizationAuthority", "workflowAuthority"
    ])
    && sameOrderedValues(boundary.allowedModes, ALLOWED_MODES)
    && sameOrderedValues(boundary.intendedUse, INTENDED_USE)
    && sameOrderedValues(boundary.notIntendedUse, NOT_INTENDED_USE)
    && sameOrderedValues(boundary.useLimitations, USE_LIMITATIONS)
    && [
      boundary.runtimeDecisionAuthority, boundary.promotionAuthority, boundary.thresholdChangeAuthority,
      boundary.paymentAuthorizationAuthority, boundary.workflowAuthority
    ].every((authority) => authority === "NONE");
}
