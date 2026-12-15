import { isScoringOccurrenceToken } from "./transactionOccurrence.js";
import type { ScoringOccurrenceToken } from "./transactionOccurrence.js";

export const FRAUD_FEEDBACK_LABELS = Object.freeze([
  "CONFIRMED_FRAUD",
  "CONFIRMED_LEGITIMATE",
  "INCONCLUSIVE",
  "NEEDS_MORE_INFO"
] as const);

export const ANALYST_DECISIONS = Object.freeze([
  "MARKED_FRAUD",
  "MARKED_LEGITIMATE",
  "MARKED_INCONCLUSIVE",
  "REQUESTED_MORE_INFO"
] as const);

export const FRAUD_FEEDBACK_REASON_CODES = Object.freeze([
  "CUSTOMER_CONFIRMED_FRAUD",
  "CUSTOMER_CONFIRMED_LEGITIMATE",
  "DOCUMENTATION_CONFIRMED_FRAUD",
  "DOCUMENTATION_CONFIRMED_LEGITIMATE",
  "MERCHANT_CONFIRMED",
  "CHARGEBACK_SIGNAL",
  "ACCOUNT_TAKEOVER_INDICATOR",
  "FALSE_POSITIVE_PATTERN",
  "INSUFFICIENT_EVIDENCE",
  "NEEDS_CUSTOMER_CONTACT",
  "ANALYST_CONFIRMED_FRAUD",
  "ANALYST_CONFIRMED_LEGITIMATE",
  "ANALYST_INCONCLUSIVE",
  "ANALYST_NEEDS_MORE_INFO"
] as const);

export type FraudFeedbackLabel = (typeof FRAUD_FEEDBACK_LABELS)[number];
export type AnalystDecision = (typeof ANALYST_DECISIONS)[number];
export type FraudFeedbackReasonCode = (typeof FRAUD_FEEDBACK_REASON_CODES)[number];

const LABEL_SET: ReadonlySet<string> = new Set(FRAUD_FEEDBACK_LABELS);
const DECISION_SET: ReadonlySet<string> = new Set(ANALYST_DECISIONS);
const REASON_CODE_SET: ReadonlySet<string> = new Set(FRAUD_FEEDBACK_REASON_CODES);
const DECISION_LABEL_MAP: Readonly<Record<AnalystDecision, FraudFeedbackLabel>> = Object.freeze({
  MARKED_FRAUD: "CONFIRMED_FRAUD",
  MARKED_LEGITIMATE: "CONFIRMED_LEGITIMATE",
  MARKED_INCONCLUSIVE: "INCONCLUSIVE",
  REQUESTED_MORE_INFO: "NEEDS_MORE_INFO"
});
const LABEL_REASON_CODE_MAP: Readonly<Record<FraudFeedbackLabel, ReadonlySet<string>>> = Object.freeze({
  CONFIRMED_FRAUD: new Set([
    "CUSTOMER_CONFIRMED_FRAUD",
    "DOCUMENTATION_CONFIRMED_FRAUD",
    "CHARGEBACK_SIGNAL",
    "ACCOUNT_TAKEOVER_INDICATOR",
    "ANALYST_CONFIRMED_FRAUD"
  ]),
  CONFIRMED_LEGITIMATE: new Set([
    "CUSTOMER_CONFIRMED_LEGITIMATE",
    "DOCUMENTATION_CONFIRMED_LEGITIMATE",
    "MERCHANT_CONFIRMED",
    "FALSE_POSITIVE_PATTERN",
    "ANALYST_CONFIRMED_LEGITIMATE"
  ]),
  INCONCLUSIVE: new Set([
    "INSUFFICIENT_EVIDENCE",
    "ANALYST_INCONCLUSIVE"
  ]),
  NEEDS_MORE_INFO: new Set([
    "NEEDS_CUSTOMER_CONTACT",
    "INSUFFICIENT_EVIDENCE",
    "ANALYST_NEEDS_MORE_INFO"
  ])
});
const REASON_CODE_PATTERN = /^[A-Z0-9_]+$/;
const MAX_REASON_CODES = 10;
const MAX_REASON_CODE_LENGTH = 128;
const MAX_NOTES_LENGTH = 500;
const UNSAFE_TERMS = [
  "token",
  "secret",
  "password",
  ["raw", "payload"].join(""),
  ["raw", "ml", "request"].join(""),
  ["raw", "ml", "response"].join(""),
  ["raw", "feature", "vector"].join(""),
  ["raw", "evidence"].join(""),
  ["stack", "trace"].join(""),
  ["exception", "message"].join(""),
  ["final", "decision"].join(""),
  ["payment", "decision"].join(""),
  ["payment", "authorization"].join(""),
  ["approve", "payment"].join(""),
  ["decline", "payment"].join(""),
  ["block", "transaction"].join(""),
  ["authorize", "payment"].join("")
];

export interface ValidatedFraudFeedbackRequest {
  analystDecision: AnalystDecision;
  feedbackLabel: FraudFeedbackLabel;
  scoringOccurrenceToken: ScoringOccurrenceToken;
  decisionReasonCodes: string[];
  notes: string | null;
}

export type FraudFeedbackValidation =
  | Readonly<{ valid: true; request: Readonly<ValidatedFraudFeedbackRequest> }>
  | Readonly<{ valid: false; reason: string }>;

export function isValidFraudFeedbackDecisionLabelPair(decision: unknown, label: unknown): boolean {
  return isAnalystDecision(decision) && isFraudFeedbackLabel(label)
    && DECISION_LABEL_MAP[decision] === label;
}

export function isValidFraudFeedbackReasonCodes(label: unknown, reasonCodes: unknown): boolean {
  if (!isFraudFeedbackLabel(label) || !isUnknownArray(reasonCodes)
      || reasonCodes.length === 0 || reasonCodes.length > MAX_REASON_CODES
      || !reasonCodes.every(isReasonCode)) {
    return false;
  }

  return reasonCodes.every((code) => code.trim() === code
    && !containsUnsafeTerm(code)
    && REASON_CODE_SET.has(code.trim())
    && LABEL_REASON_CODE_MAP[label].has(code.trim()));
}

export function validateFraudFeedbackRequest(request: unknown): FraudFeedbackValidation {
  if (!isRecord(request)) {
    return invalid("INVALID_FEEDBACK_REQUEST");
  }
  const analystDecision = request.analystDecision;
  if (!isAnalystDecision(analystDecision)) {
    return invalid("INVALID_ANALYST_DECISION");
  }
  const feedbackLabel = request.feedbackLabel;
  if (!isFraudFeedbackLabel(feedbackLabel)) {
    return invalid("INVALID_FEEDBACK_LABEL");
  }
  if (!isValidFraudFeedbackDecisionLabelPair(analystDecision, feedbackLabel)) {
    return invalid("FEEDBACK_DECISION_LABEL_MISMATCH");
  }

  const reasonCodes = request.decisionReasonCodes;
  if (reasonCodes === null || reasonCodes === undefined) {
    return invalid("REASON_CODES_REQUIRED");
  }
  if (!isUnknownArray(reasonCodes)) {
    return invalid("INVALID_REASON_CODES");
  }
  if (reasonCodes.length === 0) {
    return invalid("REASON_CODES_REQUIRED");
  }
  if (reasonCodes.length > MAX_REASON_CODES) {
    return invalid("INVALID_REASON_CODES");
  }
  if (!reasonCodes.every(isReasonCode)) {
    return invalid("INVALID_REASON_CODE");
  }
  if (reasonCodes.some(containsUnsafeTerm)) {
    return invalid("UNSAFE_REASON_CODE");
  }
  if (!reasonCodes.every((code) => REASON_CODE_SET.has(code.trim()))) {
    return invalid("UNKNOWN_REASON_CODE");
  }
  if (!reasonCodes.every((code) => LABEL_REASON_CODE_MAP[feedbackLabel].has(code.trim()))) {
    return invalid("REASON_CODE_LABEL_MISMATCH");
  }

  const rawNotes = request.notes;
  let notes: string | null;
  if (rawNotes !== null && rawNotes !== undefined) {
    if (typeof rawNotes !== "string" || rawNotes.length > MAX_NOTES_LENGTH) {
      return invalid("INVALID_NOTES");
    }
    if (containsUnsafeTerm(rawNotes)) {
      return invalid("UNSAFE_NOTES");
    }
    notes = normalizeNotes(rawNotes);
  } else {
    notes = null;
  }
  if (!isScoringOccurrenceToken(request.scoringOccurrenceToken)) {
    return invalid("INVALID_SCORING_OCCURRENCE_TOKEN");
  }

  return Object.freeze({
    valid: true,
    request: Object.freeze({
      analystDecision,
      feedbackLabel,
      scoringOccurrenceToken: request.scoringOccurrenceToken,
      decisionReasonCodes: reasonCodes.map((code: string) => code.trim()),
      notes
    })
  });
}

function isFraudFeedbackLabel(value: unknown): value is FraudFeedbackLabel {
  return typeof value === "string" && LABEL_SET.has(value);
}

function isAnalystDecision(value: unknown): value is AnalystDecision {
  return typeof value === "string" && DECISION_SET.has(value);
}

function isReasonCode(value: unknown): value is string {
  return typeof value === "string"
    && value.trim().length > 0
    && value.trim().length <= MAX_REASON_CODE_LENGTH
    && REASON_CODE_PATTERN.test(value.trim());
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function isUnknownArray(value: unknown): value is unknown[] {
  return Array.isArray(value);
}

function normalizeNotes(value: string): string | null {
  return value.trim() === "" ? null : value.trim();
}

function containsUnsafeTerm(value: string): boolean {
  const compact = value.toLowerCase().replace(/[^a-z0-9]+/g, "");
  return UNSAFE_TERMS.some((term) => compact.includes(term));
}

function invalid(reason: string): FraudFeedbackValidation {
  return Object.freeze({ valid: false, reason });
}
