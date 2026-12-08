import { isCanonicalUtcTimestamp, isOrderedCanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import type { CanonicalUtcTimestamp } from "./canonicalUtcTimestamp.js";
import { hasExactKeys, isSha256 } from "./modelEvaluationGovernanceValidation.js";
import { SHADOW_RATE_FIELDS, isDiagnosticMetric } from "./shadowPerformanceSummaryValidation.js";
import type { DiagnosticMetric, DiagnosticRates } from "./shadowPerformanceSummaryValidation.js";

const PROMOTION_REVIEW_READINESS_REPORT_TYPE = "PROMOTION_REVIEW_READINESS_REPORT_V1";
const PROMOTION_REVIEW_READINESS_REPORT_VERSION = "1.0";
const PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS = "DIAGNOSTIC_ONLY";
const PLATFORM_EVALUATION_REPORT_TYPE = "FEEDBACK_DATASET_OFFLINE_EVALUATION_V1";
export const REQUIRED_PROMOTION_REVIEW_READINESS_BANNER =
  "Promotion review readiness is an offline diagnostic aid only. It is not model promotion approval, threshold recommendation, production decisioning approval, payment authorization, automatic approve / decline / block logic, or analyst recommendation logic.";
const PROMOTION_REVIEW_READINESS_STATUSES = [
  "INSUFFICIENT_DATA",
  "INCONCLUSIVE",
  "NOT_REVIEWABLE",
  "REVIEWABLE"
] as const;
const CHECK_STATUSES = ["PASS", "FAIL", "INCONCLUSIVE"] as const;
const CHECK_SEVERITY_VALUES = ["INFO", "LOW", "MEDIUM", "HIGH"] as const;
const MAX_DIAGNOSTIC_RECORDS = 1000;
const MAX_CHECKS = 50;
const MAX_MACHINE_CODE_ITEMS = 20;
const MAX_CHECK_NAME_LENGTH = 128;
const MAX_MACHINE_CODE_LENGTH = 128;
const MAX_SUMMARY_VERSION_LENGTH = 32;
const MACHINE_CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,127}$/;
const REQUIRED_CHECK_NAMES = [
  "CURRENT_SUMMARY_PRESENT",
  "CURRENT_SUMMARY_VERSION_SUPPORTED",
  "EVALUATION_CARD_PRESENT",
  "EVALUATION_CARD_VERSION_SUPPORTED",
  "GOVERNANCE_STATUS_DIAGNOSTIC_ONLY",
  "NOT_PRODUCTION_APPROVAL_TRUE",
  "NOT_PROMOTION_APPROVAL_TRUE",
  "NOT_THRESHOLD_RECOMMENDATION_TRUE",
  "NOT_PAYMENT_AUTHORIZATION_TRUE",
  "NOT_AUTOMATIC_DECISIONING_TRUE",
  "EVALUATION_REPORT_TYPE_SUPPORTED",
  "METRIC_BASIS_SUPPORTED",
  "MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS",
  "ALERT_RECOMMENDED_PRECISION_AVAILABLE",
  "ALERT_RECOMMENDED_RECALL_AVAILABLE",
  "FALSE_POSITIVE_RATE_AVAILABLE",
  "FALSE_NEGATIVE_RATE_AVAILABLE"
] as const;
const REQUIRED_CHECK_NAME_SET: ReadonlySet<string> = new Set(REQUIRED_CHECK_NAMES);
const CHECK_SEVERITIES = new Map([
  ["CURRENT_SUMMARY_PRESENT", "INFO"],
  ["CURRENT_SUMMARY_VERSION_SUPPORTED", "INFO"],
  ["EVALUATION_CARD_PRESENT", "INFO"],
  ["EVALUATION_CARD_VERSION_SUPPORTED", "INFO"],
  ["GOVERNANCE_STATUS_DIAGNOSTIC_ONLY", "INFO"],
  ["NOT_PRODUCTION_APPROVAL_TRUE", "INFO"],
  ["NOT_PROMOTION_APPROVAL_TRUE", "INFO"],
  ["NOT_THRESHOLD_RECOMMENDATION_TRUE", "INFO"],
  ["NOT_PAYMENT_AUTHORIZATION_TRUE", "INFO"],
  ["NOT_AUTOMATIC_DECISIONING_TRUE", "INFO"],
  ["EVALUATION_REPORT_TYPE_SUPPORTED", "INFO"],
  ["METRIC_BASIS_SUPPORTED", "INFO"],
  ["MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS", "HIGH"],
  ["ALERT_RECOMMENDED_PRECISION_AVAILABLE", "MEDIUM"],
  ["ALERT_RECOMMENDED_RECALL_AVAILABLE", "MEDIUM"],
  ["FALSE_POSITIVE_RATE_AVAILABLE", "MEDIUM"],
  ["FALSE_NEGATIVE_RATE_AVAILABLE", "MEDIUM"]
]);
const REQUIRED_LIMITATIONS = new Set([
  "OFFLINE_DIAGNOSTIC_AID_ONLY",
  "HUMAN_REVIEW_START_ONLY",
  "DOES_NOT_RECOMMEND_THRESHOLDS",
  "DOES_NOT_AUTHORIZE_PAYMENTS",
  "DOES_NOT_CHANGE_SCORING"
]);
const FORBIDDEN_RAW_TERMS = [
  "transactionReference",
  "evaluationRecordId",
  "rawPayload",
  "rawFeatureVector",
  "rawMlRequest",
  "rawMlResponse",
  "groundTruth",
  "trainingLabel",
  "finalDecision",
  "secret",
  "token",
  "stacktrace",
  "stack trace",
  "filesystem",
  "file path",
  "C:\\",
  "/var/",
  "/tmp/",
  "/home/",
  "/users/"
];
const FORBIDDEN_DECISIONING_TERMS = [
  "APPROVED",
  "PROMOTED",
  "READY_FOR_PRODUCTION",
  "DEPLOYABLE",
  "RECOMMENDED_THRESHOLD",
  "THRESHOLD_RECOMMENDATION",
  "PAYMENT_AUTHORIZED",
  "AUTO_APPROVE",
  "AUTO_DECLINE",
  "BLOCK_TRANSACTION",
  "ANALYST_RECOMMENDATION"
];
const FORBIDDEN_PATH_TERMS = FORBIDDEN_RAW_TERMS
  .filter((term) => term.includes("\\") || term.includes("/"))
  .map((term) => term.toLowerCase());
const FORBIDDEN_RAW_COMPACT_TERMS = FORBIDDEN_RAW_TERMS
  .filter((term) => !term.includes("\\") && !term.includes("/"))
  .map(compactText);
const FORBIDDEN_DECISIONING_COMPACT_TERMS = FORBIDDEN_DECISIONING_TERMS.map(compactText);

type ReadinessStatus = (typeof PROMOTION_REVIEW_READINESS_STATUSES)[number];
type CheckStatus = (typeof CHECK_STATUSES)[number];
type CheckSeverity = (typeof CHECK_SEVERITY_VALUES)[number];
type CheckName = (typeof REQUIRED_CHECK_NAMES)[number];
interface ReadinessCheck {
  name: CheckName;
  status: CheckStatus;
  severity: CheckSeverity;
}

interface ShadowSummaryReference {
  present: true;
  reportType: "SHADOW_PERFORMANCE_SUMMARY_V2";
  summaryVersion: "shadow-performance-summary-v2";
  generatedAt: CanonicalUtcTimestamp;
}

interface ReadinessInputs {
  shadowPerformanceSummary: ShadowSummaryReference;
  minimumDiagnosticEvidenceRecords: number;
  recordsEvaluated: number;
}

interface ReadinessCheckInputs extends ReadinessInputs {
  sourceShadowSummaryManifestSha256: string;
  shadowPerformanceSummary: ShadowSummaryReference & { sourceEvaluationCardManifestSha256: string };
  governance: {
    governanceStatus: typeof PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS;
    diagnosticOnly: true;
    notProductionApproval: true;
    notPromotionApproval: true;
    notThresholdRecommendation: true;
    notPaymentAuthorization: true;
    notAutomaticDecisioning: true;
  };
  evaluation: {
    evaluationCardType: string;
    evaluationCardVersion: string;
    evaluationReportType: typeof PLATFORM_EVALUATION_REPORT_TYPE;
  };
  metricBasis: "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK";
  metrics: DiagnosticRates;
}

export interface PromotionReviewReadinessReport {
  reportType: typeof PROMOTION_REVIEW_READINESS_REPORT_TYPE;
  reportVersion: typeof PROMOTION_REVIEW_READINESS_REPORT_VERSION;
  generatedAt: CanonicalUtcTimestamp;
  governanceStatus: typeof PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS;
  readinessStatus: ReadinessStatus;
  diagnosticOnly: true;
  notPromotionApproval: true;
  notThresholdRecommendation: true;
  notProductionDecisioning: true;
  notPaymentAuthorization: true;
  notAutomaticDecisioning: true;
  notAnalystRecommendation: true;
  inputs: ReadinessInputs;
  checkInputs: ReadinessCheckInputs;
  checks: ReadinessCheck[];
  reasonCodes: string[];
  warnings: string[];
  limitations: string[];
  banner: typeof REQUIRED_PROMOTION_REVIEW_READINESS_BANNER;
}

export function isValidPromotionReviewReadinessReport(report: unknown): report is PromotionReviewReadinessReport {
  return hasExactKeys(report, [
      "reportType",
      "reportVersion",
      "generatedAt",
      "governanceStatus",
      "readinessStatus",
      "diagnosticOnly",
      "notPromotionApproval",
      "notThresholdRecommendation",
      "notProductionDecisioning",
      "notPaymentAuthorization",
      "notAutomaticDecisioning",
      "notAnalystRecommendation",
      "inputs",
      "checkInputs",
      "checks",
      "reasonCodes",
      "warnings",
      "limitations",
      "banner"
    ])
    && report.reportType === PROMOTION_REVIEW_READINESS_REPORT_TYPE
    && report.reportVersion === PROMOTION_REVIEW_READINESS_REPORT_VERSION
    && isCanonicalUtcTimestamp(report.generatedAt)
    && report.governanceStatus === PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS
    && PROMOTION_REVIEW_READINESS_STATUSES.some((status) => status === report.readinessStatus)
    && report.diagnosticOnly === true
    && report.notPromotionApproval === true
    && report.notThresholdRecommendation === true
    && report.notProductionDecisioning === true
    && report.notPaymentAuthorization === true
    && report.notAutomaticDecisioning === true
    && report.notAnalystRecommendation === true
    && report.banner === REQUIRED_PROMOTION_REVIEW_READINESS_BANNER
    && isValidInputs(report.inputs, report.generatedAt)
    && isValidCheckInputs(report.checkInputs)
    && inputsMatchCheckInputs(report.inputs, report.checkInputs)
    && isValidChecks(report.checks)
    && isSameCheckList(report.checks, checksFromInputs(report.checkInputs))
    && report.readinessStatus === deriveReadinessStatus(report.checks)
    && isExactReasonCodes(report.reasonCodes, report.checks)
    && isValidMachineCodeList(report.warnings)
    && isValidMachineCodeList(report.limitations)
    && containsRequiredLimitations(report.limitations);
}

function isValidInputs(inputs: unknown, reportGeneratedAt: CanonicalUtcTimestamp): inputs is ReadinessInputs {
  if (!hasExactKeys(inputs, ["shadowPerformanceSummary", "minimumDiagnosticEvidenceRecords", "recordsEvaluated"])) {
    return false;
  }
  const { shadowPerformanceSummary } = inputs;
  return hasExactKeys(shadowPerformanceSummary, ["present", "reportType", "summaryVersion", "generatedAt"])
    && shadowPerformanceSummary.present === true
    && shadowPerformanceSummary.reportType === "SHADOW_PERFORMANCE_SUMMARY_V2"
    && isBoundedString(shadowPerformanceSummary.summaryVersion, MAX_SUMMARY_VERSION_LENGTH)
    && shadowPerformanceSummary.summaryVersion === "shadow-performance-summary-v2"
    && !containsForbiddenTerm(shadowPerformanceSummary.reportType)
    && !containsForbiddenTerm(shadowPerformanceSummary.summaryVersion)
    && isCanonicalUtcTimestamp(shadowPerformanceSummary.generatedAt)
    && isOrderedCanonicalUtcTimestamp(shadowPerformanceSummary.generatedAt, reportGeneratedAt)
    && isBoundedInteger(inputs.minimumDiagnosticEvidenceRecords, 1, MAX_DIAGNOSTIC_RECORDS)
    && isBoundedInteger(inputs.recordsEvaluated, 0, MAX_DIAGNOSTIC_RECORDS);
}

function isValidCheckInputs(inputs: unknown): inputs is ReadinessCheckInputs {
  if (!hasExactKeys(inputs, [
      "sourceShadowSummaryManifestSha256",
      "shadowPerformanceSummary",
      "governance",
      "evaluation",
      "metricBasis",
      "minimumDiagnosticEvidenceRecords",
      "recordsEvaluated",
      "metrics"
    ])) {
    return false;
  }
  const { shadowPerformanceSummary: summary, governance, evaluation, metrics } = inputs;
  return isSha256(inputs.sourceShadowSummaryManifestSha256)
    && hasExactKeys(summary, ["present", "reportType", "summaryVersion", "generatedAt", "sourceEvaluationCardManifestSha256"])
    && summary.present === true
    && summary.reportType === "SHADOW_PERFORMANCE_SUMMARY_V2"
    && summary.summaryVersion === "shadow-performance-summary-v2"
    && isCanonicalUtcTimestamp(summary.generatedAt)
    && isSha256(summary.sourceEvaluationCardManifestSha256)
    && hasExactKeys(governance, [
      "governanceStatus",
      "diagnosticOnly",
      "notProductionApproval",
      "notPromotionApproval",
      "notThresholdRecommendation",
      "notPaymentAuthorization",
      "notAutomaticDecisioning"
    ])
    && governance.governanceStatus === PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS
    && governance.diagnosticOnly === true
    && governance.notProductionApproval === true
    && governance.notPromotionApproval === true
    && governance.notThresholdRecommendation === true
    && governance.notPaymentAuthorization === true
    && governance.notAutomaticDecisioning === true
    && hasExactKeys(evaluation, ["evaluationCardType", "evaluationCardVersion", "evaluationReportType"])
    && isBoundedNonEmptyString(evaluation.evaluationCardType, 128)
    && isBoundedNonEmptyString(evaluation.evaluationCardVersion, 128)
    && evaluation.evaluationReportType === PLATFORM_EVALUATION_REPORT_TYPE
    && inputs.metricBasis === "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK"
    && isBoundedInteger(inputs.minimumDiagnosticEvidenceRecords, 1, MAX_DIAGNOSTIC_RECORDS)
    && isBoundedInteger(inputs.recordsEvaluated, 0, MAX_DIAGNOSTIC_RECORDS)
    && hasExactKeys(metrics, SHADOW_RATE_FIELDS)
    && SHADOW_RATE_FIELDS.every((field) => isReadinessMetric(metrics[field]));
}

function inputsMatchCheckInputs(inputs: ReadinessInputs, checkInputs: ReadinessCheckInputs) {
  return inputs.shadowPerformanceSummary.present === checkInputs.shadowPerformanceSummary.present
    && inputs.shadowPerformanceSummary.reportType === checkInputs.shadowPerformanceSummary.reportType
    && inputs.shadowPerformanceSummary.summaryVersion === checkInputs.shadowPerformanceSummary.summaryVersion
    && inputs.shadowPerformanceSummary.generatedAt === checkInputs.shadowPerformanceSummary.generatedAt
    && inputs.minimumDiagnosticEvidenceRecords === checkInputs.minimumDiagnosticEvidenceRecords
    && inputs.recordsEvaluated === checkInputs.recordsEvaluated;
}

function isValidChecks(checks: unknown): checks is ReadinessCheck[] {
  if (!Array.isArray(checks) || checks.length !== REQUIRED_CHECK_NAMES.length || checks.length > MAX_CHECKS) {
    return false;
  }
  const names = new Set<string>();
  const candidates: unknown[] = checks;
  for (const check of candidates) {
    if (!hasExactKeys(check, ["name", "status", "severity"])
        || !isBoundedNonEmptyString(check.name, MAX_CHECK_NAME_LENGTH)
        || !REQUIRED_CHECK_NAME_SET.has(check.name)
        || !CHECK_STATUSES.some((status) => status === check.status)
        || (check.status === "INCONCLUSIVE" && !check.name.endsWith("_AVAILABLE"))
        || !CHECK_SEVERITY_VALUES.some((severity) => severity === check.severity)
        || CHECK_SEVERITIES.get(check.name) !== check.severity) {
      return false;
    }
    if (names.has(check.name)) {
      return false;
    }
    names.add(check.name);
  }
  return REQUIRED_CHECK_NAMES.every((name) => names.has(name));
}

function isValidMachineCodeList(values: unknown): values is string[] {
  return Array.isArray(values)
    && values.length <= MAX_MACHINE_CODE_ITEMS
    && new Set(values).size === values.length
    && values.every((value: unknown) => isMachineCode(value) && !containsForbiddenTerm(value));
}

function isMachineCode(value: unknown): value is string {
  return isBoundedNonEmptyString(value, MAX_MACHINE_CODE_LENGTH) && MACHINE_CODE_PATTERN.test(value);
}

function isBoundedNonEmptyString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.trim().length > 0 && value.length <= maxLength;
}

function isBoundedString(value: unknown, maxLength: number): value is string {
  return typeof value === "string" && value.length <= maxLength;
}

function isBoundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

function checksFromInputs(inputs: ReadinessCheckInputs): ReadinessCheck[] {
  return [
    check("CURRENT_SUMMARY_PRESENT", passFail(inputs.shadowPerformanceSummary.present === true)),
    check("CURRENT_SUMMARY_VERSION_SUPPORTED", passFail(inputs.shadowPerformanceSummary.summaryVersion === "shadow-performance-summary-v2")),
    check("EVALUATION_CARD_PRESENT", passFail(inputs.evaluation.evaluationCardType === "PLATFORM_RECOMMENDATION_EVALUATION_CARD_V1")),
    check("EVALUATION_CARD_VERSION_SUPPORTED", passFail(inputs.evaluation.evaluationCardVersion === "platform-recommendation-evaluation-card-v1")),
    check("GOVERNANCE_STATUS_DIAGNOSTIC_ONLY", passFail(inputs.governance.governanceStatus === PROMOTION_REVIEW_READINESS_GOVERNANCE_STATUS)),
    check("NOT_PRODUCTION_APPROVAL_TRUE", passFail(inputs.governance.notProductionApproval === true)),
    check("NOT_PROMOTION_APPROVAL_TRUE", passFail(inputs.governance.notPromotionApproval === true)),
    check("NOT_THRESHOLD_RECOMMENDATION_TRUE", passFail(inputs.governance.notThresholdRecommendation === true)),
    check("NOT_PAYMENT_AUTHORIZATION_TRUE", passFail(inputs.governance.notPaymentAuthorization === true)),
    check("NOT_AUTOMATIC_DECISIONING_TRUE", passFail(inputs.governance.notAutomaticDecisioning === true)),
    check("EVALUATION_REPORT_TYPE_SUPPORTED", passFail(
      inputs.evaluation.evaluationReportType === PLATFORM_EVALUATION_REPORT_TYPE
    )),
    check("METRIC_BASIS_SUPPORTED", passFail(inputs.metricBasis === "ALERT_RECOMMENDED_VS_BOUNDED_ANALYST_FEEDBACK")),
    check("MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS", passFail(inputs.recordsEvaluated >= inputs.minimumDiagnosticEvidenceRecords), "HIGH"),
    metricCheck("ALERT_RECOMMENDED_PRECISION_AVAILABLE", inputs.metrics.alertRecommendedPrecision),
    metricCheck("ALERT_RECOMMENDED_RECALL_AVAILABLE", inputs.metrics.alertRecommendedRecall),
    metricCheck("FALSE_POSITIVE_RATE_AVAILABLE", inputs.metrics.falsePositiveRate),
    metricCheck("FALSE_NEGATIVE_RATE_AVAILABLE", inputs.metrics.falseNegativeRate)
  ];
}

function isSameCheckList(actual: ReadinessCheck[], expected: ReadinessCheck[]) {
  return actual.length === expected.length
    && actual.every((check, index) => {
      const expectedCheck = expected[index];
      return expectedCheck !== undefined && check.name === expectedCheck.name
        && check.status === expectedCheck.status && check.severity === expectedCheck.severity;
    });
}

function check(name: CheckName, status: CheckStatus, severity: CheckSeverity = "INFO"): ReadinessCheck {
  return { name, status, severity };
}

function metricCheck(name: CheckName, metric: DiagnosticMetric) {
  return check(name, metric.available === true ? "PASS" : "INCONCLUSIVE", "MEDIUM");
}

function passFail(condition: boolean) {
  return condition ? "PASS" : "FAIL";
}

function isReadinessMetric(metric: unknown): metric is DiagnosticMetric {
  return isDiagnosticMetric(metric) && (metric.available || isMachineCode(metric.reason));
}

function containsForbiddenTerm(value: string) {
  const lower = value.toLowerCase();
  const compact = compactText(value);
  return FORBIDDEN_PATH_TERMS.some((term) => lower.includes(term))
    || FORBIDDEN_RAW_COMPACT_TERMS.some((term) => compact.includes(term))
    || FORBIDDEN_DECISIONING_COMPACT_TERMS.some((term) => compact.includes(term));
}

function compactText(value: string) {
  return value.replace(/[^A-Za-z0-9]/g, "").toLowerCase();
}

function deriveReadinessStatus(checks: ReadinessCheck[]): ReadinessStatus {
  const failedChecks = checks.filter((check) => check.status === "FAIL");
  if (failedChecks.some((check) => check.name !== "MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS")) {
    return "NOT_REVIEWABLE";
  }
  if (failedChecks.some((check) => check.name === "MINIMUM_DIAGNOSTIC_EVIDENCE_RECORDS")) {
    return "INSUFFICIENT_DATA";
  }
  return checks.some((check) => check.status === "INCONCLUSIVE") ? "INCONCLUSIVE" : "REVIEWABLE";
}

function derivedReasonCodes(checks: ReadinessCheck[]) {
  return checks
    .flatMap((check) => {
      if (check.status === "FAIL") {
        return [`${check.name}_FAILED`];
      }
      if (check.status === "INCONCLUSIVE") {
        return [`${check.name}_INCONCLUSIVE`];
      }
      return [];
    })
    .sort();
}

function isExactReasonCodes(reasonCodes: unknown, checks: ReadinessCheck[]): reasonCodes is string[] {
  if (!Array.isArray(reasonCodes)
      || reasonCodes.length > MAX_MACHINE_CODE_ITEMS
      || new Set(reasonCodes).size !== reasonCodes.length
      || !reasonCodes.every(isMachineCode)) {
    return false;
  }
  const expected = derivedReasonCodes(checks);
  return reasonCodes.length === expected.length && reasonCodes.every((code, index) => code === expected[index]);
}

function containsRequiredLimitations(limitations: string[]) {
  return [...REQUIRED_LIMITATIONS].every((limitation) => limitations.includes(limitation));
}
