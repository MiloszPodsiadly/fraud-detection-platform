export const MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES = 16_384;
export const MAX_ENGINE_INTELLIGENCE_ENGINES = 6;
export const MAX_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS = 5;
export const MAX_ENGINE_INTELLIGENCE_WARNINGS = 10;
export const MAX_ENGINE_INTELLIGENCE_REASON_CODES = 5;
export const MAX_PUBLIC_STRING_LENGTH = 128;
export const MAX_RECOMMENDATION_VERSION_LENGTH = 64;
export const MAX_ML_MODEL_NAME_LENGTH = 64;
export const MAX_ML_MODEL_VERSION_LENGTH = 64;
export const MAX_ML_FEATURE_CONTRACT_VERSION_LENGTH = 96;

export const COMPARISON_TYPE = "RULES_VS_ML";
export const COMPARED_ENGINE_IDS = Object.freeze(["rules.primary", "ml.python.primary"]);

export const AGREEMENT_STATUSES = new Set([
  "AGREEMENT",
  "ADJACENT_RISK_VARIANCE",
  "DISAGREEMENT",
  "PARTIAL",
  "INSUFFICIENT_DATA",
  "REQUIRED_ENGINE_NOT_COMPARABLE"
]);
export const RISK_MISMATCH_STATUSES = new Set([
  "SAME_RISK_LEVEL",
  "ADJACENT_RISK_LEVEL",
  "MATERIAL_RISK_MISMATCH",
  "NOT_COMPARABLE"
]);
export const SCORE_DELTA_BUCKETS = new Set(["NONE", "SMALL", "MEDIUM", "LARGE", "UNAVAILABLE"]);
export const ENGINE_TYPES = new Set(["RULES", "ML_MODEL", "VELOCITY", "DEVICE_RISK", "MERCHANT_RISK", "GRAPH_RISK"]);
export const ENGINE_STATUSES = new Set([
  "AVAILABLE", "UNAVAILABLE", "TIMEOUT", "DEGRADED", "FALLBACK_USED", "SKIPPED"
]);
export const PUBLIC_ENGINE_STATUSES = new Set([
  "AVAILABLE", "UNAVAILABLE", "TIMEOUT", "DEGRADED", "NOT_APPLICABLE"
]);
export const RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
export const SCORE_BUCKETS = new Set(["NONE", "LOW", "MEDIUM", "HIGH", "VERY_HIGH", "UNAVAILABLE"]);
export const SIGNAL_CATEGORIES = new Set(["FRAUD_SIGNAL", "OPERATIONAL_SIGNAL", "DIAGNOSTIC_SIGNAL"]);
export const RESPONSE_STATUSES = new Set(["AVAILABLE", "ABSENT", "UNAVAILABLE", "DEGRADED"]);
const ENGINE_RESULT_REQUIRED_KEYS = Object.freeze(["engineId", "engineType", "status", "riskLevel", "scoreBucket", "reasonCodes"]);
const ENGINE_RESULT_ALLOWED_KEYS = Object.freeze([...ENGINE_RESULT_REQUIRED_KEYS, "modelIdentity"]);
const DEDICATED_ENGINE_RESULT_REQUIRED_KEYS = Object.freeze([
  "engineId", "engineType", "status", "scoreBucket", "reasonCodes"
]);
const DEDICATED_ENGINE_RESULT_ALLOWED_KEYS = Object.freeze([
  ...DEDICATED_ENGINE_RESULT_REQUIRED_KEYS, "riskLevel", "modelIdentity"
]);
const DIAGNOSTIC_SIGNAL_REQUIRED_KEYS = Object.freeze([
  "engineId", "engineType", "engineStatus", "signalCategory", "riskLevel", "scoreBucket", "reasonCode"
]);
const DEDICATED_DIAGNOSTIC_SIGNAL_REQUIRED_KEYS = Object.freeze([
  "engineId", "engineType", "engineStatus", "signalCategory", "scoreBucket", "reasonCode"
]);
const DEDICATED_DIAGNOSTIC_SIGNAL_ALLOWED_KEYS = Object.freeze([
  ...DEDICATED_DIAGNOSTIC_SIGNAL_REQUIRED_KEYS, "riskLevel"
]);
const INTERNAL_DIAGNOSTIC_SIGNAL_STATUSES = new Set([
  "AVAILABLE", "UNAVAILABLE", "TIMEOUT", "DEGRADED", "FALLBACK_USED"
]);
const PUBLIC_DIAGNOSTIC_SIGNAL_STATUSES = new Set([
  "AVAILABLE", "UNAVAILABLE", "TIMEOUT", "DEGRADED"
]);
const REQUIRED_ENGINE_IDS = new Set(["rules.primary", "ml.python.primary"]);
const MODEL_IDENTITY_KEYS = Object.freeze(["modelName", "modelVersion", "featureContractVersion"]);
const ML_MODEL_IDENTITY_PART_PATTERN = /^[A-Za-z0-9._-]+$/;

export const ENGINE_TYPE_BY_ID = Object.freeze({
  "rules.primary": "RULES",
  "ml.python.primary": "ML_MODEL",
  "velocity.primary": "VELOCITY",
  "device.primary": "DEVICE_RISK",
  "merchant.primary": "MERCHANT_RISK",
  "graph.primary": "GRAPH_RISK"
});
export const ENGINE_ORDER = Object.freeze([
  "rules.primary", "ml.python.primary", "velocity.primary", "device.primary", "merchant.primary", "graph.primary"
]);

const DEVICE_SIGNAL_REASON_CODES = new Set([
  "DEVICE_SIGNALS_UNSUPPORTED", "DEVICE_NOVELTY_NOT_SEEN_IN_WINDOW", "DEVICE_NOVELTY_SEEN_IN_WINDOW",
  "DEVICE_NOVELTY_HISTORY_INCOMPLETE", "DEVICE_NOVELTY_HISTORY_UNAVAILABLE", "DEVICE_NOVELTY_HISTORY_INVALID",
  "DEVICE_NOVELTY_UNTRUSTED_SOURCE", "DEVICE_SWITCH_OBSERVED", "DEVICE_SWITCH_NOT_OBSERVED",
  "DEVICE_SWITCH_HISTORY_INCOMPLETE", "DEVICE_SWITCH_HISTORY_UNAVAILABLE", "DEVICE_SWITCH_HISTORY_INVALID",
  "DEVICE_SWITCH_UNTRUSTED_SOURCE", "DEVICE_SHARED_DEVICE_UNSUPPORTED_SOURCE",
  "DEVICE_SHARED_DEVICE_UNTRUSTED_SOURCE", "DEVICE_COUNTRY_MISMATCH_UNSUPPORTED_SOURCE",
  "DEVICE_COUNTRY_MISMATCH_UNTRUSTED_SOURCE", "DEVICE_PROXY_OR_VPN_UNSUPPORTED_SOURCE",
  "DEVICE_PROXY_OR_VPN_UNTRUSTED_SOURCE"
]);

const NON_DEVICE_SHARED_REASON_CODES = new Set(["RAPID_PLN_20K_BURST"]);
const RULES_ML_SHARED_REASON_CODES = new Set([
  "DEVICE_NOVELTY", "COUNTRY_MISMATCH", "PROXY_OR_VPN", "MERCHANT_CONCENTRATION"
]);
const ML_VELOCITY_SHARED_REASON_CODES = new Set([
  "TRANSACTION_VELOCITY", "RECENT_AMOUNT_ACCUMULATION"
]);
const RULES_REASON_CODES = new Set([
  "DEVICE_NOVELTY_SIGNAL", "COUNTRY_MISMATCH_SIGNAL", "PROXY_OR_VPN_SIGNAL", "RAPID_TRANSFER_BURST_SIGNAL",
  "HIGH_RISK_FLAGS_PRESENT", "VELOCITY_THRESHOLD_EXCEEDED", "AMOUNT_ACTIVITY_THRESHOLD_EXCEEDED",
  "RAPID_TRANSFER_PATTERN_MATCHED", "FEATURE_STATUS_INVALID", "FEATURE_STATUS_WRONG_ACCESSOR",
  "FEATURE_STATUS_NOT_ALLOWED", "HIGH_VELOCITY", "HIGH_AMOUNT_ACTIVITY", "HIGH_TRANSACTION_AMOUNT"
]);
const ML_REASON_CODES = new Set([
  "ML_MODEL_SIGNAL", "ML_MODEL_UNAVAILABLE", "ML_MODEL_TIMEOUT", "ML_MODEL_INVALID_RESPONSE", "ML_SCORE_MISSING",
  "ML_SCORE_OUT_OF_RANGE", "ML_INFERENCE_TIMESTAMP_MISSING", "ML_MODEL_METADATA_MISSING",
  "ML_AVAILABILITY_METADATA_MISSING", "ML_AVAILABILITY_METADATA_INVALID", "ML_CLIENT_ERROR",
  "MODEL_HIGH_RISK", "LOW_MODEL_RISK", "RECENT_TRANSACTION_SPIKE"
]);
const VELOCITY_REASON_CODES = new Set([
  "VELOCITY_FEATURES_UNAVAILABLE",
  "VELOCITY_FEATURE_TYPE_INVALID", "VELOCITY_FEATURE_VALUE_INVALID", "VELOCITY_FEATURES_INCONSISTENT",
]);
const DEVICE_EVIDENCE_REASON_CODES = new Set([
  "DEVICE_EVIDENCE_NOT_ADMITTED", "DEVICE_EVIDENCE_UNAVAILABLE",
  "DEVICE_EVIDENCE_UNTRUSTED", "DEVICE_SCORE_NOT_CALIBRATED"
]);
const DEVICE_OWNED_REASON_CODES = new Set([
  ...DEVICE_EVIDENCE_REASON_CODES,
  ...DEVICE_SIGNAL_REASON_CODES
]);
const SHARED_ORCHESTRATOR_REASON_CODES = new Set([
  "ORCHESTRATOR_ENGINE_EXCEPTION", "ORCHESTRATOR_ENGINE_NULL_RESULT", "ORCHESTRATOR_ENGINE_PUBLICATION_FAILURE",
  "ORCHESTRATOR_ENGINE_REJECTED", "ORCHESTRATOR_ENGINE_TIMEOUT"
]);
const CANDIDATE_REASON_CODES_BY_ID = Object.freeze({
  "merchant.primary": new Set([
    "MERCHANT_SCORE_NOT_CALIBRATED", "MERCHANT_SIGNALS_UNAVAILABLE",
    "MERCHANT_FIRST_OBSERVED_IN_WINDOW", "MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW"
  ]),
  "graph.primary": new Set([
    "GRAPH_SIGNAL_NOT_CALIBRATED", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED",
    "GRAPH_OWNER_EVIDENCE_PENDING", "GRAPH_PROVIDER_NOT_CONFIGURED",
    "GRAPH_AUTHORITY_UNAVAILABLE", "GRAPH_READ_DEADLINE_EXCEEDED", "GRAPH_ACCESS_REJECTED",
    "GRAPH_AUTHORITY_DENIED", "GRAPH_OWNER_CONFLICT", "GRAPH_CANDIDATE_SET_INCOMPLETE"
  ])
});
export const ENGINE_REASON_CODES_BY_ID = Object.freeze({
  "rules.primary": new Set([
    ...NON_DEVICE_SHARED_REASON_CODES, ...RULES_ML_SHARED_REASON_CODES, ...RULES_REASON_CODES,
    ...SHARED_ORCHESTRATOR_REASON_CODES
  ]),
  "ml.python.primary": new Set([
    ...NON_DEVICE_SHARED_REASON_CODES, ...RULES_ML_SHARED_REASON_CODES, ...ML_VELOCITY_SHARED_REASON_CODES,
    ...ML_REASON_CODES, ...SHARED_ORCHESTRATOR_REASON_CODES
  ]),
  "velocity.primary": new Set([
    ...NON_DEVICE_SHARED_REASON_CODES, ...ML_VELOCITY_SHARED_REASON_CODES, ...VELOCITY_REASON_CODES,
    ...SHARED_ORCHESTRATOR_REASON_CODES
  ]),
  "device.primary": new Set([...DEVICE_OWNED_REASON_CODES, ...SHARED_ORCHESTRATOR_REASON_CODES]),
  ...CANDIDATE_REASON_CODES_BY_ID
});

export const CANONICAL_UTC_TIMESTAMP_PATTERN = "^(?:(?:(?!0000)(?:(?:[02468][048]|[13579][26])00|[0-9]{2}(?:0[48]|[2468][048]|[13579][26])))-02-29|(?:[0-9]{3}[1-9]|[0-9]{2}[1-9][0-9]|[0-9][1-9][0-9]{2}|[1-9][0-9]{3})-(?:(?:01|03|05|07|08|10|12)-(?:0[1-9]|[12][0-9]|3[01])|(?:04|06|09|11)-(?:0[1-9]|[12][0-9]|30)|02-(?:0[1-9]|1[0-9]|2[0-8])))T(?:[01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](?:\\.[0-9]{1,9})?Z$";

const UTC_INSTANT_PATTERN = new RegExp(CANONICAL_UTC_TIMESTAMP_PATTERN);

/** @param {unknown} value @returns {value is import("../governance/canonicalUtcTimestamp.js").CanonicalUtcTimestamp} */
export function isCanonicalUtcTimestamp(value: unknown): value is import("../governance/canonicalUtcTimestamp.js").CanonicalUtcTimestamp {
  if (typeof value !== "string") {
    return false;
  }
  const match = UTC_INSTANT_PATTERN.exec(value);
  if (!match) {
    return false;
  }
  const [datePart = "", timePart = ""] = value.slice(0, -1).split("T");
  const [yearText, monthText, dayText] = datePart.split("-");
  const [hourText = "", minuteText = "", secondWithFraction = ""] = timePart.split(":");
  const [secondText] = secondWithFraction.split(".");
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const instant = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  return instant.getUTCFullYear() === year
    && instant.getUTCMonth() === month - 1
    && instant.getUTCDate() === day
    && instant.getUTCHours() === hour
    && instant.getUTCMinutes() === minute
    && instant.getUTCSeconds() === second;
}

const ENGINE_INTELLIGENCE_UTC_TIMESTAMP_PATTERN = /^(?!0000)(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,9}))?Z$(?![\s\S])/;

/** Engine Intelligence uses the exact UTC spelling produced by Java Instant.toString(). */
export function isCanonicalEngineIntelligenceTimestamp(value: unknown): value is import("../governance/canonicalUtcTimestamp.js").CanonicalUtcTimestamp {
  if (typeof value !== "string") {
    return false;
  }
  const match = ENGINE_INTELLIGENCE_UTC_TIMESTAMP_PATTERN.exec(value);
  if (!match || match[0] !== value) {
    return false;
  }
  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = ""] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  if (year < 1 || year > 9999 || month < 1 || month > 12 || day < 1 || day > daysInMonth(year, month)) {
    return false;
  }
  return fraction === "" || ([3, 6, 9].includes(fraction.length)
    && (fraction.length === 3 ? fraction !== "000" : !fraction.endsWith("000")));
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

/** @param {unknown} value @returns {value is import("./engineIntelligenceContractTypes.js").EngineComparison} */
export function isComparisonShape(value: unknown): value is EngineComparison {
  return isPlainObject(value)
    && hasOnlyKeys(value, [
      "comparisonType",
      "comparedEngineIds",
      "agreementStatus",
      "riskMismatchStatus",
      "scoreDeltaBucket"
    ])
    && value.comparisonType === COMPARISON_TYPE
    && hasExactComparedEngineIds(value.comparedEngineIds)
    && oneOf(value.agreementStatus, AGREEMENT_STATUSES)
    && oneOf(value.riskMismatchStatus, RISK_MISMATCH_STATUSES)
    && oneOf(value.scoreDeltaBucket, SCORE_DELTA_BUCKETS);
}

export function normalizeComparison(value: unknown): EngineComparison | null {
  if (!isComparisonShape(value)) {
    return null;
  }
  return Object.freeze({
    comparisonType: value.comparisonType,
    comparedEngineIds: Object.freeze([...value.comparedEngineIds]),
    agreementStatus: value.agreementStatus,
    riskMismatchStatus: value.riskMismatchStatus,
    scoreDeltaBucket: value.scoreDeltaBucket
  });
}

export function isEngineIntelligenceResponseShape(value: unknown): boolean {
  if (!isPlainObject(value)
    || !hasOnlyKeys(value, ["status", "generatedAt", "comparison", "engines", "diagnosticSignals", "warnings"])
    || !oneOf(value.status, RESPONSE_STATUSES)) {
    return false;
  }
  if (value.status === "ABSENT" || value.status === "UNAVAILABLE") {
    return value.generatedAt === null
      && value.comparison === null
      && Array.isArray(value.engines)
      && value.engines.length === 0
      && Array.isArray(value.diagnosticSignals)
      && value.diagnosticSignals.length === 0
      && Array.isArray(value.warnings)
      && value.warnings.length === 0;
  }
  return isCanonicalEngineIntelligenceTimestamp(value.generatedAt)
    && isComparisonShape(value.comparison)
    && isBoundedArray(value.engines, MAX_ENGINE_INTELLIGENCE_ENGINES)
    && value.engines.length === MAX_ENGINE_INTELLIGENCE_ENGINES
    && value.engines.every((engine) => isPublicEngineShape(engine))
    && hasRequiredRulesMlEngineSet(value.engines)
    && isComparisonCoherent(value.comparison, value.engines)
    && isBoundedArray(value.diagnosticSignals, MAX_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNALS)
    && value.diagnosticSignals.every((signal) => isPublicDiagnosticSignalShape(signal))
    && areDiagnosticSignalsCoherent(value.diagnosticSignals, value.engines)
    && isBoundedArray(value.warnings, MAX_ENGINE_INTELLIGENCE_WARNINGS)
    && value.warnings.every((warning) => isWarningShape(warning))
    && value.status === deriveEngineIntelligenceResponseStatus(value.engines, value.warnings);
}

/** @param {unknown} engine @returns {engine is import("./engineIntelligenceContractTypes.js").EngineResult} */
export function isEngineShape(engine: unknown): engine is EngineResult {
  return isEngineShapeForStatuses(engine, ENGINE_STATUSES, "SKIPPED");
}

/** Validates the embedded public endpoint, which uses NOT_APPLICABLE and explicit nullable riskLevel. */
export function isPublicEngineShape(engine: unknown): engine is EngineResult {
  return isEngineShapeForStatuses(engine, PUBLIC_ENGINE_STATUSES, "NOT_APPLICABLE");
}

/** Validates the dedicated read-model wire shape, including NON_NULL riskLevel serialization. */
export function isDedicatedEngineShape(engine: unknown): engine is DedicatedEngineResult {
  if (!isPlainObject(engine)
    || !hasRequiredKeys(engine, DEDICATED_ENGINE_RESULT_REQUIRED_KEYS)
    || !hasOnlyKnownKeys(engine, DEDICATED_ENGINE_RESULT_ALLOWED_KEYS)) {
    return false;
  }
  const hasRiskLevel = Object.prototype.hasOwnProperty.call(engine, "riskLevel");
  if (hasRiskLevel ? !oneOf(engine.riskLevel, RISK_LEVELS) : engine.status === "AVAILABLE") {
    return false;
  }
  return isEngineSemanticallyValid(engine, ENGINE_STATUSES, "SKIPPED");
}

function isEngineShapeForStatuses(
  engine: unknown,
  allowedStatuses: ReadonlySet<string>,
  notEvaluatedStatus: "SKIPPED" | "NOT_APPLICABLE"
): engine is EngineResult {
  if (!isPlainObject(engine)
      || !hasRequiredKeys(engine, ENGINE_RESULT_REQUIRED_KEYS)
      || !hasOnlyKnownKeys(engine, ENGINE_RESULT_ALLOWED_KEYS)
      ) return false;
  return isEngineSemanticallyValid(engine, allowedStatuses, notEvaluatedStatus);
}

function isEngineSemanticallyValid(
  engine: Record<string, unknown>,
  allowedStatuses: ReadonlySet<string>,
  notEvaluatedStatus: "SKIPPED" | "NOT_APPLICABLE"
): boolean {
  const engineId = engine.engineId;
  const status = engine.status;
  const scoreBucket = engine.scoreBucket;
  const riskLevel = engine.riskLevel;
  const reasonCodes = engine.reasonCodes;
  return safeString(engineId, MAX_PUBLIC_STRING_LENGTH)
    && oneOf(engine.engineType, ENGINE_TYPES)
    && isExpectedEngineType(engineId, engine.engineType)
    && oneOf(status, allowedStatuses)
    && optionalOneOf(riskLevel, RISK_LEVELS)
    && oneOf(scoreBucket, SCORE_BUCKETS)
    && safeStringArray(reasonCodes, MAX_ENGINE_INTELLIGENCE_REASON_CODES, MAX_PUBLIC_STRING_LENGTH)
    && reasonCodes.every((reasonCode) => isAllowedReasonCode(engineId, reasonCode))
    && (!REQUIRED_ENGINE_IDS.has(engineId) || status !== notEvaluatedStatus)
    && (status !== notEvaluatedStatus || isEmptyNotEvaluatedEngine(
      engine, riskLevel as string | null | undefined, scoreBucket, reasonCodes
    ))
    && isEngineModelIdentityConsistent(engine as unknown as EngineResult)
    && isEngineResultOperationallyConsistent(status, scoreBucket, riskLevel as string | null | undefined)
    && isDeviceEngineOperationallyConsistent(engine as unknown as EngineResult)
    && isCandidateEngineOperationallyConsistent(engine);
}

function isEmptyNotEvaluatedEngine(
  engine: Record<string, unknown>,
  riskLevel: string | null | undefined,
  scoreBucket: unknown,
  reasonCodes: readonly string[]
): boolean {
  return scoreBucket === "UNAVAILABLE"
    && (riskLevel === null || riskLevel === undefined)
    && reasonCodes.length === 0
    && !Object.prototype.hasOwnProperty.call(engine, "modelIdentity");
}

export function isModelIdentityShape(identity: unknown): boolean {
  return isPlainObject(identity)
    && hasOnlyKeys(identity, MODEL_IDENTITY_KEYS)
    && validateMlModelIdentityPart(identity.modelName, MAX_ML_MODEL_NAME_LENGTH)
    && validateMlModelIdentityPart(identity.modelVersion, MAX_ML_MODEL_VERSION_LENGTH)
    && validateMlModelIdentityPart(identity.featureContractVersion, MAX_ML_FEATURE_CONTRACT_VERSION_LENGTH);
}

export function validateMlModelIdentityPart(value: unknown, maxLength: number): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && ML_MODEL_IDENTITY_PART_PATTERN.test(value);
}

/** @param {unknown} signal @returns {signal is import("./engineIntelligenceContractTypes.js").EngineDiagnosticSignal} */
export function isDiagnosticSignalShape(signal: unknown): signal is EngineDiagnosticSignal {
  return isDiagnosticSignalShapeForStatuses(signal, INTERNAL_DIAGNOSTIC_SIGNAL_STATUSES);
}

/** Validates the public endpoint's signal status vocabulary. Not-evaluated engines emit no signal. */
export function isPublicDiagnosticSignalShape(signal: unknown): signal is EngineDiagnosticSignal {
  return isDiagnosticSignalShapeForStatuses(signal, PUBLIC_DIAGNOSTIC_SIGNAL_STATUSES);
}

/** Validates the dedicated read-model signal shape, where null riskLevel is omitted by Jackson. */
export function isDedicatedDiagnosticSignalShape(signal: unknown): signal is DedicatedEngineDiagnosticSignal {
  if (!isPlainObject(signal)
    || !hasRequiredKeys(signal, DEDICATED_DIAGNOSTIC_SIGNAL_REQUIRED_KEYS)
    || !hasOnlyKnownKeys(signal, DEDICATED_DIAGNOSTIC_SIGNAL_ALLOWED_KEYS)) {
    return false;
  }
  const hasRiskLevel = Object.prototype.hasOwnProperty.call(signal, "riskLevel");
  if (hasRiskLevel && !oneOf(signal.riskLevel, RISK_LEVELS)) {
    return false;
  }
  if (signal.engineStatus === "AVAILABLE" && signal.signalCategory === "FRAUD_SIGNAL" && !hasRiskLevel) {
    return false;
  }
  return isDiagnosticSignalSemanticallyValid(signal, INTERNAL_DIAGNOSTIC_SIGNAL_STATUSES);
}

function isDiagnosticSignalShapeForStatuses(
  signal: unknown,
  allowedStatuses: ReadonlySet<string>
): signal is EngineDiagnosticSignal {
  return isPlainObject(signal)
    && hasRequiredKeys(signal, DIAGNOSTIC_SIGNAL_REQUIRED_KEYS)
    && hasOnlyKnownKeys(signal, ["engineId", "engineType", "engineStatus", "signalCategory", "riskLevel", "scoreBucket", "reasonCode"])
    && isDiagnosticSignalSemanticallyValid(signal, allowedStatuses);
}

function isDiagnosticSignalSemanticallyValid(
  signal: Record<string, unknown>,
  allowedStatuses: ReadonlySet<string>
): boolean {
  return safeString(signal.engineId, MAX_PUBLIC_STRING_LENGTH)
    && oneOf(signal.engineType, ENGINE_TYPES)
    && isExpectedEngineType(signal.engineId, signal.engineType)
    && oneOf(signal.engineStatus, allowedStatuses)
    && oneOf(signal.signalCategory, SIGNAL_CATEGORIES)
    && optionalOneOf(signal.riskLevel, RISK_LEVELS)
    && oneOf(signal.scoreBucket, SCORE_BUCKETS)
    && safeString(signal.reasonCode, MAX_PUBLIC_STRING_LENGTH)
    && isAllowedReasonCode(signal.engineId, signal.reasonCode)
    && (isUncalibratedCandidateEngine(signal.engineId)
      || isDiagnosticSignalOperationallyConsistent(
        signal.signalCategory as string, signal.engineStatus as string, signal.scoreBucket as string,
        signal.riskLevel as string | null | undefined
      ))
    && isDeviceSignalOperationallyConsistent(signal as unknown as EngineDiagnosticSignal)
    && isCandidateSignalOperationallyConsistent(signal);
}

/**
 * @param {unknown} warning
 * @param {ReadonlySet<string> | null} [allowedWarningCodes]
 * @returns {warning is import("./engineIntelligenceContractTypes.js").EngineWarning}
 */
export function isWarningShape(warning: unknown, allowedWarningCodes: ReadonlySet<string> | null = null): warning is EngineWarning {
  return isPlainObject(warning)
    && hasOnlyKeys(warning, ["warningCode", "count"])
    && safeString(warning.warningCode, MAX_PUBLIC_STRING_LENGTH)
    && (allowedWarningCodes === null || oneOf(warning.warningCode, allowedWarningCodes))
    && typeof warning.count === "number"
    && Number.isInteger(warning.count)
    && warning.count >= 0;
}

export function hasUniqueCanonicalEngineOrder(values: readonly unknown[]): boolean {
  const seen = new Set<string>();
  let previousOrder = -1;
  for (const value of values) {
    const engineId = isPlainObject(value) && typeof value.engineId === "string" ? value.engineId : "";
    const order = ENGINE_ORDER.indexOf(engineId);
    if (order < 0) {
      return false;
    }
    if (seen.has(engineId) || order <= previousOrder) {
      return false;
    }
    seen.add(engineId);
    previousOrder = order;
  }
  return true;
}

export function hasRequiredRulesMlEngineSet(values: readonly unknown[]): boolean {
  return values.length === MAX_ENGINE_INTELLIGENCE_ENGINES
    && hasUniqueCanonicalEngineOrder(values)
    && ENGINE_ORDER.every((engineId, index) => isPlainObject(values[index]) && values[index].engineId === engineId)
    && values.length >= 2
    && isPlainObject(values[0]) && values[0].engineId === "rules.primary"
    && isPlainObject(values[1]) && values[1].engineId === "ml.python.primary";
}

export function isComparisonCoherent(comparison: unknown, engines: readonly EngineResult[]): boolean {
  if (!isComparisonShape(comparison)) {
    return false;
  }
  const byEngineId = new Map(engines.map((engine) => [engine.engineId, engine]));
  const rules = byEngineId.get("rules.primary");
  const ml = byEngineId.get("ml.python.primary");
  if (!rules || !ml) {
    return false;
  }
  if (rules.status !== "AVAILABLE" || ml.status !== "AVAILABLE") {
    return isOperationalComparisonCoherent(comparison, rules, ml);
  }
  if (!rules.riskLevel || !ml.riskLevel) return false;
  const expectedRiskMismatchStatus = riskMismatchStatus(rules.riskLevel, ml.riskLevel);
  return comparison.riskMismatchStatus === expectedRiskMismatchStatus
    && comparison.agreementStatus === agreementStatus(expectedRiskMismatchStatus)
    && comparison.scoreDeltaBucket !== "UNAVAILABLE"
    && deltaBucketCanDescribe(rules.scoreBucket, ml.scoreBucket, comparison.scoreDeltaBucket);
}

export function areDiagnosticSignalsCoherent(
  signals: readonly EngineDiagnosticSignal[], engines: readonly EngineResult[]
): boolean {
  const byEngineId = new Map(engines.map((engine) => [engine.engineId, engine]));
  return signals.every((signal) => {
    const engine = byEngineId.get(signal.engineId);
    if (!engine || signal.engineType !== engine.engineType || signal.engineStatus !== engine.status) {
      return false;
    }
    if (engine.status === "SKIPPED" || engine.status === "NOT_APPLICABLE") {
      return false;
    }
    if (isUncalibratedCandidateEngine(engine.engineId)) {
      return signal.signalCategory === "DIAGNOSTIC_SIGNAL"
        && signal.scoreBucket === "UNAVAILABLE"
        && engine.reasonCodes.includes(signal.reasonCode);
    }
    if (engine.status === "AVAILABLE") {
      return signal.signalCategory === "FRAUD_SIGNAL"
        && signal.riskLevel === engine.riskLevel
        && signal.scoreBucket === engine.scoreBucket
        && engine.reasonCodes.includes(signal.reasonCode);
    }
    return signal.signalCategory === "OPERATIONAL_SIGNAL"
      && (signal.riskLevel === null || signal.riskLevel === undefined)
      && signal.scoreBucket === "UNAVAILABLE"
      && engine.reasonCodes.includes(signal.reasonCode);
  });
}

export function deriveEngineIntelligenceResponseStatus(
  engines: readonly EngineResult[], warnings: readonly EngineWarning[]
): "AVAILABLE" | "DEGRADED" {
  if (!Array.isArray(engines) || !Array.isArray(warnings)) {
    return "DEGRADED";
  }
  if (warnings.length > 0) {
    return "DEGRADED";
  }
  const byEngineId = new Map(engines.map((engine) => [engine.engineId, engine]));
  const rules = byEngineId.get("rules.primary");
  const ml = byEngineId.get("ml.python.primary");
  if (rules?.status !== "AVAILABLE" || ml?.status !== "AVAILABLE") {
    return "DEGRADED";
  }
  const velocity = byEngineId.get("velocity.primary");
  const device = byEngineId.get("device.primary");
  const merchant = byEngineId.get("merchant.primary");
  const graph = byEngineId.get("graph.primary");
  if (isOptionalDiagnosticAvailable(velocity) && isOptionalDiagnosticAvailable(device)
    && isOptionalDiagnosticAvailable(merchant) && isOptionalDiagnosticAvailable(graph)) {
    return "AVAILABLE";
  }
  return "DEGRADED";
}

export function isBoundedArray(value: unknown, maxLength: number): value is unknown[] {
  return Array.isArray(value) && value.length <= maxLength;
}

export function safeString(value: unknown, maxLength = MAX_PUBLIC_STRING_LENGTH): value is string {
  return typeof value === "string"
    && value.length > 0
    && value.length <= maxLength
    && value.trim().length === value.length
    && !hasControlCharacter(value);
}

export function safeStringArray(value: unknown, maxLength: number, maxStringLength = MAX_PUBLIC_STRING_LENGTH): value is string[] {
  return isBoundedArray(value, maxLength)
    && value.every((item) => safeString(item, maxStringLength));
}

export function oneOf(value: unknown, allowedValues: ReadonlySet<string>): value is string {
  return typeof value === "string" && allowedValues.has(value);
}

export function optionalOneOf(value: unknown, allowedValues: ReadonlySet<string>): boolean {
  return value === null || value === undefined || oneOf(value, allowedValues);
}

export function hasOnlyKeys(value: unknown, allowedKeys: readonly string[]): value is Record<string, unknown> {
  if (!isPlainObject(value)) return false;
  const actualKeys = Object.keys(value);
  return actualKeys.length === allowedKeys.length
    && allowedKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

export function hasOnlyKnownKeys(value: unknown, allowedKeys: readonly string[]): value is Record<string, unknown> {
  return isPlainObject(value)
    && Object.keys(value).every((key) => allowedKeys.includes(key));
}

export function hasRequiredKeys(value: unknown, requiredKeys: readonly string[]): value is Record<string, unknown> {
  return isPlainObject(value)
    && requiredKeys.every((key) => Object.prototype.hasOwnProperty.call(value, key));
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function isExpectedEngineType(
  engineId: unknown, engineType: unknown
): boolean {
  return typeof engineId === "string"
    && ENGINE_ORDER.includes(engineId)
    && ENGINE_TYPE_BY_ID[engineId as keyof typeof ENGINE_TYPE_BY_ID] === engineType;
}

export function isWithinEngineIntelligenceSerializedByteLimit(value: unknown): boolean {
  if (!isPlainObject(value) || typeof TextEncoder !== "function") {
    return false;
  }
  try {
    const serialized = JSON.stringify(value);
    return typeof serialized === "string"
      && new TextEncoder().encode(serialized).byteLength <= MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES;
  } catch {
    return false;
  }
}

function isAllowedReasonCode(engineId: string, reasonCode: string): boolean {
  return ENGINE_REASON_CODES_BY_ID[engineId as keyof typeof ENGINE_REASON_CODES_BY_ID]?.has(reasonCode) ?? false;
}

function isCandidateEngineOperationallyConsistent(engine: Record<string, unknown>): boolean {
  if (!isUncalibratedCandidateEngine(engine.engineId)) return true;
  const reasonCodes = engine.reasonCodes as string[];
  if (engine.status === "NOT_APPLICABLE" || engine.status === "SKIPPED") {
    return reasonCodes.length === 0
      && engine.scoreBucket === "UNAVAILABLE"
      && (engine.riskLevel === null || engine.riskLevel === undefined)
      && !Object.prototype.hasOwnProperty.call(engine, "modelIdentity");
  }
  return (engine.status === "DEGRADED" || engine.status === "UNAVAILABLE")
    && engine.scoreBucket === "UNAVAILABLE"
    && (engine.riskLevel === null || engine.riskLevel === undefined)
    && !Object.prototype.hasOwnProperty.call(engine, "modelIdentity")
    && reasonCodes.length > 0
    && isCandidateReasonStatusCoherent(engine.engineId as string, engine.status as string, reasonCodes);
}

function isCandidateSignalOperationallyConsistent(signal: Record<string, unknown>): boolean {
  if (!isUncalibratedCandidateEngine(signal.engineId)) return true;
  return (signal.engineStatus === "DEGRADED" || signal.engineStatus === "UNAVAILABLE")
    && signal.signalCategory === "DIAGNOSTIC_SIGNAL"
    && signal.scoreBucket === "UNAVAILABLE"
    && (signal.riskLevel === null || signal.riskLevel === undefined);
}

function isCandidateReasonStatusCoherent(engineId: string, status: string, reasonCodes: readonly string[]): boolean {
  if (engineId === "merchant.primary") {
    const firstObserved = reasonCodes.includes("MERCHANT_FIRST_OBSERVED_IN_WINDOW");
    const previouslyObserved = reasonCodes.includes("MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW");
    const informative = firstObserved || previouslyObserved;
    const signalsUnavailable = reasonCodes.includes("MERCHANT_SIGNALS_UNAVAILABLE");
    const scoreNotCalibrated = reasonCodes.includes("MERCHANT_SCORE_NOT_CALIBRATED");
    return status === "DEGRADED"
      ? firstObserved !== previouslyObserved && !signalsUnavailable
        && reasonCodes.length === (scoreNotCalibrated ? 2 : 1)
      : status === "UNAVAILABLE" && !informative && !scoreNotCalibrated
        && signalsUnavailable && reasonCodes.length === 1;
  }
  if (engineId === "graph.primary") {
    const observed = reasonCodes.includes("GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED");
    const notCalibrated = reasonCodes.includes("GRAPH_SIGNAL_NOT_CALIBRATED");
    return status === "DEGRADED"
      ? observed && notCalibrated && reasonCodes.length === 2
      : status === "UNAVAILABLE" && !observed && !notCalibrated && reasonCodes.length === 1;
  }
  return false;
}

function isUncalibratedCandidateEngine(engineId: unknown): boolean {
  return engineId === "merchant.primary" || engineId === "graph.primary";
}

function isOptionalDiagnosticAvailable(engine: EngineResult | undefined): boolean {
  return !engine || engine.status === "AVAILABLE" || engine.status === "NOT_APPLICABLE";
}

function isDeviceEngineOperationallyConsistent(engine: EngineResult): boolean {
  if (engine.engineId !== "device.primary") {
    return true;
  }
  return engine.status !== "AVAILABLE"
    && (engine.riskLevel === null || engine.riskLevel === undefined)
    && engine.scoreBucket === "UNAVAILABLE";
}

function isDeviceSignalOperationallyConsistent(signal: EngineDiagnosticSignal): boolean {
  if (signal.engineId !== "device.primary") {
    return true;
  }
  return signal.engineStatus !== "AVAILABLE"
    && signal.signalCategory === "OPERATIONAL_SIGNAL"
    && (signal.riskLevel === null || signal.riskLevel === undefined)
    && signal.scoreBucket === "UNAVAILABLE";
}

function hasExactComparedEngineIds(value: unknown): value is readonly string[] {
  return Array.isArray(value)
    && value.length === COMPARED_ENGINE_IDS.length
    && COMPARED_ENGINE_IDS.every((engineId, index) => value[index] === engineId);
}

function isEngineResultOperationallyConsistent(status: string, scoreBucket: string, riskLevel: string | null | undefined): boolean {
  if (status === "AVAILABLE") {
    return riskLevel !== null && riskLevel !== undefined && isUsableAvailableScoreBucket(scoreBucket);
  }
  return scoreBucket === "UNAVAILABLE" && (riskLevel === null || riskLevel === undefined);
}

function isEngineModelIdentityConsistent(engine: EngineResult): boolean {
  const availableMlEngine = engine.engineId === "ml.python.primary"
    && engine.engineType === "ML_MODEL"
    && engine.status === "AVAILABLE";
  if (availableMlEngine) {
    return Object.prototype.hasOwnProperty.call(engine, "modelIdentity")
      && isModelIdentityShape(engine.modelIdentity);
  }
  return !Object.prototype.hasOwnProperty.call(engine, "modelIdentity");
}

function isDiagnosticSignalOperationallyConsistent(
  signalCategory: string, engineStatus: string, scoreBucket: string, riskLevel: string | null | undefined
): boolean {
  if (engineStatus !== "AVAILABLE") {
    return signalCategory === "OPERATIONAL_SIGNAL"
      && scoreBucket === "UNAVAILABLE"
      && (riskLevel === null || riskLevel === undefined);
  }
  if (signalCategory === "OPERATIONAL_SIGNAL") {
    return scoreBucket === "UNAVAILABLE" && (riskLevel === null || riskLevel === undefined);
  }
  return riskLevel !== null && riskLevel !== undefined && isUsableAvailableScoreBucket(scoreBucket);
}

function isUsableAvailableScoreBucket(scoreBucket: string): boolean {
  return scoreBucket === "LOW" || scoreBucket === "MEDIUM" || scoreBucket === "HIGH" || scoreBucket === "VERY_HIGH";
}

function isOperationalComparisonCoherent(comparison: EngineComparison, rules: EngineResult, ml: EngineResult): boolean {
  const expectedAgreementStatus = rules.status === "AVAILABLE"
    ? "PARTIAL"
    : "REQUIRED_ENGINE_NOT_COMPARABLE";
  return comparison.riskMismatchStatus === "NOT_COMPARABLE"
    && comparison.scoreDeltaBucket === "UNAVAILABLE"
    && comparison.agreementStatus === expectedAgreementStatus
    && (ml.status !== "AVAILABLE" || comparison.agreementStatus === "REQUIRED_ENGINE_NOT_COMPARABLE");
}

function riskMismatchStatus(rulesRiskLevel: string, mlRiskLevel: string): string {
  const distance = Math.abs(riskSeverity(rulesRiskLevel) - riskSeverity(mlRiskLevel));
  if (distance === 0) {
    return "SAME_RISK_LEVEL";
  }
  if (distance === 1) {
    return "ADJACENT_RISK_LEVEL";
  }
  return "MATERIAL_RISK_MISMATCH";
}

function agreementStatus(riskMismatch: string): string {
  if (riskMismatch === "SAME_RISK_LEVEL") {
    return "AGREEMENT";
  }
  if (riskMismatch === "ADJACENT_RISK_LEVEL") {
    return "ADJACENT_RISK_VARIANCE";
  }
  return "DISAGREEMENT";
}

function riskSeverity(riskLevel: string): number {
  return ["LOW", "MEDIUM", "HIGH", "CRITICAL"].indexOf(riskLevel);
}

function deltaBucketCanDescribe(rulesScoreBucket: string, mlScoreBucket: string, scoreDeltaBucket: string): boolean {
  if (scoreDeltaBucket === "UNAVAILABLE") {
    return false;
  }
  const distance = Math.abs(scoreBucketSeverity(rulesScoreBucket) - scoreBucketSeverity(mlScoreBucket));
  if (distance === 0) {
    return scoreDeltaBucket !== "LARGE";
  }
  if (distance === 1) {
    return scoreDeltaBucket !== "NONE";
  }
  if (distance === 2) {
    return scoreDeltaBucket === "MEDIUM" || scoreDeltaBucket === "LARGE";
  }
  if (distance === 3) {
    return scoreDeltaBucket === "LARGE";
  }
  return false;
}

function scoreBucketSeverity(scoreBucket: string): number {
  return ["LOW", "MEDIUM", "HIGH", "VERY_HIGH"].indexOf(scoreBucket);
}

function hasControlCharacter(value: string): boolean {
  return /[\u0000-\u001F\u007F]/.test(value);
}
import type {
  DedicatedEngineDiagnosticSignal, DedicatedEngineResult, EngineComparison, EngineDiagnosticSignal, EngineResult,
  EngineWarning
} from "./engineIntelligenceContractTypes.js";
