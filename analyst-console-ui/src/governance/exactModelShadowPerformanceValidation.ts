import { isCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import {
  hasExactKeys, isPlainObject, isSha256, isValidModelEvaluationSummary, sameOrderedValues
} from "./modelEvaluationGovernanceValidation.js";
import type { ModelEvaluationSummary } from "./modelEvaluationGovernanceValidation.js";

export interface ModelEvidenceSelector {
  modelName: string;
  modelVersion: string;
  featureContractVersion: string;
  modelArtifactSha256: string;
  fromInclusive?: string | null;
  toInclusive?: string | null;
}

const ROOT_FIELDS = [
  "schemaVersion", "reportType", "generatedAt", "populationType", "cohortEligibility",
  "sourceEvaluation", "evaluationSummary", "coverage", "operationalDiagnostics", "governance"
] as const;
const SOURCE_FIELDS = [
  "reportType", "artifactSetVersion", "reportGeneratedAt", "manifestSha256",
  "artifactIntegrityVerification", "sourceDatasetVerificationLevel", "externalAttestation", "immutableStorageGuarantee"
] as const;
const COHORT_FIELDS = [
  "policy", "eligibleLabels", "requiresExactModelPredictionEvidence", "maximumRecords", "metricBasis", "timeBasis"
] as const;
const ELIGIBLE_LABELS = ["CONFIRMED_FRAUD", "CONFIRMED_LEGITIMATE"];
const COVERAGE_FIELDS = ["returnedCohortStatus", "sourcePopulationStatus"] as const;
const GOVERNANCE_FIELDS = [
  "diagnosticOnly", "runtimeDecisionAuthority", "promotionAuthority", "thresholdChangeAuthority",
  "paymentAuthorizationAuthority", "workflowAuthority"
] as const;

type UnavailableMetric<Reason extends string> = { available: false; timeBasis: null; reason: Reason };

export interface ExactModelShadowPerformance {
  schemaVersion: "exact-model-shadow-performance-v1";
  reportType: "EXACT_MODEL_SHADOW_PERFORMANCE_V1";
  generatedAt: CanonicalUtcTimestamp;
  populationType: "LABELED_FEEDBACK";
  cohortEligibility: {
    policy: "BINARY_ANALYST_FEEDBACK_WITH_EXACT_ML_PREDICTION";
    eligibleLabels: string[];
    requiresExactModelPredictionEvidence: true;
    maximumRecords: 1000;
    metricBasis: ModelEvaluationSummary["metricBasis"];
    timeBasis: "FEEDBACK_CREATED_AT";
  };
  sourceEvaluation: {
    reportType: ModelEvaluationSummary["reportType"];
    artifactSetVersion: "ml-model-feedback-dataset-evaluation-artifact-set-v1";
    reportGeneratedAt: CanonicalUtcTimestamp;
    manifestSha256: string;
    artifactIntegrityVerification: "VERIFIED_REPORT_AND_MANIFEST";
    sourceDatasetVerificationLevel: "CLAIM_ONLY" | "VERIFIED_AGAINST_SOURCE_BYTES";
    externalAttestation: "NOT_PROVIDED";
    immutableStorageGuarantee: "NOT_CLAIMED";
  };
  evaluationSummary: ModelEvaluationSummary;
  coverage: {
    returnedCohortStatus: "NO_DATA" | "PARTIAL_COVERAGE" | "COMPLETE";
    sourcePopulationStatus: "BOUNDED_SOURCE_TRUNCATED" | "BOUNDED_SOURCE_NOT_TRUNCATED";
  };
  operationalDiagnostics: {
    mlLatencyP95: UnavailableMetric<"EXACT_ARTIFACT_LATENCY_EVIDENCE_UNAVAILABLE">
      & { valueMilliseconds: null; sampleSize: null };
    fallbackRate: UnavailableMetric<"EXACT_ARTIFACT_FALLBACK_EVIDENCE_UNAVAILABLE">
      & { value: null; numerator: null; denominator: null };
    mlReasonCodeDistribution: UnavailableMetric<"EXACT_ARTIFACT_REASON_CODE_EVIDENCE_UNAVAILABLE">
      & { counts: Record<string, never>; recordsEvaluated: null };
  };
  governance: { diagnosticOnly: true } & Record<Exclude<(typeof GOVERNANCE_FIELDS)[number], "diagnosticOnly">, "NONE">;
}

export function isValidExactModelShadowPerformance(value: unknown): value is ExactModelShadowPerformance {
  if (!hasExactKeys(value, ROOT_FIELDS)
      || value.schemaVersion !== "exact-model-shadow-performance-v1"
      || value.reportType !== "EXACT_MODEL_SHADOW_PERFORMANCE_V1"
      || value.populationType !== "LABELED_FEEDBACK"
      || !isCanonicalUtcTimestamp(value.generatedAt)
      || !isValidCohort(value.cohortEligibility)) {
    return false;
  }
  const { evaluationSummary, sourceEvaluation, coverage, governance, operationalDiagnostics } = value;
  return hasExactKeys(sourceEvaluation, SOURCE_FIELDS)
    && isPlainObject(evaluationSummary)
    && isValidModelEvaluationSummary(evaluationSummary, evaluationSummary.evaluationSubject,
      sourceEvaluation.reportGeneratedAt, value.generatedAt)
    && sourceEvaluation.reportType === evaluationSummary.reportType
    && sourceEvaluation.artifactSetVersion === "ml-model-feedback-dataset-evaluation-artifact-set-v1"
    && isSha256(sourceEvaluation.manifestSha256)
    && sourceEvaluation.artifactIntegrityVerification === "VERIFIED_REPORT_AND_MANIFEST"
    && (sourceEvaluation.sourceDatasetVerificationLevel === "CLAIM_ONLY"
      || sourceEvaluation.sourceDatasetVerificationLevel === "VERIFIED_AGAINST_SOURCE_BYTES")
    && sourceEvaluation.externalAttestation === "NOT_PROVIDED"
    && sourceEvaluation.immutableStorageGuarantee === "NOT_CLAIMED"
    && hasExactKeys(coverage, COVERAGE_FIELDS)
    && expectedReturnedCohortStatus(evaluationSummary.population) === coverage.returnedCohortStatus
    && coverage.sourcePopulationStatus === (evaluationSummary.sourceDataset.truncated
      ? "BOUNDED_SOURCE_TRUNCATED" : "BOUNDED_SOURCE_NOT_TRUNCATED")
    && hasExactKeys(governance, GOVERNANCE_FIELDS)
    && governance.diagnosticOnly === true
    && GOVERNANCE_FIELDS.every((field) => field === "diagnosticOnly" || governance[field] === "NONE")
    && hasExactKeys(operationalDiagnostics, ["mlLatencyP95", "fallbackRate", "mlReasonCodeDistribution"])
    && unavailableLatency(operationalDiagnostics.mlLatencyP95)
    && unavailableRate(operationalDiagnostics.fallbackRate)
    && unavailableDistribution(operationalDiagnostics.mlReasonCodeDistribution);
}

export function matchesExactModelShadowPerformance(
  evidence: ExactModelShadowPerformance, selector: ModelEvidenceSelector
): boolean {
  const { evaluationSubject, evaluationWindow } = evidence.evaluationSummary;
  return evaluationSubject.modelName === selector.modelName.trim()
    && evaluationSubject.modelVersion === selector.modelVersion.trim()
    && evaluationSubject.featureContractVersion === selector.featureContractVersion.trim()
    && evaluationSubject.modelArtifactSha256 === selector.modelArtifactSha256.trim()
    && evaluationWindow.fromInclusive === (selector.fromInclusive?.trim() || null)
    && evaluationWindow.toInclusive === (selector.toInclusive?.trim() || null);
}

function isValidCohort(cohort: unknown): boolean {
  return hasExactKeys(cohort, COHORT_FIELDS)
    && cohort.policy === "BINARY_ANALYST_FEEDBACK_WITH_EXACT_ML_PREDICTION"
    && sameOrderedValues(cohort.eligibleLabels, ELIGIBLE_LABELS)
    && cohort.requiresExactModelPredictionEvidence === true
    && cohort.maximumRecords === 1000
    && cohort.metricBasis === "BOUNDED_ANALYST_FEEDBACK_BY_EXACT_ML_MODEL_ARTIFACT"
    && cohort.timeBasis === "FEEDBACK_CREATED_AT";
}

function unavailableLatency(metric: unknown): boolean {
  return hasExactKeys(metric, ["available", "valueMilliseconds", "sampleSize", "timeBasis", "reason"])
    && metric.available === false && metric.reason === "EXACT_ARTIFACT_LATENCY_EVIDENCE_UNAVAILABLE"
    && metric.valueMilliseconds === null && metric.sampleSize === null && metric.timeBasis === null;
}

function unavailableRate(metric: unknown): boolean {
  return hasExactKeys(metric, ["available", "value", "numerator", "denominator", "timeBasis", "reason"])
    && metric.available === false && metric.reason === "EXACT_ARTIFACT_FALLBACK_EVIDENCE_UNAVAILABLE"
    && metric.value === null && metric.numerator === null && metric.denominator === null && metric.timeBasis === null;
}

function unavailableDistribution(metric: unknown): boolean {
  return hasExactKeys(metric, ["available", "counts", "recordsEvaluated", "timeBasis", "reason"])
    && metric.available === false && metric.reason === "EXACT_ARTIFACT_REASON_CODE_EVIDENCE_UNAVAILABLE"
    && hasExactKeys(metric.counts, []) && metric.recordsEvaluated === null && metric.timeBasis === null;
}

function expectedReturnedCohortStatus(population: ModelEvaluationSummary["population"]) {
  if (population.recordsEvaluated === 0) return "NO_DATA";
  return population.recordsEvaluated < population.recordsConsidered ? "PARTIAL_COVERAGE" : "COMPLETE";
}
