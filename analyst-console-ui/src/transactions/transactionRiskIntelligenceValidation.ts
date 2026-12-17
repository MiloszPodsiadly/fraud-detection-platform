import * as engineIntelligenceContract from "../engineIntelligence/engineIntelligenceContractValidation.js";
import { isValidMoneyResponse } from "./moneyResponse.js";
import { isValidScoredTransactionTimestamp } from "./scoredTransactionTimestamp.js";
import { isScoringOccurrenceToken } from "./transactionOccurrence.js";
import type { ScoredTransactionDetail, TransactionDetailValidation } from "./transactionDetailContract.js";

const DETAIL_STATUSES = new Set(["AVAILABLE", "ABSENT", "UNAVAILABLE", "DEGRADED"]);
const ANALYST_RECOMMENDATION_STATUSES = new Set([
  "AVAILABLE",
  "ABSENT",
  "NOT_APPLICABLE",
  "INSUFFICIENT_DATA",
  "UNAVAILABLE",
  "DEGRADED"
]);
const ANALYST_RECOMMENDATION_REQUIRED_STATUSES = new Set(["AVAILABLE", "DEGRADED"]);
const ANALYST_RECOMMENDATIONS = new Set([
  "RECOMMEND_REVIEW",
  "RECOMMEND_CASE_CREATION",
  "RECOMMEND_STEP_UP_REVIEW",
  "RECOMMEND_MONITOR",
  "RECOMMEND_NO_ACTION"
]);
const ANALYST_RECOMMENDATION_CONFIDENCES = new Set(["UNKNOWN", "LOW", "MEDIUM"]);
const ANALYST_RECOMMENDATION_SOURCES = new Set([
  "RULES_RISK",
  "ENGINE_COMPARISON",
  "RISK_MISMATCH",
  "ENGINE_INTELLIGENCE_ABSENT",
  "ENGINE_INTELLIGENCE_DEGRADED",
  "ENGINE_INTELLIGENCE_UNAVAILABLE",
  "NOT_APPLICABLE"
]);
const NON_DECISIONING_FLAGS = [
  "notPaymentAuthorization",
  "notAutomaticDecisioning",
  "notCaseAction",
  "notWorkflowAction",
  "notModelPromotion",
  "notThresholdRecommendation"
];
const MAX_WARNINGS = 10;
const MAX_REASON_CODES = 5;
const DETAIL_KEYS = [
  "transactionId",
  "customerId",
  "correlationId",
  "transactionTimestamp",
  "scoredAt",
  "scoringOccurrenceToken",
  "transactionAmount",
  "merchantInfo",
  "fraudScore",
  "riskLevel",
  "alertRecommended",
  "reasonCodes",
  "engineIntelligence",
  "analystRecommendation"
];
const MERCHANT_INFO_KEYS = [
  "merchantId",
  "merchantName",
  "merchantCategoryCode",
  "merchantCategory",
  "channel",
  "acquiringCountryCode"
];
const ENGINE_INTELLIGENCE_KEYS = [
  "status",
  "contractVersion",
  "generatedAt",
  "comparison",
  "engines",
  "diagnosticSignals",
  "warnings"
];
const ANALYST_RECOMMENDATION_KEYS = [
  "status",
  "recommendation",
  "recommendationVersion",
  "generatedAt",
  "confidence",
  "source",
  "reasonCodes",
  "warnings",
  "nonDecisioning"
];

const UNSAFE_FIELD_NAMES = [
  ["raw", "ml", "request"].join(""),
  ["raw", "ml", "response"].join(""),
  ["raw", "feature", "vector"].join(""),
  ["fraud", "engine", "result"].join(""),
  ["raw", "evidence"].join(""),
  ["raw", "payload"].join(""),
  ["ground", "truth"].join(""),
  ["training", "label"].join(""),
  ["final", "decision"].join(""),
  ["payment", "authorization"].join(""),
  ["stack", "trace"].join(""),
  ["exception", "message"].join(""),
  "token",
  "secret"
];
/**
 * @param {unknown} detail
 * @returns {import("./transactionDetailContract.js").TransactionDetailValidation}
 */
export function validateTransactionRiskIntelligenceDetail(detail: unknown): TransactionDetailValidation {
  if (!engineIntelligenceContract.isPlainObject(detail)) {
    return invalid("INVALID_DETAIL_RESPONSE");
  }
  if (containsUnsafeFieldName(detail)) {
    return invalid("UNSAFE_DETAIL_RESPONSE");
  }
  if (!engineIntelligenceContract.hasOnlyKnownKeys(detail, DETAIL_KEYS)) {
    return invalid("INVALID_DETAIL_RESPONSE");
  }
  if (!safeString(detail.transactionId)) {
    return invalid("MISSING_TRANSACTION_ID");
  }
  if (!isScoringOccurrenceToken(detail.scoringOccurrenceToken)) {
    return invalid("INVALID_SCORING_OCCURRENCE_TOKEN");
  }
  if (!engineIntelligenceContract.optionalOneOf(detail.riskLevel, engineIntelligenceContract.RISK_LEVELS)) {
    return invalid("INVALID_DETAIL_RISK_LEVEL");
  }
  if (!isOptionalSafeString(detail.correlationId)) {
    return invalid("INVALID_DETAIL_CORRELATION_ID");
  }
  if (!isOptionalSafeString(detail.customerId)) {
    return invalid("INVALID_DETAIL_CUSTOMER_ID");
  }
  if (!isOptionalFraudScore(detail.fraudScore)) {
    return invalid("INVALID_DETAIL_FRAUD_SCORE");
  }
  if (!isOptionalMerchantInfo(detail.merchantInfo)) {
    return invalid("INVALID_DETAIL_MERCHANT_INFO");
  }
  if (!validOptionalTimestamp(detail.transactionTimestamp) || !validOptionalTimestamp(detail.scoredAt)) {
    return invalid("INVALID_DETAIL_TIMESTAMP");
  }
  if (detail.alertRecommended != null && typeof detail.alertRecommended !== "boolean") {
    return invalid("INVALID_DETAIL_ALERT_RECOMMENDED");
  }
  if (!isValidMoneyResponse(detail.transactionAmount)) {
    return invalid("INVALID_DETAIL_TRANSACTION_AMOUNT");
  }
  if (!isBoundedArray(detail.reasonCodes, MAX_REASON_CODES) || !detail.reasonCodes.every((reasonCode) => safeString(reasonCode))) {
    return invalid("INVALID_DETAIL_REASON_CODES");
  }
  if (!detail.engineIntelligence || typeof detail.engineIntelligence !== "object" || Array.isArray(detail.engineIntelligence)) {
    return invalid("MISSING_ENGINE_INTELLIGENCE");
  }
  const engineIntelligence = detail.engineIntelligence;
  if (!engineIntelligenceContract.hasOnlyKeys(engineIntelligence, ENGINE_INTELLIGENCE_KEYS)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_ENVELOPE");
  }
  if (typeof engineIntelligence.status !== "string" || !DETAIL_STATUSES.has(engineIntelligence.status)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_STATUS");
  }
  if (!isNumberOrNull(engineIntelligence.contractVersion) || !isStringOrNull(engineIntelligence.generatedAt)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_METADATA");
  }
  if (engineIntelligence.status === "AVAILABLE" || engineIntelligence.status === "DEGRADED") {
    if (
      !engineIntelligenceContract.isSupportedEngineIntelligenceVersion(engineIntelligence.contractVersion)
      || !parseableDateString(engineIntelligence.generatedAt)
    ) {
      return invalid("INVALID_ENGINE_INTELLIGENCE_METADATA");
    }
    if (engineIntelligence.comparison === null) {
      return invalid("INVALID_ENGINE_INTELLIGENCE_COMPARISON");
    }
  } else if (
    engineIntelligence.contractVersion !== null
    || engineIntelligence.generatedAt !== null
    || engineIntelligence.comparison !== null
    || !Array.isArray(engineIntelligence.engines)
    || engineIntelligence.engines.length !== 0
    || !Array.isArray(engineIntelligence.diagnosticSignals)
    || engineIntelligence.diagnosticSignals.length !== 0
    || !Array.isArray(engineIntelligence.warnings)
    || engineIntelligence.warnings.length !== 0
  ) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_EMPTY_STATE");
  }
  if (engineIntelligence.comparison !== null && !isComparisonShape(engineIntelligence.comparison)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_COMPARISON");
  }
  if (!isBoundedArray(engineIntelligence.engines, engineIntelligenceContract.maxEngineCountForVersion(engineIntelligence.contractVersion))) {
    return invalid("ENGINE_LIMIT_EXCEEDED");
  }
  if (!engineIntelligence.engines.every((engine) => isEngineShape(engine, engineIntelligence.contractVersion))) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_ENGINE");
  }
  const engineIntelligenceHasPayload = engineIntelligence.status === "AVAILABLE" || engineIntelligence.status === "DEGRADED";
  if (engineIntelligenceHasPayload
    && !hasUniqueCanonicalEngineOrder(engineIntelligence.engines, engineIntelligence.contractVersion)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER");
  }
  if ((engineIntelligence.status === "AVAILABLE" || engineIntelligence.status === "DEGRADED")
    && !engineIntelligenceContract.hasRequiredRulesMlEngineSet(
      engineIntelligence.engines, engineIntelligence.contractVersion
    )) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER");
  }
  if (!isBoundedArray(engineIntelligence.diagnosticSignals, engineIntelligenceContract.MAX_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS)) {
    return invalid("DIAGNOSTIC_SIGNAL_LIMIT_EXCEEDED");
  }
  if (!engineIntelligence.diagnosticSignals.every((signal) => isDiagnosticSignalShape(signal, engineIntelligence.contractVersion))) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL");
  }
  if (!isBoundedArray(engineIntelligence.warnings, MAX_WARNINGS)) {
    return invalid("WARNING_LIMIT_EXCEEDED");
  }
  if (!engineIntelligence.warnings.every(isWarningShape)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_WARNING");
  }
  if ((engineIntelligence.status === "AVAILABLE" || engineIntelligence.status === "DEGRADED")
    && engineIntelligence.status !== engineIntelligenceContract.deriveEngineIntelligenceResponseStatus(
      engineIntelligence.engines,
      engineIntelligence.warnings,
      engineIntelligence.contractVersion
    )) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_STATUS");
  }
  if ((engineIntelligence.status === "AVAILABLE" || engineIntelligence.status === "DEGRADED")
    && !engineIntelligenceContract.isComparisonCoherent(engineIntelligence.comparison, engineIntelligence.engines)) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_COMPARISON");
  }
  if (engineIntelligenceHasPayload && !engineIntelligenceContract.areDiagnosticSignalsCoherent(
    engineIntelligence.diagnosticSignals, engineIntelligence.engines, engineIntelligence.contractVersion
  )) {
    return invalid("INVALID_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL");
  }
  const analystRecommendationValidation = validateAnalystRecommendation(detail.analystRecommendation);
  if (!analystRecommendationValidation.valid) {
    return analystRecommendationValidation;
  }
  return Object.freeze({ valid: true, detail: detail as unknown as ScoredTransactionDetail });
}

export function isValidTransactionRiskIntelligenceDetail(detail: unknown): boolean {
  return validateTransactionRiskIntelligenceDetail(detail).valid;
}

type RecommendationValidation = Readonly<{ valid: true }> | Readonly<{ valid: false; reason: string }>;

function invalid(reason: string): Readonly<{ valid: false; reason: string }> {
  return Object.freeze({ valid: false, reason });
}

function isComparisonShape(value: unknown): value is import("../engineIntelligence/engineIntelligenceContractTypes.js").EngineComparison {
  return engineIntelligenceContract.isComparisonShape(value);
}

function isEngineShape(engine: unknown, contractVersion: unknown): engine is import("../engineIntelligence/engineIntelligenceContractTypes.js").EngineResult {
  return engineIntelligenceContract.isEngineShape(engine, contractVersion);
}

function isDiagnosticSignalShape(signal: unknown, contractVersion: unknown): signal is import("../engineIntelligence/engineIntelligenceContractTypes.js").EngineDiagnosticSignal {
  return engineIntelligenceContract.isDiagnosticSignalShape(signal, contractVersion);
}

function isWarningShape(warning: unknown): warning is import("../engineIntelligence/engineIntelligenceContractTypes.js").EngineWarning {
  return engineIntelligenceContract.isWarningShape(warning);
}

function validateAnalystRecommendation(value: unknown): RecommendationValidation {
  if (!engineIntelligenceContract.isPlainObject(value)) {
    return invalid("MISSING_ANALYST_RECOMMENDATION");
  }
  if (!engineIntelligenceContract.hasOnlyKnownKeys(value, ANALYST_RECOMMENDATION_KEYS)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_ENVELOPE");
  }
  if (!oneOf(value.status, ANALYST_RECOMMENDATION_STATUSES)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_STATUS");
  }
  if (!safeString(value.recommendationVersion, engineIntelligenceContract.MAX_RECOMMENDATION_VERSION_LENGTH)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_VERSION");
  }
  if (!oneOf(value.confidence, ANALYST_RECOMMENDATION_CONFIDENCES)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_CONFIDENCE");
  }
  if (!oneOf(value.source, ANALYST_RECOMMENDATION_SOURCES)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_SOURCE");
  }
  if (!safeStringArray(value.reasonCodes, MAX_REASON_CODES)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_REASON_CODES");
  }
  if (!isBoundedArray(value.warnings, MAX_WARNINGS)) {
    return invalid("ANALYST_RECOMMENDATION_WARNING_LIMIT_EXCEEDED");
  }
  if (!value.warnings.every(isWarningShape)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_WARNING");
  }
  if (!isNonDecisioningShape(value.nonDecisioning)) {
    return invalid("INVALID_ANALYST_RECOMMENDATION_NON_DECISIONING");
  }
  if (ANALYST_RECOMMENDATION_REQUIRED_STATUSES.has(value.status)) {
    if (!parseableDateString(value.generatedAt)) {
      return invalid("INVALID_ANALYST_RECOMMENDATION_GENERATED_AT");
    }
    if (!oneOf(value.recommendation, ANALYST_RECOMMENDATIONS)) {
      return invalid("INVALID_ANALYST_RECOMMENDATION_VALUE");
    }
    if (value.reasonCodes.length === 0) {
      return invalid("ANALYST_RECOMMENDATION_REASON_REQUIRED");
    }
  } else {
    if (value.generatedAt === undefined || (value.generatedAt !== null && !parseableDateString(value.generatedAt))) {
      return invalid("INVALID_ANALYST_RECOMMENDATION_GENERATED_AT");
    }
    if (value.recommendation !== null && value.recommendation !== undefined) {
      return invalid("INCONSISTENT_ANALYST_RECOMMENDATION_VALUE");
    }
  }
  return Object.freeze({ valid: true });
}

function isNonDecisioningShape(value: unknown): boolean {
  return engineIntelligenceContract.hasOnlyKeys(value, NON_DECISIONING_FLAGS)
    && NON_DECISIONING_FLAGS.every((flag) => value[flag] === true);
}

function isBoundedArray(value: unknown, maxLength: number): value is unknown[] {
  return Array.isArray(value) && value.length <= maxLength;
}

function safeStringArray(value: unknown, maxLength: number): value is string[] {
  return engineIntelligenceContract.safeStringArray(
    value,
    maxLength,
    engineIntelligenceContract.MAX_PUBLIC_STRING_LENGTH
  );
}

function isNumberOrNull(value: unknown): value is number | null {
  return value === null || (typeof value === "number" && Number.isFinite(value));
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

function isOptionalSafeString(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || safeString(value);
}

function isOptionalFraudScore(value: unknown): value is number | null | undefined {
  return value === undefined || value === null
    || (typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1);
}

function isOptionalMerchantInfo(value: unknown): boolean {
  return value === undefined || value === null || (
    value !== null
    && typeof value === "object"
    && !Array.isArray(value)
    && engineIntelligenceContract.hasOnlyKnownKeys(value, MERCHANT_INFO_KEYS)
    && MERCHANT_INFO_KEYS.every((key) => isOptionalSafeString(value[key]))
  );
}

function safeString(value: unknown, maxLength = engineIntelligenceContract.MAX_PUBLIC_STRING_LENGTH): value is string {
  return engineIntelligenceContract.safeString(value, maxLength);
}

function parseableDateString(value: unknown): value is import("../governance/canonicalUtcTimestamp.js").CanonicalUtcTimestamp {
  return engineIntelligenceContract.isCanonicalUtcTimestamp(value);
}

function validOptionalTimestamp(value: unknown): value is string | null | undefined {
  return value === undefined || value === null || isValidScoredTransactionTimestamp(value);
}

function oneOf(value: unknown, allowedValues: ReadonlySet<string>): value is string {
  return typeof value === "string" && allowedValues.has(value);
}

function hasUniqueCanonicalEngineOrder(values: readonly unknown[], contractVersion: unknown): boolean {
  return engineIntelligenceContract.hasUniqueCanonicalEngineOrder(values, contractVersion);
}

function containsUnsafeFieldName(value: unknown): boolean {
  if (!value || typeof value !== "object") {
    return false;
  }
  if (Array.isArray(value)) {
    return value.some(containsUnsafeFieldName);
  }
  return Object.entries(value).some(([key, nestedValue]) => (
    UNSAFE_FIELD_NAMES.includes(key.toLowerCase()) || containsUnsafeFieldName(nestedValue)
  ));
}
