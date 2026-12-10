import { isCanonicalUtcTimestamp } from "../engineIntelligence/engineIntelligenceContractValidation.js";
import {
  ANALYST_DECISIONS,
  FRAUD_FEEDBACK_LABELS,
  isValidFraudFeedbackDecisionLabelPair,
  isValidFraudFeedbackReasonCodes
} from "./fraudFeedbackValidation.js";

export interface FraudFeedbackResponse {
  feedbackId: string;
  transactionId: string;
  analystDecision: string;
  feedbackLabel: string;
  labelSource: "ANALYST_REVIEW";
  feedbackStatus: "RECORDED";
  createdAt: string;
  createdBy?: string | null;
  decisionReasonCodes: readonly string[];
  notesPresent: boolean;
  scoringOccurrenceRelation: "CURRENT" | "PRIOR" | "UNKNOWN";
}

const RESPONSE_FIELDS = new Set([
  "feedbackId",
  "transactionId",
  "customerId",
  "correlationId",
  "analystDecision",
  "feedbackLabel",
  "labelSource",
  "feedbackStatus",
  "createdAt",
  "createdBy",
  "decisionReasonCodes",
  "notesPresent",
  "fraudScore",
  "riskLevel",
  "alertRecommended",
  "scoredAt",
  "transactionTimestamp",
  "engineIntelligenceStatus",
  "comparisonType",
  "comparedEngineIds",
  "agreementStatus",
  "riskMismatchStatus",
  "scoreDeltaBucket",
  "analystRecommendationStatus",
  "analystRecommendation",
  "analystRecommendationVersion",
  "analystRecommendationGeneratedAt",
  "analystRecommendationReasonCodes",
  "scoringOccurrenceRelation"
]);
const REQUIRED_RESPONSE_FIELDS = [
  "feedbackId",
  "transactionId",
  "analystDecision",
  "feedbackLabel",
  "labelSource",
  "feedbackStatus",
  "createdAt",
  "notesPresent",
  "scoringOccurrenceRelation"
];
const TRANSACTION_ID_PATTERN = /^[A-Za-z0-9._:-]{1,128}$/;
const FEEDBACK_ID_PATTERN = /^[A-Za-z0-9._:-]{1,160}$/;
const LABELS = new Set(FRAUD_FEEDBACK_LABELS);
const DECISIONS = new Set(ANALYST_DECISIONS);
const OCCURRENCE_RELATIONS = new Set(["CURRENT", "PRIOR", "UNKNOWN"]);
const RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const ENGINE_STATUSES = new Set(["AVAILABLE", "ABSENT", "UNAVAILABLE", "DEGRADED"]);
const AGREEMENT_STATUSES = new Set([
  "AGREEMENT", "ADJACENT_RISK_VARIANCE", "DISAGREEMENT", "PARTIAL", "INSUFFICIENT_DATA",
  "REQUIRED_ENGINE_NOT_COMPARABLE"
]);
const RISK_MISMATCH_STATUSES = new Set([
  "SAME_RISK_LEVEL", "ADJACENT_RISK_LEVEL", "MATERIAL_RISK_MISMATCH", "NOT_COMPARABLE"
]);
const SCORE_DELTA_BUCKETS = new Set(["NONE", "SMALL", "MEDIUM", "LARGE", "UNAVAILABLE"]);
const RECOMMENDATION_STATUSES = new Set([
  "AVAILABLE", "ABSENT", "NOT_APPLICABLE", "INSUFFICIENT_DATA", "UNAVAILABLE", "DEGRADED"
]);
const RECOMMENDATIONS = new Set([
  "RECOMMEND_REVIEW", "RECOMMEND_CASE_CREATION", "RECOMMEND_STEP_UP_REVIEW",
  "RECOMMEND_MONITOR", "RECOMMEND_NO_ACTION"
]);
const ENGINE_IDS = ["rules.primary", "ml.python.primary"];

export function isValidFraudFeedbackResponse(
  response: unknown, expectedTransactionId: unknown
): response is FraudFeedbackResponse {
  if (!isPlainObject(response)
      || !isValidTransactionId(expectedTransactionId)
      || Object.keys(response).some((key) => !RESPONSE_FIELDS.has(key))
      || REQUIRED_RESPONSE_FIELDS.some((key) => !Object.hasOwn(response, key))) {
    return false;
  }

  return isValidFeedbackId(response.feedbackId)
    && response.transactionId === expectedTransactionId
    && isValidTransactionId(response.transactionId)
    && isTextInSet(response.analystDecision, DECISIONS)
    && isTextInSet(response.feedbackLabel, LABELS)
    && isValidFraudFeedbackDecisionLabelPair(response.analystDecision, response.feedbackLabel)
    && response.labelSource === "ANALYST_REVIEW"
    && response.feedbackStatus === "RECORDED"
    && isCanonicalUtcTimestamp(response.createdAt)
    && typeof response.notesPresent === "boolean"
    && isTextInSet(response.scoringOccurrenceRelation, OCCURRENCE_RELATIONS)
    && Object.hasOwn(response, "decisionReasonCodes")
    && isValidFraudFeedbackReasonCodes(response.feedbackLabel, response.decisionReasonCodes)
    && isOptionalNullable(response.createdBy, isValidActor)
    && isOptionalNullable(response.customerId, isBoundedText(512))
    && isOptionalNullable(response.correlationId, isBoundedText(512))
    && isOptionalNullable(response.fraudScore, Number.isFinite)
    && isOptionalNullable(response.riskLevel, (value) => isTextInSet(value, RISK_LEVELS))
    && isOptionalNullable(response.alertRecommended, (value) => typeof value === "boolean")
    && isOptionalNullable(response.scoredAt, isCanonicalUtcTimestamp)
    && isOptionalNullable(response.transactionTimestamp, isCanonicalUtcTimestamp)
    && isOptionalNullable(response.engineIntelligenceStatus, (value) => isTextInSet(value, ENGINE_STATUSES))
    && isOptionalNullable(response.comparisonType, (value) => value === "RULES_VS_ML")
    && isOptionalNullable(response.comparedEngineIds, isComparedEngineIds)
    && isOptionalNullable(response.agreementStatus, (value) => isTextInSet(value, AGREEMENT_STATUSES))
    && isOptionalNullable(response.riskMismatchStatus, (value) => isTextInSet(value, RISK_MISMATCH_STATUSES))
    && isOptionalNullable(response.scoreDeltaBucket, (value) => isTextInSet(value, SCORE_DELTA_BUCKETS))
    && isOptionalNullable(response.analystRecommendationStatus, (value) => isTextInSet(value, RECOMMENDATION_STATUSES))
    && isOptionalNullable(response.analystRecommendation, (value) => isTextInSet(value, RECOMMENDATIONS))
    && isOptionalNullable(response.analystRecommendationVersion, isBoundedText(256))
    && isOptionalNullable(response.analystRecommendationGeneratedAt, isCanonicalUtcTimestamp)
    && isOptionalNullable(response.analystRecommendationReasonCodes, isRecommendationReasonCodes);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isValidTransactionId(value: unknown): value is string {
  return typeof value === "string" && TRANSACTION_ID_PATTERN.test(value);
}

function isValidFeedbackId(value: unknown): value is string {
  return typeof value === "string" && FEEDBACK_ID_PATTERN.test(value);
}

function isValidActor(value: unknown): value is string {
  return isBoundedText(512)(value)
    && !/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(value);
}

function isBoundedText(maxLength: number): (value: unknown) => value is string {
  return (value: unknown): value is string => typeof value === "string"
    && value.trim() === value
    && value.length > 0
    && value.length <= maxLength;
}

function isOptionalNullable(value: unknown, validator: (candidate: unknown) => boolean): boolean {
  return value === undefined || value === null || validator(value);
}

function isComparedEngineIds(value: unknown): boolean {
  return isUnknownArray(value)
    && (value.length === 0 || (value.length === ENGINE_IDS.length
      && value.every((engineId, index) => engineId === ENGINE_IDS[index])));
}

function isRecommendationReasonCodes(value: unknown): boolean {
  return isUnknownArray(value)
    && value.length <= 5
    && value.every((code) => isBoundedText(128)(code) && /^[A-Z0-9_]+$/.test(code));
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function isTextInSet(value: unknown, values: ReadonlySet<string>): boolean {
  return typeof value === "string" && values.has(value);
}
