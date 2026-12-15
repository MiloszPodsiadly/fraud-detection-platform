import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { hasExactKeys, isSha256 } from "./modelEvaluationGovernanceValidation.js";

export const REQUIRED_SHADOW_PERFORMANCE_BANNER = "Shadow performance metrics are offline diagnostics only. They are not model promotion approval, threshold recommendation, production decisioning approval, payment authorization, automatic approve / decline / block logic, or analyst recommendation logic.";
export const SHADOW_RATE_FIELDS = [
  "alertRecommendedPrecision", "alertRecommendedRecall", "falsePositiveRate", "falseNegativeRate"
] as const;
const MAX_DIAGNOSTIC_COUNT = 1000;
const MACHINE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,127}$/;
const EVALUATION_SUBJECT = {
  subjectType: "PLATFORM_RECOMMENDATION",
  sourceComponent: "ENGINE_INTELLIGENCE_PROJECTION",
  sourceVersion: "ENGINE_INTELLIGENCE_PROJECTION_V1",
  featureContractVersion: "NOT_APPLICABLE",
  modelIdentity: "NOT_AVAILABLE",
  modelArtifactSha256: "NOT_AVAILABLE",
  identityCompleteness: "PLATFORM_RECOMMENDATION_NOT_MODEL_ARTIFACT_SCOPED"
} as const;
const GOVERNANCE = {
  governanceStatus: "DIAGNOSTIC_ONLY",
  diagnosticOnly: true,
  notProductionApproval: true,
  notPromotionApproval: true,
  notThresholdRecommendation: true,
  notPaymentAuthorization: true,
  notAutomaticDecisioning: true
} as const;
const EVALUATION = {
  evaluationCardType: "PLATFORM_RECOMMENDATION_EVALUATION_CARD_V1",
  evaluationCardVersion: "platform-recommendation-evaluation-card-v1",
  evaluationPurpose: "OFFLINE_DIAGNOSTIC",
  evaluationReportType: "FEEDBACK_DATASET_OFFLINE_EVALUATION_V1",
  evaluationReportVersion: "feedback-dataset-evaluation-v1",
  evaluationArtifactSetVersion: "feedback-dataset-evaluation-report-artifact-set-v1",
  datasetVersion: "feedback-dataset-v3",
  datasetTimeBasis: "FEEDBACK_CREATED_AT"
} as const;
const REQUIRED_LIMITATIONS = [
  "ANALYST_FEEDBACK_LABELS_ARE_NOT_LEGAL_GROUND_TRUTH",
  "OFFLINE_DIAGNOSTIC_METRICS_ARE_NOT_PRODUCTION_APPROVAL",
  "METRICS_ARE_PLATFORM_RECOMMENDATION_DIAGNOSTICS",
  "SMALL_SAMPLE_SIZE_MAY_BE_INCONCLUSIVE",
  "PSEUDONYMOUS_REFERENCES_ARE_NOT_ANONYMIZATION",
  "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_APPROVE_PROMOTION",
  "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_AUTHORIZE_AUTOMATIC_DECLINE",
  "PLATFORM_RECOMMENDATION_EVALUATION_CARD_DOES_NOT_CHANGE_SCORING_THRESHOLDS"
] as const;

export type DiagnosticMetric =
  | { available: true; value: number; reason: null }
  | { available: false; value: null; reason: string };
export type DiagnosticRates = Record<(typeof SHADOW_RATE_FIELDS)[number], DiagnosticMetric>;
type Evaluation = typeof EVALUATION & {
  evaluationReportGeneratedAt: CanonicalUtcTimestamp;
  evaluationCardGeneratedAt: CanonicalUtcTimestamp;
  sourceManifestSha256: string;
  sourceEvaluationCardManifestSha256: string;
};

export interface ShadowPerformanceSummary {
  reportType: "SHADOW_PERFORMANCE_SUMMARY_V2";
  summaryVersion: "shadow-performance-summary-v2";
  generatedAt: CanonicalUtcTimestamp;
  evaluationSubject: typeof EVALUATION_SUBJECT;
  metricBasis: "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK";
  governance: typeof GOVERNANCE;
  evaluation: Evaluation;
  evaluationPopulation: { recordsEvaluated: number; positiveClassCount: number; negativeClassCount: number };
  metrics: DiagnosticRates;
  warnings: string[];
  limitations: string[];
  banner: typeof REQUIRED_SHADOW_PERFORMANCE_BANNER;
}

export function isValidShadowPerformanceSummary(summary: unknown): summary is ShadowPerformanceSummary {
  if (!hasExactKeys(summary, [
    "reportType", "summaryVersion", "generatedAt", "evaluationSubject", "metricBasis",
    "governance", "evaluation", "evaluationPopulation", "metrics", "warnings", "limitations", "banner"
  ])) {
    return false;
  }
  const { evaluation, evaluationPopulation, metrics, limitations } = summary;
  if (summary.reportType !== "SHADOW_PERFORMANCE_SUMMARY_V2"
      || summary.summaryVersion !== "shadow-performance-summary-v2"
      || !isCanonicalUtcTimestamp(summary.generatedAt)
      || summary.banner !== REQUIRED_SHADOW_PERFORMANCE_BANNER
      || summary.metricBasis !== "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK"
      || !matchesConstants(summary.evaluationSubject, EVALUATION_SUBJECT)
      || !matchesConstants(summary.governance, GOVERNANCE)
      || !isValidEvaluation(evaluation)
      || !hasExactKeys(evaluationPopulation, ["recordsEvaluated", "positiveClassCount", "negativeClassCount"])
      || !hasExactKeys(metrics, SHADOW_RATE_FIELDS)
      || !SHADOW_RATE_FIELDS.every((field) => isDiagnosticMetric(metrics[field]))
      || !isSafeStringArray(summary.warnings)
      || !isSafeStringArray(limitations)) {
    return false;
  }
  const { recordsEvaluated, positiveClassCount, negativeClassCount } = evaluationPopulation;
  return isDiagnosticCount(recordsEvaluated)
    && isDiagnosticCount(positiveClassCount)
    && isDiagnosticCount(negativeClassCount)
    && positiveClassCount + negativeClassCount === recordsEvaluated
    && REQUIRED_LIMITATIONS.every((limitation) => limitations.includes(limitation))
    && isOrderedCanonicalUtcTimestamp(evaluation.evaluationCardGeneratedAt, summary.generatedAt);
}

export function isDiagnosticMetric(metric: unknown): metric is DiagnosticMetric {
  if (!hasExactKeys(metric, ["available", "value", "reason"]) || typeof metric.available !== "boolean") {
    return false;
  }
  if (metric.available) {
    return typeof metric.value === "number" && Number.isFinite(metric.value)
      && metric.value >= 0 && metric.value <= 1 && metric.reason === null;
  }
  return metric.value === null && isMachineCode(metric.reason);
}

function isValidEvaluation(evaluation: unknown): evaluation is Evaluation {
  return hasExactKeys(evaluation, [
    ...Object.keys(EVALUATION), "evaluationReportGeneratedAt", "evaluationCardGeneratedAt",
    "sourceManifestSha256", "sourceEvaluationCardManifestSha256"
  ]) && Object.entries(EVALUATION).every(([field, value]) => evaluation[field] === value)
    && isOrderedCanonicalUtcTimestamp(evaluation.evaluationReportGeneratedAt, evaluation.evaluationCardGeneratedAt)
    && isSha256(evaluation.sourceManifestSha256)
    && isSha256(evaluation.sourceEvaluationCardManifestSha256);
}

function matchesConstants(value: unknown, fields: Record<string, string | boolean>): boolean {
  return hasExactKeys(value, Object.keys(fields))
    && Object.entries(fields).every(([field, expected]) => value[field] === expected);
}

function isDiagnosticCount(value: unknown): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= MAX_DIAGNOSTIC_COUNT;
}

function isSafeStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= 20 && new Set(value).size === value.length && value.every(isMachineCode);
}

function isMachineCode(value: unknown): value is string {
  return typeof value === "string" && MACHINE_CODE_PATTERN.test(value);
}
