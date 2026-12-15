export type EvidenceValueState = "available" | "not-supplied" | "invalid";

export interface PresentedEvidenceField {
  key: string;
  label: string;
  value: string;
  state: EvidenceValueState;
  note?: string;
}

export interface PresentedEvidenceGroup {
  id: string;
  title: string;
  fields: PresentedEvidenceField[];
}

export interface FeatureSnapshotPresentation {
  state: "available" | "empty" | "missing" | "invalid";
  groups: PresentedEvidenceGroup[];
  transactionIds: { count: number; items: string[]; truncated: boolean; state: EvidenceValueState } | null;
  note: string;
}

export interface ScoreDetailsPresentation {
  state: "rules-v2" | "unmapped-version" | "empty" | "missing" | "invalid";
  version: string | null;
  groups: PresentedEvidenceGroup[];
  comparison: RulesMlComparisonPresentation;
  note: string;
}

export interface RulesMlComparisonPresentation {
  state: "available" | "unavailable" | "missing" | "invalid";
  mode: string | null;
  modelAvailable: boolean | null;
  modelName: string | null;
  modelVersion: string | null;
  finalDecisionSource: string | null;
  rulesScore: number | null;
  rulesRiskLevel: string | null;
  mlScore: number | null;
  mlRiskLevel: string | null;
  scoreDelta: number | null;
  absoluteScoreDelta: number | null;
  decisionDisagreement: boolean | null;
  riskLevelMismatch: boolean | null;
  note: string;
}

const MAX_RECENT_TRANSACTION_COUNT = 1_000_000;
const MAX_AMOUNT_PLN = 999_999_999_999.99;
const MAX_PRESENTED_STRING_LENGTH = 256;
const MAX_DISPLAYED_TRANSACTION_IDS = 25;
export const MAX_DISPLAYED_REASON_CODES = 32;

const RISK_LEVELS = new Set(["LOW", "MEDIUM", "HIGH", "CRITICAL"]);
const SUPPORTED_CURRENCIES = new Set(["PLN", "EUR", "USD", "GBP"]);

const RULE_WEIGHT_FIELDS = [
  ["deviceNoveltyRulesV2Weight", "Device novelty", "DEVICE_NOVELTY"],
  ["countryMismatchRulesV2Weight", "Country mismatch", "COUNTRY_MISMATCH"],
  ["proxyOrVpnRulesV2Weight", "Proxy or VPN", "PROXY_OR_VPN"],
  ["merchantConcentrationRulesV2Weight", "Merchant concentration", "MERCHANT_CONCENTRATION"],
  ["highVelocityRulesV2Weight", "High velocity", "HIGH_VELOCITY"],
  ["highAmountActivityRulesV2Weight", "High amount activity", "HIGH_AMOUNT_ACTIVITY"],
  ["rapidPln20kBurstRulesV2Weight", "Rapid PLN 20K burst", "RAPID_PLN_20K_BURST"]
] as const;

export function presentFeatureSnapshot(value: unknown): FeatureSnapshotPresentation {
  if (value === null || value === undefined) {
    return { state: "missing", groups: [], transactionIds: null, note: "No feature snapshot was supplied." };
  }
  if (!isRecord(value)) {
    return { state: "invalid", groups: [], transactionIds: null, note: "Feature snapshot is not a JSON object." };
  }
  if (Object.keys(value).length === 0) {
    return { state: "empty", groups: [], transactionIds: null, note: "The feature snapshot contains no fields." };
  }

  const groups: PresentedEvidenceGroup[] = [
    {
      id: "activity",
      title: "Observed activity",
      fields: [
        integerField(value, "recentTransactionCount", "Recent transaction count", 0, MAX_RECENT_TRANSACTION_COUNT,
          "Transactions in the canonical one-minute window, including the current transaction."),
        windowField(value, "recentTransactionCountWindow", "Transaction-count window"),
        transactionVelocityField(value),
        integerField(value, "merchantFrequency7d", "Merchant frequency (7d)", 0, MAX_RECENT_TRANSACTION_COUNT,
          "Count of this customer's transactions with this merchant in the preceding seven-day window.")
      ]
    },
    {
      id: "amounts",
      title: "Amount activity",
      fields: [
        amountPlnField(value, "recentAmountSumPln", "Recent amount total", "Includes the current transaction over the recorded amount window."),
        windowField(value, "recentAmountSumWindow", "Amount window"),
        amountPlnField(value, "currentTransactionAmountPln", "Current transaction amount"),
        currencyField(value)
      ]
    },
    {
      id: "observed-context",
      title: "Observed context",
      fields: [
        booleanField(value, "deviceNovelty", "Device novelty"),
        booleanField(value, "countryMismatch", "Country mismatch"),
        booleanField(value, "proxyOrVpnDetected", "Proxy or VPN detected"),
        stringField(value, "customerSegment", "Customer segment"),
        stringField(value, "merchantCategory", "Merchant category")
      ]
    },
    {
      id: "derived-features",
      title: "Derived features",
      fields: [
        ratioField(value, "suspiciousFactRatio", "Suspicious-fact ratio"),
        numericFlagField(value, "rapidTransferBurst", "Rapid-transfer burst", "Python-derived bounded feature.")
      ]
    }
  ];

  const transactionIds = transactionIdsPresentation(value);
  return {
    state: "available",
    groups: groups
      .map((group) => ({ ...group, fields: group.fields.filter((field) => field.state !== "not-supplied") }))
      .filter((group) => group.fields.length > 0),
    transactionIds,
    note: "Feature snapshots do not carry their own contract-version field. Labels use the current canonical feature contract. Fields absent from the snapshot are not interpreted as false or zero; the original snapshot remains available below."
  };
}

export function presentScoreDetails(value: unknown): ScoreDetailsPresentation {
  if (value === null || value === undefined) {
    return { state: "missing", version: null, groups: [], comparison: missingRulesMlComparison(), note: "No score details were supplied." };
  }
  if (!isRecord(value)) {
    return { state: "invalid", version: null, groups: [], comparison: invalidRulesMlComparison("Score details are not a JSON object."), note: "Score details are not a JSON object." };
  }
  if (Object.keys(value).length === 0) {
    return { state: "empty", version: null, groups: [], comparison: missingRulesMlComparison(), note: "Score details contain no fields." };
  }

  const comparison = presentRulesMlComparison(value);
  const versionSupplied = hasOwn(value, "rulesInputVersion");
  const version = safeString(value.rulesInputVersion);
  if (version !== "v2") {
    return {
      state: versionSupplied && version === null ? "invalid" : "unmapped-version",
      version,
      groups: [],
      comparison,
      note: version
        ? `Score details version \"${version}\" has no structured display adapter. No Rules V2 meanings are applied.`
        : versionSupplied
          ? "Rules input version is invalid. No version-specific scoring fields are interpreted."
          : "Rules input version is not supplied. No version-specific scoring fields are interpreted."
    };
  }

  const explanation = isRecord(value.explanationMetadata) ? value.explanationMetadata : null;
  const groups: PresentedEvidenceGroup[] = [
    {
      id: "rules-v2-result",
      title: "Rules V2 recorded result",
      fields: [
        scoreField(value, "baseScore", "Base score"),
        scoreField(value, "finalScore", "Final recorded score"),
        riskField(value, "riskLevel", "Recorded risk level"),
        presentField(value, "rulesInputVersion", "Rules input version", "v2")
      ]
    },
    {
      id: "rules-v2-weights",
      title: "Recorded rule weights",
      fields: RULE_WEIGHT_FIELDS.filter(([key]) => hasOwn(value, key)).map(([key, label, reasonCode]) =>
        weightField(value, key, label, reasonCode))
    },
    {
      id: "scoring-diagnostics",
      title: "Scoring diagnostics",
      fields: [
        booleanField(value, "highTransactionAmountDiagnostic", "High transaction amount diagnostic",
          "Diagnostic signal only; it is separate from the recorded score result."),
        metadataField(explanation, "engineType", "Explanation engine", "RULE_BASED"),
        metadataField(explanation, "explanationType", "Explanation type", "CANONICAL_WEIGHTED_REASON_CODES"),
        metadataCountField(explanation, "reasonCodeCount", "Reason-code count")
      ]
    }
  ];

  return {
    state: "rules-v2",
    version,
    groups: groups.map((group) => ({ ...group, fields: group.fields.filter((field) => field.state !== "not-supplied") })),
    comparison,
    note: "Values are shown as recorded. This view does not recalculate the score or present an individual rule weight as an isolated score contribution."
  };
}

/** Reads only the explicit modelMonitoring projection from the recorded scoring diagnostics. */
export function presentRulesMlComparison(scoreDetails: unknown, missingNote?: string): RulesMlComparisonPresentation {
  if (!isRecord(scoreDetails)) return missingRulesMlComparison(missingNote);
  const diagnostics = scoreDetails.mlDiagnostics;
  if (!isRecord(diagnostics) || !hasOwn(diagnostics, "modelMonitoring")) return missingRulesMlComparison(missingNote);
  const monitoring = diagnostics.modelMonitoring;
  if (!isRecord(monitoring)) return invalidRulesMlComparison("Recorded model monitoring evidence is not an object.");

  const mode = safeString(monitoring.mode);
  const modelAvailable = typeof monitoring.modelAvailable === "boolean" ? monitoring.modelAvailable : null;
  const modelName = optionalSafeString(monitoring.modelName);
  const modelVersion = optionalSafeString(monitoring.modelVersion);
  const finalDecisionSource = safeString(monitoring.finalDecisionSource);
  const rulesScore = normalizedScore(monitoring.ruleBasedScore);
  const rulesRiskLevel = allowedRiskLevel(monitoring.ruleBasedRiskLevel);
  const mlScore = normalizedScore(monitoring.mlScore);
  const mlRiskLevel = allowedRiskLevel(monitoring.mlRiskLevel);
  const scoreDelta = signedScore(monitoring.scoreDelta);
  const absoluteScoreDelta = normalizedScore(monitoring.absoluteScoreDelta);
  const decisionDisagreement = typeof monitoring.decisionDisagreement === "boolean" ? monitoring.decisionDisagreement : null;
  const riskLevelMismatch = typeof monitoring.riskLevelMismatch === "boolean" ? monitoring.riskLevelMismatch : null;

  if (!mode || modelAvailable === null || !finalDecisionSource || rulesScore === null || !rulesRiskLevel
      || decisionDisagreement === null || riskLevelMismatch === null
      || !isOptionalSafeString(monitoring.modelName) || !isOptionalSafeString(monitoring.modelVersion)) {
    return invalidRulesMlComparison("Required recorded comparison fields are missing or malformed.");
  }
  if (modelAvailable) {
    if (mlScore === null || !mlRiskLevel || scoreDelta === null || absoluteScoreDelta === null) {
      return invalidRulesMlComparison("Available ML evidence is missing a valid score, classification or recorded difference.");
    }
    if (!isClose(scoreDelta, rulesScore - mlScore) || !isClose(absoluteScoreDelta, Math.abs(scoreDelta))) {
      return invalidRulesMlComparison("Recorded Rules / ML differences do not match the recorded scores.");
    }
  } else if (monitoring.mlScore !== null || monitoring.mlRiskLevel !== null
      || monitoring.scoreDelta !== null || monitoring.absoluteScoreDelta !== null) {
    return invalidRulesMlComparison("Unavailable ML evidence contains score or difference values.");
  }

  const knownMode = new Set(["RULE_BASED", "ML", "SHADOW", "COMPARE"]).has(mode);
  return {
    state: modelAvailable ? "available" : "unavailable",
    mode,
    modelAvailable,
    modelName,
    modelVersion,
    finalDecisionSource,
    rulesScore,
    rulesRiskLevel,
    mlScore: modelAvailable ? mlScore : null,
    mlRiskLevel: modelAvailable ? mlRiskLevel : null,
    scoreDelta: modelAvailable ? scoreDelta : null,
    absoluteScoreDelta: modelAvailable ? absoluteScoreDelta : null,
    decisionDisagreement,
    riskLevelMismatch,
    note: knownMode
      ? "Recorded shadow and comparison results are diagnostic evidence. They do not determine payment authorization or represent calibrated fraud probabilities."
      : `Unrecognized recorded model mode “${mode}”. The recorded values are shown without assigning mode-specific behavior.`
  };
}

export interface ReasonCodePresentation {
  code: string;
  title: string;
  category: string;
  description: string;
  known: boolean;
}

const REASON_CODE_DICTIONARY: Readonly<Record<string, Omit<ReasonCodePresentation, "code" | "known">>> = Object.freeze({
  UNKNOWN: { title: "Unsupported reason code", category: "Unsupported", description: "Compatibility marker for unsupported, malformed, or future reason-code input. It is not a scoring signal." },
  DEVICE_NOVELTY: { title: "Device novelty", category: "Device and network", description: "Device context differed from previously observed customer behavior." },
  COUNTRY_MISMATCH: { title: "Country mismatch", category: "Customer behavior", description: "Transaction geography differed from expected customer context." },
  PROXY_OR_VPN: { title: "Proxy or VPN", category: "Device and network", description: "Network context indicated proxy or VPN usage." },
  HIGH_VELOCITY: { title: "High velocity", category: "Velocity", description: "Recent transaction frequency contributed to the score." },
  MERCHANT_CONCENTRATION: { title: "Merchant concentration", category: "Merchant", description: "Recent merchant activity was concentrated enough to contribute to the score." },
  HIGH_AMOUNT_ACTIVITY: { title: "High amount activity", category: "Amount", description: "Recent amount activity contributed to the score." },
  RAPID_PLN_20K_BURST: { title: "Rapid PLN 20K burst", category: "Velocity", description: "A bounded rapid-transfer amount pattern contributed to the score." },
  RECENT_TRANSACTION_SPIKE: { title: "Recent transaction spike", category: "Velocity", description: "Recent transaction count exceeded the scoring threshold." },
  TRANSACTION_VELOCITY: { title: "Transaction velocity", category: "Velocity", description: "Transaction velocity per minute contributed to the score." },
  HIGH_TRANSACTION_AMOUNT: { title: "High transaction amount", category: "Amount", description: "Single transaction amount crossed a diagnostic threshold." },
  RECENT_AMOUNT_ACCUMULATION: { title: "Recent amount accumulation", category: "Amount", description: "Recent accumulated amount contributed to the score." },
  ML_MODEL_UNAVAILABLE: { title: "ML model unavailable", category: "Model runtime", description: "ML model runtime was unavailable; fallback scoring handled the request." },
  LOW_MODEL_RISK: { title: "Low model risk", category: "Model runtime", description: "Model output indicated a low scoring signal." },
  MODEL_HIGH_RISK: { title: "High model risk", category: "Model runtime", description: "Model output indicated a high scoring signal." }
});

export function presentReasonCode(code: string): ReasonCodePresentation {
  const known = REASON_CODE_DICTIONARY[code];
  if (known) return { code, ...known, known: true };
  const safeCode = isSafeText(code, 128);
  return {
    code: safeCode ? code : "Unsupported reason code",
    title: "Unmapped reason code",
    category: "Unclassified",
    description: "No canonical description is available for this code. It is shown without inferred meaning.",
    known: false
  };
}

export function presentReasonCodes(reasonCodes: readonly string[]) {
  return {
    total: reasonCodes.length,
    items: reasonCodes.slice(0, MAX_DISPLAYED_REASON_CODES).map(presentReasonCode),
    truncated: reasonCodes.length > MAX_DISPLAYED_REASON_CODES
  };
}

function transactionIdsPresentation(value: Record<string, unknown>) {
  if (!hasOwn(value, "rapidTransferTransactionIds")) return null;
  const rawIds = value.rapidTransferTransactionIds;
  if (!Array.isArray(rawIds) || rawIds.length > MAX_RECENT_TRANSACTION_COUNT) {
    return { count: 0, items: [], truncated: false, state: "invalid" as const };
  }
  const items = rawIds.slice(0, MAX_DISPLAYED_TRANSACTION_IDS);
  if (!items.every((item) => typeof item === "string" && isSafeText(item, MAX_PRESENTED_STRING_LENGTH))) {
    return { count: rawIds.length, items: [], truncated: false, state: "invalid" as const };
  }
  const count = value.recentTransactionCount;
  if (typeof count === "number" && Number.isInteger(count) && count !== rawIds.length) {
    return { count: rawIds.length, items: [], truncated: false, state: "invalid" as const };
  }
  return {
    count: rawIds.length,
    items: items as string[],
    truncated: rawIds.length > items.length,
    state: "available" as const
  };
}

function integerField(value: Record<string, unknown>, key: string, label: string, min: number, max: number, note?: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < min || raw > max) return invalidField(key, label, note);
  return availableField(key, label, String(raw), note);
}

function transactionVelocityField(value: Record<string, unknown>): PresentedEvidenceField {
  const key = "transactionVelocityPerMinute";
  const label = "Transaction velocity";
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1_000_000) {
    return invalidField(key, label, "Expected a finite value from 0 to 1,000,000 transactions per minute.");
  }
  const count = value.recentTransactionCount;
  if (typeof count === "number" && Number.isSafeInteger(count) && count >= 0 && count <= MAX_RECENT_TRANSACTION_COUNT
      && Math.abs(raw - count) > 0.0001) {
    return invalidField(key, label, "Velocity does not match the canonical PT1M transaction count.");
  }
  const note = typeof count === "number" && Number.isSafeInteger(count) && count >= 0 && count <= MAX_RECENT_TRANSACTION_COUNT
    ? "Canonical PT1M rate; consistent with the recent transaction count."
    : "Canonical PT1M rate; the related transaction count is not available for comparison.";
  return availableField(key, label, `${formatNumber(raw, 2)} transactions per minute`, note);
}

function amountPlnField(value: Record<string, unknown>, key: string, label: string, note?: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > MAX_AMOUNT_PLN) return invalidField(key, label, "Expected a non-negative PLN amount in the contract range.");
  return availableField(key, label, `${new Intl.NumberFormat(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(raw)} PLN`, note);
}

function windowField(value: Record<string, unknown>, key: string, label: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "string" || !/^PT(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?$/.test(raw) || raw !== "PT1M") {
    return invalidField(key, label, "The current canonical feature contract requires PT1M.");
  }
  return availableField(key, label, "1 minute");
}

function booleanField(value: Record<string, unknown>, key: string, label: string, note?: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "boolean") return invalidField(key, label, note);
  return availableField(key, label, raw ? "True" : "False", note);
}

function stringField(value: Record<string, unknown>, key: string, label: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "string" || !isSafeText(raw, MAX_PRESENTED_STRING_LENGTH)) return invalidField(key, label);
  return availableField(key, label, raw);
}

function currencyField(value: Record<string, unknown>): PresentedEvidenceField {
  const key = "currency";
  if (!hasOwn(value, key)) return missingField(key, "Transaction currency");
  const currency = value[key];
  if (typeof currency !== "string" || !SUPPORTED_CURRENCIES.has(currency)) return invalidField(key, "Transaction currency");
  return availableField(key, "Transaction currency", currency, "Currency is shown as supplied; PLN feature amounts above are already normalized to PLN.");
}

function ratioField(value: Record<string, unknown>, key: string, label: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1) return invalidField(key, label, "Expected a ratio from 0 to 1.");
  return availableField(key, label, new Intl.NumberFormat(undefined, { style: "percent", maximumFractionDigits: 2 }).format(raw), "Derived from production facts by the Python scoring path.");
}

function numericFlagField(value: Record<string, unknown>, key: string, label: string, note: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || (raw !== 0 && raw !== 1)) return invalidField(key, label, "Expected the contract's numeric flag value 0 or 1.");
  return availableField(key, label, raw === 1 ? "True" : "False", note);
}

function scoreField(value: Record<string, unknown>, key: string, label: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1) return invalidField(key, label, "Expected a normalized score from 0 to 1.");
  return availableField(key, label, formatNumber(raw, 2));
}

function riskField(value: Record<string, unknown>, key: string, label: string): PresentedEvidenceField {
  if (!hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "string" || !RISK_LEVELS.has(raw)) return invalidField(key, label, "Value does not match the canonical risk-level enum.");
  return availableField(key, label, raw);
}

function weightField(value: Record<string, unknown>, key: string, label: string, reasonCode: string): PresentedEvidenceField {
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < 0 || raw > 1) return invalidField(key, `${label} weight`, "Expected a finite rules weight from 0 to 1.");
  return availableField(key, `${label} weight`, formatNumber(raw, 2), `Recorded with ${reasonCode}; not shown as an isolated score contribution.`);
}

function metadataField(value: Record<string, unknown> | null, key: string, label: string, expected: string): PresentedEvidenceField {
  if (!value || !hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "string" || raw !== expected) return invalidField(key, label, `Expected ${expected} for Rules V2.`);
  return availableField(key, label, raw);
}

function metadataCountField(value: Record<string, unknown> | null, key: string, label: string): PresentedEvidenceField {
  if (!value || !hasOwn(value, key)) return missingField(key, label);
  const raw = value[key];
  if (typeof raw !== "number" || !Number.isSafeInteger(raw) || raw < 0 || raw > 1000) return invalidField(key, label, "Expected a non-negative reason-code count.");
  return availableField(key, label, String(raw));
}

function presentField(value: Record<string, unknown>, key: string, label: string, expected: string): PresentedEvidenceField {
  if (value[key] !== expected) return invalidField(key, label, `Expected ${expected}.`);
  return availableField(key, label, expected);
}

function availableField(key: string, label: string, value: string, note?: string): PresentedEvidenceField {
  return { key, label, value, state: "available", ...(note ? { note } : {}) };
}

function missingField(key: string, label: string): PresentedEvidenceField {
  return { key, label, value: "Not supplied", state: "not-supplied" };
}

function invalidField(key: string, label: string, note?: string): PresentedEvidenceField {
  return { key, label, value: "Invalid value", state: "invalid", ...(note ? { note } : {}) };
}

function formatNumber(value: number, maximumFractionDigits: number): string {
  return new Intl.NumberFormat(undefined, { maximumFractionDigits }).format(value);
}

function safeString(value: unknown): string | null {
  return typeof value === "string" && isSafeText(value, MAX_PRESENTED_STRING_LENGTH) ? value : null;
}

function optionalSafeString(value: unknown): string | null {
  return value === null || value === undefined ? null : safeString(value);
}

function isOptionalSafeString(value: unknown): boolean {
  return value === null || value === undefined || safeString(value) !== null;
}

function normalizedScore(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

function signedScore(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) && value >= -1 && value <= 1 ? value : null;
}

function allowedRiskLevel(value: unknown): string | null {
  return typeof value === "string" && RISK_LEVELS.has(value) ? value : null;
}

function isClose(left: number, right: number): boolean {
  return Math.abs(left - right) <= 1e-12;
}

function missingRulesMlComparison(note?: string): RulesMlComparisonPresentation {
  return {
    state: "missing",
    mode: null,
    modelAvailable: null,
    modelName: null,
    modelVersion: null,
    finalDecisionSource: null,
    rulesScore: null,
    rulesRiskLevel: null,
    mlScore: null,
    mlRiskLevel: null,
    scoreDelta: null,
    absoluteScoreDelta: null,
    decisionDisagreement: null,
    riskLevelMismatch: null,
    note: note || "No structured Rules / ML comparison was supplied with this score payload."
  };
}

function invalidRulesMlComparison(note: string): RulesMlComparisonPresentation {
  return { ...missingRulesMlComparison(), state: "invalid", note };
}

function isSafeText(value: string, maxLength: number): boolean {
  return value.trim().length > 0 && value.length <= maxLength && !/[\u0000-\u001f\u007f]/.test(value);
}

function hasOwn(value: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
