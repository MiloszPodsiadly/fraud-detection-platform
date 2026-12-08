import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";

export interface ModelEvaluationSubject {
  subjectType: "ML_MODEL";
  modelName: string;
  modelVersion: string;
  featureContractVersion: string;
  modelArtifactSha256: string;
  identityCompleteness: "COMPLETE";
}

type EvaluationWindow = {
  timeBasis: "FEEDBACK_CREATED_AT";
  fromInclusive: CanonicalUtcTimestamp | null;
  toInclusive: CanonicalUtcTimestamp | null;
};
type EvaluationPopulation = Record<(typeof POPULATION_FIELDS)[number], number>;
type SourceDataset = Record<(typeof SOURCE_COUNT_FIELDS)[number], number> & {
  datasetVersion: "feedback-dataset-v3";
  rawRowsRead: number;
  sha256: string;
  truncated: boolean;
};
type ClassBalance = { positiveClassCount: number; negativeClassCount: number };
type Availability = { available: true; reason: null } | { available: false; reason: string };
type Ratio = { available: true; reason: null; value: number } | { available: false; reason: string; value: null };
type RankingRow<Value = Ratio> = { requestedK: number; actualK: number; value: Value };
type CategoryCounts = Record<(typeof DISAGREEMENT_CATEGORIES)[number], number>;

interface ModelEvaluationMetrics {
  classBalance: Availability;
  mlPredictionMetrics: Availability & {
    classificationPolicy: typeof RISK_CLASSIFICATION_POLICY;
    rankingPolicy: "EXACT_ML_PREDICTION_SCORE_DESC_EVALUATION_RECORD_ID_ASC_V1";
    recordsEvaluated: number;
    truePositive: number;
    falsePositive: number;
    trueNegative: number;
    falseNegative: number;
    precision: Ratio;
    recall: Ratio;
    truePositiveRate: Ratio;
    falsePositiveRate: Ratio;
    falseNegativeRate: Ratio;
    precisionAtK: Record<string, RankingRow>;
    recallAtK: Record<string, RankingRow>;
  };
  rulesVsMlDisagreement: Availability & {
    classificationPolicy: typeof RISK_CLASSIFICATION_POLICY;
    recordsWithExactMlEvidence: number;
    recordsCompared: number;
    recordsExcludedRulesEvidenceUnavailable: number;
    categoryCounts: CategoryCounts;
    disagreementRate: Ratio;
    analystLabeledFraudByCategory: CategoryCounts;
    analystLabeledFraudRecordsCompared: number;
    analystLabeledFraudRecordsExcludedRulesEvidenceUnavailable: number;
  };
}

export interface ModelEvaluationSummary {
  reportType: "ML_MODEL_FEEDBACK_DATASET_EVALUATION_V1";
  generatedAt: CanonicalUtcTimestamp;
  sourceDataset: SourceDataset;
  metricBasis: "BOUNDED_ANALYST_FEEDBACK_BY_EXACT_ML_MODEL_ARTIFACT";
  evaluationSubject: ModelEvaluationSubject;
  evaluationWindow: EvaluationWindow;
  population: EvaluationPopulation;
  classBalance: ClassBalance;
  lineagePolicy: {
    policy: "REQUESTED_EXACT_ARTIFACT_IDENTITY";
    identityMismatchBehavior: "EXCLUDE";
    identityMismatchReason: "MODEL_IDENTITY_MISMATCH";
  };
  supportedMetrics: ModelEvaluationMetrics;
  limitations: string[];
  warnings: string[];
}

const SUBJECT_FIELDS = [
  "subjectType",
  "modelName",
  "modelVersion",
  "featureContractVersion",
  "modelArtifactSha256",
  "identityCompleteness"
] as const;
const SUMMARY_FIELDS = [
  "reportType",
  "generatedAt",
  "sourceDataset",
  "metricBasis",
  "evaluationSubject",
  "evaluationWindow",
  "population",
  "classBalance",
  "lineagePolicy",
  "supportedMetrics",
  "limitations",
  "warnings"
] as const;
const POPULATION_FIELDS = [
  "recordsConsidered",
  "recordsWithPredictionEvidence",
  "recordsEvaluated",
  "recordsExcludedIdentityMismatch",
  "recordsExcludedSourceIdentityMismatch",
  "recordsExcludedMissingPredictionEvidence",
  "recordsExcludedUnexpectedMissingPredictionEvidence",
  "recordsExcludedInvalidPredictionEvidence"
] as const;
const SOURCE_COUNT_FIELDS = [
  "recordsReturned", "excludedUnresolvedCount", "excludedGovernanceReviewCount",
  "skippedMissingRequiredFieldCount", "skippedInvalidSourceRecordCount"
] as const;
const DISAGREEMENT_CATEGORIES = ["ML_HIGH_RULES_LOW", "RULES_HIGH_ML_LOW", "BOTH_HIGH", "BOTH_LOW"] as const;
const ML_METRIC_FIELDS = [
  "available",
  "reason",
  "classificationPolicy",
  "rankingPolicy",
  "recordsEvaluated",
  "truePositive",
  "falsePositive",
  "trueNegative",
  "falseNegative",
  "precision",
  "recall",
  "truePositiveRate",
  "falsePositiveRate",
  "falseNegativeRate",
  "precisionAtK",
  "recallAtK"
] as const;
const SHA256 = /^[a-f0-9]{64}$/;
const SAFE_IDENTITY = /^[A-Za-z0-9._-]+$/;
const REQUIRED_LIMITATIONS = [
  "ANALYST_FEEDBACK_LABELS_ARE_REVIEW_SIGNALS",
  "ML_PREDICTION_METRICS_REQUIRE_DIRECT_ML_OUTPUT_SIGNALS",
  "MODEL_SPECIFIC_EVALUATION_DOES_NOT_APPROVE_PROMOTION",
  "MODEL_SPECIFIC_EVALUATION_DOES_NOT_AUTHORIZE_PAYMENTS",
  "MODEL_SPECIFIC_EVALUATION_DOES_NOT_CHANGE_SCORING"
];
const RISK_CLASSIFICATION_POLICY = "RISK_HIGH_OR_CRITICAL_POSITIVE_V1";
const FLOAT_BUFFER = new ArrayBuffer(8);
const FLOAT_VIEW = new DataView(FLOAT_BUFFER);
const FORBIDDEN_IDENTITY_TERMS = [
  "accountid", "apikey", "authorization", "bearer", "cardid", "correlationid", "customerid",
  "deviceid", "email", "endpoint", "exceptionmessage", "feedbackid", "finaldecision",
  "groundtruth", "idempotencykey", "merchantid", "metadata", "modeltraininglabel", "password",
  "paymentauthorization", "rawfeaturevector", "rawmlrequest", "rawmlresponse", "rawpayload",
  "rawrequest", "rawresponse", "requestpayloadhash", "secret", "stacktrace", "submittedby",
  "token", "traininglabel", "transactionid"
];

export function isValidModelEvaluationSummary(
  summary: unknown, subject: unknown, reportGeneratedAt: unknown, cardGeneratedAt: unknown
): summary is ModelEvaluationSummary {
  if (!hasExactKeys(summary, SUMMARY_FIELDS)) {
    return false;
  }
  const { population, classBalance, sourceDataset, supportedMetrics } = summary;
  if (summary.reportType !== "ML_MODEL_FEEDBACK_DATASET_EVALUATION_V1"
      || summary.generatedAt !== reportGeneratedAt
      || !isOrderedCanonicalUtcTimestamp(summary.generatedAt, cardGeneratedAt)
      || summary.metricBasis !== "BOUNDED_ANALYST_FEEDBACK_BY_EXACT_ML_MODEL_ARTIFACT"
      || !sameSubject(summary.evaluationSubject, subject)
      || !isValidEvaluationWindow(summary.evaluationWindow)
      || !isValidPopulation(population)
      || !isClassBalance(classBalance)
      || classBalance.positiveClassCount + classBalance.negativeClassCount !== population.recordsEvaluated
      || !isValidSourceDataset(sourceDataset)
      || sourceDataset.recordsReturned !== population.recordsConsidered
      || !isValidLineagePolicy(summary.lineagePolicy)
      || !isValidSupportedMetrics(supportedMetrics, population.recordsEvaluated, classBalance)
      || !sameOrderedValues(summary.limitations, REQUIRED_LIMITATIONS)
      || !sameOrderedValues(summary.warnings, expectedWarnings(sourceDataset, population, classBalance))) {
    return false;
  }
  return population.recordsConsidered === population.recordsEvaluated
    + population.recordsExcludedIdentityMismatch
    + population.recordsExcludedSourceIdentityMismatch
    + population.recordsExcludedMissingPredictionEvidence
    + population.recordsExcludedUnexpectedMissingPredictionEvidence
    + population.recordsExcludedInvalidPredictionEvidence
    && population.recordsWithPredictionEvidence === population.recordsEvaluated
      + population.recordsExcludedIdentityMismatch;
}

export function isValidModelEvaluationSubject(subject: unknown): subject is ModelEvaluationSubject {
  return hasExactKeys(subject, SUBJECT_FIELDS)
    && subject.subjectType === "ML_MODEL"
    && isValidIdentity(subject.modelName, 64)
    && isValidIdentity(subject.modelVersion, 64)
    && isValidIdentity(subject.featureContractVersion, 96)
    && isSha256(subject.modelArtifactSha256)
    && subject.identityCompleteness === "COMPLETE";
}

export function sameOrderedValues(actual: unknown, expected: readonly string[]): actual is string[] {
  return Array.isArray(actual)
    && actual.length === expected.length
    && actual.every((value, index) => value === expected[index]);
}

function isValidEvaluationWindow(window: unknown): window is EvaluationWindow {
  if (!hasExactKeys(window, ["timeBasis", "fromInclusive", "toInclusive"])) {
    return false;
  }
  if (window.timeBasis !== "FEEDBACK_CREATED_AT") {
    return false;
  }
  const validFrom = window.fromInclusive === null || isCanonicalUtcTimestamp(window.fromInclusive);
  const validTo = window.toInclusive === null || isCanonicalUtcTimestamp(window.toInclusive);
  return validFrom
    && validTo
    && (window.fromInclusive === null
      || window.toInclusive === null
      || isOrderedCanonicalUtcTimestamp(window.fromInclusive, window.toInclusive));
}

function isValidPopulation(population: unknown): population is EvaluationPopulation {
  return hasExactKeys(population, POPULATION_FIELDS)
    && hasCounts(population, POPULATION_FIELDS);
}

function isClassBalance(balance: unknown): balance is ClassBalance {
  return hasExactKeys(balance, ["positiveClassCount", "negativeClassCount"])
    && isCount(balance.positiveClassCount) && isCount(balance.negativeClassCount);
}

function isValidSourceDataset(source: unknown): source is SourceDataset {
  return hasExactKeys(source, ["datasetVersion", "sha256", "rawRowsRead", ...SOURCE_COUNT_FIELDS, "truncated"])
    && source.datasetVersion === "feedback-dataset-v3"
    && isSha256(source.sha256)
    && isCount(source.rawRowsRead, 1001)
    && hasCounts(source, SOURCE_COUNT_FIELDS)
    && typeof source.truncated === "boolean"
    && source.rawRowsRead === source.recordsReturned
      + source.excludedUnresolvedCount
      + source.excludedGovernanceReviewCount
      + source.skippedMissingRequiredFieldCount
      + source.skippedInvalidSourceRecordCount
      + (source.truncated ? 1 : 0);
}

function isValidLineagePolicy(policy: unknown): policy is ModelEvaluationSummary["lineagePolicy"] {
  return hasExactKeys(policy, ["policy", "identityMismatchBehavior", "identityMismatchReason"])
    && policy.policy === "REQUESTED_EXACT_ARTIFACT_IDENTITY"
    && policy.identityMismatchBehavior === "EXCLUDE"
    && policy.identityMismatchReason === "MODEL_IDENTITY_MISMATCH";
}

function isValidSupportedMetrics(metrics: unknown, recordsEvaluated: number, classBalance: ClassBalance) {
  if (!hasExactKeys(metrics, ["classBalance", "mlPredictionMetrics", "rulesVsMlDisagreement"])
      || !hasExactKeys(metrics.mlPredictionMetrics, ML_METRIC_FIELDS)
      || !hasCounts(metrics.mlPredictionMetrics, ["truePositive", "falsePositive", "trueNegative", "falseNegative"])) {
    return false;
  }
  const prediction = metrics.mlPredictionMetrics;
  const { truePositive: tp, falsePositive: fp, trueNegative: tn, falseNegative: fn } = prediction;
  return hasExactKeys(metrics.classBalance, ["available", "reason"])
    && isExpectedAvailability(
      metrics.classBalance,
      recordsEvaluated > 0,
      "INSUFFICIENT_MODEL_LINEAGE_RECORDS"
    )
    && isExpectedAvailability(prediction, recordsEvaluated > 0, "MODEL_PREDICTION_SIGNAL_UNAVAILABLE")
    && prediction.classificationPolicy === RISK_CLASSIFICATION_POLICY
    && prediction.rankingPolicy === "EXACT_ML_PREDICTION_SCORE_DESC_EVALUATION_RECORD_ID_ASC_V1"
    && prediction.recordsEvaluated === recordsEvaluated
    && tp + fn === classBalance.positiveClassCount
    && tn + fp === classBalance.negativeClassCount
    && tp + fp + tn + fn === recordsEvaluated
    && isExpectedMetric(prediction.precision, tp, tp + fp, "NO_PREDICTED_POSITIVES")
    && isExpectedMetric(prediction.recall, tp, tp + fn, "NO_ACTUAL_POSITIVES")
    && isExpectedMetric(prediction.truePositiveRate, tp, tp + fn, "NO_ACTUAL_POSITIVES")
    && isExpectedMetric(prediction.falsePositiveRate, fp, fp + tn, "NO_ACTUAL_NEGATIVES")
    && isExpectedMetric(prediction.falseNegativeRate, fn, fn + tp, "NO_ACTUAL_POSITIVES")
    && isValidRankedMetrics(
      prediction.precisionAtK,
      prediction.recallAtK,
      recordsEvaluated,
      classBalance.positiveClassCount
    )
    && isValidDisagreement(
      metrics.rulesVsMlDisagreement,
      recordsEvaluated,
      classBalance.positiveClassCount
    );
}

function isValidDisagreement(disagreement: unknown, recordsEvaluated: number, positiveClassCount: number) {
  if (!hasExactKeys(disagreement, [
      "available",
      "reason",
      "classificationPolicy",
      "recordsWithExactMlEvidence",
      "recordsCompared",
      "recordsExcludedRulesEvidenceUnavailable",
      "categoryCounts",
      "disagreementRate",
      "analystLabeledFraudByCategory",
      "analystLabeledFraudRecordsCompared",
      "analystLabeledFraudRecordsExcludedRulesEvidenceUnavailable"
    ])) {
    return false;
  }
  const { categoryCounts, analystLabeledFraudByCategory } = disagreement;
  return disagreement.classificationPolicy === RISK_CLASSIFICATION_POLICY
    && disagreement.recordsWithExactMlEvidence === recordsEvaluated
    && isCount(disagreement.recordsCompared)
    && isCount(disagreement.recordsExcludedRulesEvidenceUnavailable)
    && hasExactKeys(categoryCounts, DISAGREEMENT_CATEGORIES)
    && hasCounts(categoryCounts, DISAGREEMENT_CATEGORIES)
    && disagreement.recordsCompared + disagreement.recordsExcludedRulesEvidenceUnavailable === recordsEvaluated
    && Object.values(categoryCounts).reduce((total, count) => total + count, 0) === disagreement.recordsCompared
    && isExpectedMetric(
      disagreement.disagreementRate,
      categoryCounts.ML_HIGH_RULES_LOW + categoryCounts.RULES_HIGH_ML_LOW,
      disagreement.recordsCompared,
      "RULES_SIGNAL_UNAVAILABLE"
    )
    && hasExactKeys(analystLabeledFraudByCategory, DISAGREEMENT_CATEGORIES)
    && hasCounts(analystLabeledFraudByCategory, DISAGREEMENT_CATEGORIES)
    && DISAGREEMENT_CATEGORIES.every((field) => analystLabeledFraudByCategory[field] <= categoryCounts[field])
    && isCount(disagreement.analystLabeledFraudRecordsCompared)
    && isCount(disagreement.analystLabeledFraudRecordsExcludedRulesEvidenceUnavailable)
    && Object.values(analystLabeledFraudByCategory)
      .reduce((total, count) => total + count, 0) === disagreement.analystLabeledFraudRecordsCompared
    && disagreement.analystLabeledFraudRecordsCompared
      + disagreement.analystLabeledFraudRecordsExcludedRulesEvidenceUnavailable === positiveClassCount
    && isExpectedAvailability(disagreement, disagreement.recordsCompared > 0, "RULES_SIGNAL_UNAVAILABLE");
}

function isExpectedAvailability(value: unknown, expectedAvailable: boolean, unavailableReason: string) {
  return isPlainObject(value)
    && typeof value.available === "boolean"
    && value.available === expectedAvailable
    && value.reason === (expectedAvailable ? null : unavailableReason);
}

function isExpectedMetric(metric: unknown, numerator: number, denominator: number, unavailableReason: string) {
  if (!hasExactKeys(metric, ["available", "reason", "value"])) {
    return false;
  }
  if (denominator === 0) {
    return metric.available === false && metric.reason === unavailableReason && metric.value === null;
  }
  return metric.available === true
    && metric.reason === null
    && Number.isFinite(metric.value)
    && metric.value === roundedRatio(numerator, denominator);
}

function expectedWarnings(sourceDataset: SourceDataset, population: EvaluationPopulation, classBalance: ClassBalance) {
  const warnings: string[] = [];
  if (sourceDataset.truncated) warnings.push("SOURCE_DATASET_TRUNCATED");
  if (sourceDataset.skippedMissingRequiredFieldCount > 0) {
    warnings.push("SOURCE_DATASET_REQUIRED_FIELDS_MISSING");
  }
  if (sourceDataset.skippedInvalidSourceRecordCount > 0) {
    warnings.push("SOURCE_DATASET_INVALID_ROWS_SKIPPED");
  }
  if (population.recordsEvaluated === 0) {
    warnings.push("INSUFFICIENT_MODEL_LINEAGE_RECORDS", "MODEL_PREDICTION_SIGNAL_UNAVAILABLE");
  } else if (classBalance.positiveClassCount === 0 || classBalance.negativeClassCount === 0) {
    warnings.push("SINGLE_CLASS_MODEL_LINEAGE_RECORDS");
  }
  if (population.recordsExcludedUnexpectedMissingPredictionEvidence > 0) {
    warnings.push("UNEXPECTED_ML_EVIDENCE_LOSS");
  }
  if (population.recordsExcludedInvalidPredictionEvidence > 0) {
    warnings.push("INVALID_ML_EVIDENCE_PRESENT");
  }
  if (population.recordsEvaluated < population.recordsConsidered) {
    warnings.push("MODEL_EVALUATION_PARTIAL_COVERAGE");
  }
  return warnings.sort();
}

function roundedRatio(numerator: number, denominator: number) {
  const value = numerator / denominator;
  FLOAT_VIEW.setFloat64(0, value, false);
  const high = FLOAT_VIEW.getUint32(0, false);
  const low = FLOAT_VIEW.getUint32(4, false);
  const exponentBits = (high >>> 20) & 0x7ff;
  const fraction = (BigInt(high & 0xfffff) << 32n) | BigInt(low);
  const significand = exponentBits === 0 ? fraction : (1n << 52n) | fraction;
  const exponent = exponentBits === 0 ? -1074 : exponentBits - 1023 - 52;
  let scaledNumerator = significand * 1_000_000n;
  let exactDenominator = 1n;
  if (exponent >= 0) {
    scaledNumerator <<= BigInt(exponent);
  } else {
    exactDenominator <<= BigInt(-exponent);
  }
  let rounded = scaledNumerator / exactDenominator;
  const remainder = scaledNumerator % exactDenominator;
  if (remainder * 2n > exactDenominator
      || (remainder * 2n === exactDenominator && rounded % 2n === 1n)) {
    rounded += 1n;
  }
  return Number(rounded) / 1_000_000;
}

function isValidRankedMetrics(precisionAtK: unknown, recallAtK: unknown, recordsEvaluated: number, totalPositive: number) {
  if (!isPlainObject(precisionAtK)
      || !isPlainObject(recallAtK)
      || Object.keys(precisionAtK).length === 0
      || Object.keys(precisionAtK).length > 32
      || !sameKeys(precisionAtK, recallAtK)) {
    return false;
  }
  const prefixes = [];
  for (const [key, precisionRow] of Object.entries(precisionAtK)) {
    const recallRow = recallAtK[key];
    if (!isRankingRow(precisionRow, key) || !isRankingRow(recallRow, key)
        || recallRow.requestedK !== precisionRow.requestedK
        || recallRow.actualK !== precisionRow.actualK
        || precisionRow.actualK !== Math.min(precisionRow.requestedK, recordsEvaluated)) {
      return false;
    }
    const matchingPositiveCounts: number[] = [];
    for (let positiveAtK = 0; positiveAtK <= Math.min(precisionRow.actualK, totalPositive); positiveAtK += 1) {
      const precisionMatches = isExpectedMetric(
        precisionRow.value,
        positiveAtK,
        precisionRow.actualK,
        "NO_SCORED_RECORDS"
      );
      const recallMatches = isExpectedMetric(
        recallRow.value,
        recordsEvaluated > 0 ? positiveAtK : 0,
        recordsEvaluated > 0 ? totalPositive : 0,
        recordsEvaluated > 0 ? "NO_POSITIVE_RECORDS" : "NO_SCORED_RECORDS"
      );
      if (precisionMatches && recallMatches) {
        matchingPositiveCounts.push(positiveAtK);
      }
    }
    const [positiveCount] = matchingPositiveCounts;
    if (positiveCount === undefined || matchingPositiveCounts.length !== 1) {
      return false;
    }
    prefixes.push({
      requestedK: precisionRow.requestedK,
      actualK: precisionRow.actualK,
      positiveCount
    });
  }
  prefixes.sort((left, right) => left.requestedK - right.requestedK);
  let previousActualK = 0;
  let previousPositiveCount = 0;
  for (const prefix of prefixes) {
    if (prefix.actualK < previousActualK
        || prefix.positiveCount < previousPositiveCount
        || prefix.positiveCount - previousPositiveCount > prefix.actualK - previousActualK) {
      return false;
    }
    previousActualK = prefix.actualK;
    previousPositiveCount = prefix.positiveCount;
  }
  return previousActualK !== recordsEvaluated || previousPositiveCount === totalPositive;
}

function isRankingRow(row: unknown, key: string): row is RankingRow<unknown> {
  return hasExactKeys(row, ["requestedK", "actualK", "value"])
    && typeof row.requestedK === "number"
    && Number.isInteger(row.requestedK)
    && row.requestedK > 0
    && row.requestedK <= 1000
    && String(row.requestedK) === key
    && isCount(row.actualK);
}

function isValidIdentity(value: unknown, maximumLength: number): value is string {
  if (typeof value !== "string"
      || value.length === 0
      || value.length > maximumLength
      || !SAFE_IDENTITY.test(value)) {
    return false;
  }
  const compact = value.toLowerCase().replace(/[^a-z0-9]/g, "");
  return FORBIDDEN_IDENTITY_TERMS.every((term) => !compact.includes(term));
}

function sameSubject(actual: unknown, expected: unknown) {
  return isValidModelEvaluationSubject(actual)
    && isPlainObject(expected)
    && SUBJECT_FIELDS.every((field) => actual[field] === expected[field]);
}

function isCount(value: unknown, maximum = 1000): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= 0 && value <= maximum;
}

function hasCounts<Value extends Record<string, unknown>, const Key extends string>(
  value: Value, fields: readonly Key[]
): value is Value & Record<Key, number> {
  return fields.every((field) => isCount(value[field]));
}

export function isSha256(value: unknown): value is string {
  return typeof value === "string" && SHA256.test(value);
}

function sameKeys(left: Record<string, unknown>, right: Record<string, unknown>) {
  const leftKeys = Object.keys(left).sort();
  const rightKeys = Object.keys(right).sort();
  return leftKeys.length === rightKeys.length && leftKeys.every((key, index) => key === rightKeys[index]);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function hasExactKeys<const Key extends string>(value: unknown, keys: readonly Key[]): value is Record<Key, unknown> {
  return isPlainObject(value)
    && Object.keys(value).length === keys.length
    && keys.every((key) => Object.prototype.propertyIsEnumerable.call(value, key));
}
