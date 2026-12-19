import { describe, expect, it } from "vitest";
import {
  publicEngineIntelligenceMutation,
  mappedEmbeddedFixtureFromInternalSummary,
  embeddedEngineIntelligenceFixture,
  readSharedEngineIntelligenceFixture,
  type SharedMutationCase
} from "../test-utils/engineIntelligenceBoundaryFixtures.js";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { validateTransactionRiskIntelligenceDetail } from "./transactionRiskIntelligenceValidation.js";
import {
  absentRecommendationDetail,
  degradedRecommendationDetail,
  insufficientDataRecommendationDetail,
  malformedInvalidEngine,
  malformedInvalidWarning,
  malformedMissingEngineIntelligence,
  malformedRecommendationAvailableWithoutReason,
  malformedRecommendationAvailableWithoutGeneratedAt,
  malformedRecommendationAvailableWithoutSource,
  malformedRecommendationAvailableWithoutValue,
  malformedRecommendationAbsentWithInvalidGeneratedAt,
  malformedRecommendationBlankVersion,
  malformedRecommendationDegradedWithoutGeneratedAt,
  malformedRecommendationDegradedWithoutSource,
  malformedRecommendationFalseNonDecisioningFlag,
  malformedRecommendationMissingGeneratedAt,
  malformedRecommendationMissingFlags,
  malformedRecommendationMissingVersion,
  malformedRecommendationNullSource,
  malformedRecommendationTooManyReasonCodes,
  malformedRecommendationTooManyWarnings,
  malformedRecommendationUnavailableWithInvalidGeneratedAt,
  malformedRecommendationUnavailableWithValue,
  notApplicableRecommendationDetail,
  recommendCaseCreationDetail,
  recommendMonitorDetail,
  recommendNoActionDetail,
  recommendReviewDetail,
  recommendStepUpReviewDetail,
  unavailableRecommendationDetail
} from "./transactionRiskIntelligenceFixtures.js";

describe("transactionRiskIntelligenceValidation", () => {
  it("accepts valid AVAILABLE detail", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail()).valid).toBe(true);
  });

  it("accepts Java-serialized embedded available, absent and unavailable responses", () => {
    const available = readSharedEngineIntelligenceFixture("embedded_transaction_engine_intelligence_available.json");
    const absent = readSharedEngineIntelligenceFixture("embedded_transaction_engine_intelligence_absent.json");
    const unavailable = readSharedEngineIntelligenceFixture("embedded_transaction_engine_intelligence_unavailable.json");

    expect(validateTransactionRiskIntelligenceDetail(detail({ engineIntelligence: available })).valid).toBe(true);
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: absent,
      analystRecommendation: absentRecommendationDetail().analystRecommendation
    })).valid).toBe(true);
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: unavailable,
      analystRecommendation: unavailableRecommendationDetail().analystRecommendation
    })).valid).toBe(true);
  });

  it.each([
    ["embedded_transaction_engine_intelligence_persisted_insert.json", "2026-12-19T15:52:52.123456789Z"],
    ["embedded_transaction_engine_intelligence_persisted_nanosecond.json", "2026-12-19T15:52:53.987654321Z"]
  ])("accepts persisted embedded fixture %s without losing generatedAt nanos", (fixtureName, generatedAt) => {
    const embedded = readSharedEngineIntelligenceFixture(fixtureName);
    const result = validateTransactionRiskIntelligenceDetail(detail({ engineIntelligence: embedded }));

    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.detail.engineIntelligence.generatedAt).toBe(generatedAt);
    }
  });

  it("accepts canonical candidate diagnostics without a nested engine contract version", () => {
    const summary = candidateDiagnosticEngineIntelligence();
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...summary, status: "DEGRADED" }
    })).valid).toBe(true);
  });

  it.each(["A".repeat(64), "a".repeat(63), "a".repeat(65), null, {}])(
    "rejects invalid scoring occurrence token %s",
    (scoringOccurrenceToken) => {
      expect(validateTransactionRiskIntelligenceDetail(detail({ scoringOccurrenceToken }))).toMatchObject({
        valid: false,
        reason: "INVALID_SCORING_OCCURRENCE_TOKEN"
      });
    }
  );

  it("accepts bounded merchant display context", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      merchantInfo: { merchantId: "merchant-1", merchantName: "Market", channel: "ECOMMERCE" }
    })).valid).toBe(true);
  });

  it.each([
    { merchantName: "Market", attributes: { sentinel: "private" } },
    { merchantName: "Market", cardPresent: true },
    { merchantName: "Market", nested: { value: "private" } }
  ])("rejects unbounded merchant display context %#", (merchantInfo) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ merchantInfo }))).toMatchObject({
      valid: false,
      reason: "INVALID_DETAIL_MERCHANT_INFO"
    });
  });

  it.each(["A".repeat(64), "a".repeat(63), "a".repeat(65), null, {}])(
    "rejects invalid scoring occurrence token %s",
    (scoringOccurrenceToken) => {
      expect(validateTransactionRiskIntelligenceDetail(detail({ scoringOccurrenceToken }))).toMatchObject({
        valid: false,
        reason: "INVALID_SCORING_OCCURRENCE_TOKEN"
      });
    }
  );

  it.each(["LOW", "MEDIUM", "HIGH", "CRITICAL"])("accepts top-level risk level %s", (riskLevel) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ riskLevel })).valid).toBe(true);
  });

  it.each([null, undefined])("accepts historical optional top-level fields when set to %s", (value) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      riskLevel: value,
      correlationId: value,
      customerId: value,
      fraudScore: value
    })).valid).toBe(true);
  });

  it("accepts missing historical optional top-level fields", () => {
    const value = detail();
    delete value.riskLevel;
    delete value.correlationId;
    delete value.customerId;
    delete value.fraudScore;

    expect(validateTransactionRiskIntelligenceDetail(value).valid).toBe(true);
  });

  it.each([
    ["riskLevel", { value: "HIGH" }],
    ["riskLevel", []],
    ["riskLevel", "NOT_A_RISK_LEVEL"],
    ["riskLevel", 5],
    ["riskLevel", true],
    ["correlationId", { value: "corr-1" }],
    ["correlationId", []],
    ["correlationId", true],
    ["correlationId", 7],
    ["correlationId", "bad\u0001id"],
    ["customerId", { value: "customer-1" }],
    ["customerId", []],
    ["customerId", true],
    ["customerId", "bad\u0001id"],
    ["fraudScore", "0.91"],
    ["fraudScore", "NaN"],
    ["fraudScore", {}],
    ["fraudScore", []],
    ["fraudScore", true],
    ["fraudScore", Number.NaN],
    ["fraudScore", Number.POSITIVE_INFINITY],
    ["fraudScore", Number.NEGATIVE_INFINITY],
    ["fraudScore", -0.01],
    ["fraudScore", 1.01]
  ])("rejects malformed top-level %s value %s", (field, value) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ [field]: value })).valid).toBe(false);
  });

  it.each(["correlationId", "customerId"])("accepts a bounded safe %s string", (field) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ [field]: `${field}-1` })).valid).toBe(true);
  });

  it.each([0, 1, 0.91])("accepts valid nullable fraud score %s", (fraudScore) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ fraudScore })).valid).toBe(true);
  });

  it.each([true, false, null, undefined])("accepts legacy optional alertRecommended value %s", (alertRecommended) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ alertRecommended })).valid).toBe(true);
  });

  it.each(["false", "true", 0, 1, {}, []])("rejects malformed alertRecommended value %s", (alertRecommended) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ alertRecommended }))).toMatchObject({
      valid: false,
      reason: "INVALID_DETAIL_ALERT_RECOMMENDED"
    });
  });

  it("accepts missing alertRecommended for older detail payloads", () => {
    const value = detail();
    delete value.alertRecommended;

    expect(validateTransactionRiskIntelligenceDetail(value).valid).toBe(true);
  });

  it.each([null, { amount: null }, { amount: 0, currency: "PLN" }, { amount: "-12.50", currency: "USD" }])(
    "accepts an optional MoneyResponse amount %s",
    (transactionAmount) => {
      expect(validateTransactionRiskIntelligenceDetail(detail({ transactionAmount })).valid).toBe(true);
    }
  );

  it("rejects malformed MoneyResponse amounts in detail", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      transactionAmount: { amount: "0x10", currency: "USD" }
    }))).toMatchObject({ valid: false, reason: "INVALID_DETAIL_TRANSACTION_AMOUNT" });
  });

  it("accepts the shared canonical six-engine golden fixture", () => {
    const result = validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        status: "AVAILABLE",
        ...goldenEngineIntelligence()
      }
    }));

    expect(result.valid).toBe(true);
    expect(result.detail.engineIntelligence.engines.map((engine) => engine.engineId)).toEqual([
      "rules.primary", "ml.python.primary", "velocity.primary", "device.primary", "merchant.primary", "graph.primary"
    ]);
  });

  it("rejects every shared public boundary mutation in embedded transaction detail", () => {
    const corpus = readSharedEngineIntelligenceFixture<{
      baseFixture: string;
      expectedCaseCount: number;
      cases: SharedMutationCase[];
    }>("engine_intelligence_public_boundary_cases.json");
    expect(corpus.cases).toHaveLength(corpus.expectedCaseCount);
    const pristine = embeddedEngineIntelligenceFixture(corpus.baseFixture);
    expect(validateTransactionRiskIntelligenceDetail(detail({ engineIntelligence: pristine })).valid).toBe(true);
    expect(pristine.status).toBe("DEGRADED");
    expect(pristine.engines.map(({ engineId }) => engineId)).toHaveLength(6);

    let rejected = 0;
    for (const mutationCase of corpus.cases) {
      const result = validateTransactionRiskIntelligenceDetail(detail({
        engineIntelligence: publicEngineIntelligenceMutation(mutationCase)
      }));
      expect(result.valid, mutationCase.caseId).toBe(false);
      rejected++;
    }
    expect(rejected).toBe(corpus.expectedCaseCount);
    expect(rejected).toBeGreaterThan(0);
  });

  it("accepts Device Risk as a bounded operational diagnostic in its canonical slot", () => {
    const result = validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        status: "DEGRADED",
        engines: engineIntelligence().engines.map((item) => item.engineId === "device.primary" ? deviceEngine() : item),
        diagnosticSignals: [signal(), deviceSignal()]
      }
    }));

    expect(result.valid, result.reason).toBe(true);
  });

  it("rejects Device Risk with a calibrated public score", () => {
    const result = validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        status: "DEGRADED",
        engines: engineIntelligence().engines.map((item) => item.engineId === "device.primary" ? deviceEngine({
          status: "AVAILABLE", riskLevel: "HIGH", scoreBucket: "HIGH"
        }) : item),
        diagnosticSignals: [signal()]
      }
    }));

    expect(result).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENGINE" });
  });

  it.each([
    ["review", recommendReviewDetail()],
    ["case creation", recommendCaseCreationDetail()],
    ["step up review", recommendStepUpReviewDetail()],
    ["monitor", recommendMonitorDetail()],
    ["no action", recommendNoActionDetail()],
    ["absent", absentRecommendationDetail()],
    ["not applicable", notApplicableRecommendationDetail()],
    ["insufficient data", insufficientDataRecommendationDetail()],
    ["unavailable", unavailableRecommendationDetail()],
    ["degraded", degradedRecommendationDetail()]
  ])("accepts public analyst recommendation fixture %s", (_caseName, fixture) => {
    const result = validateTransactionRiskIntelligenceDetail(fixture);
    expect(result.valid, result.valid ? undefined : result.reason).toBe(true);
  });

  it("accepts ABSENT with explicit null fields and empty arrays", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        status: "ABSENT",
        generatedAt: null,
        comparison: null,
        engines: [],
        diagnosticSignals: [],
        warnings: []
      }
    })).valid).toBe(true);
  });

  it("accepts UNAVAILABLE with explicit null fields and empty arrays", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        status: "UNAVAILABLE",
        generatedAt: null,
        comparison: null,
        engines: [],
        diagnosticSignals: [],
        warnings: []
      }
    })).valid).toBe(true);
  });

  it("accepts DEGRADED with warnings and complete projected payload", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        status: "DEGRADED",
        warnings: [{ warningCode: "ENGINE_RESULT_LIMIT_APPLIED", count: 1 }]
      }
    })).valid).toBe(true);
  });

  it("rejects missing engineIntelligence", () => {
    const value = detail();
    delete value.engineIntelligence;

    expect(validateTransactionRiskIntelligenceDetail(value)).toMatchObject({ valid: false, reason: "MISSING_ENGINE_INTELLIGENCE" });
  });

  it.each([
    ["top-level detail", () => detail({ extra: "x" }), "INVALID_DETAIL_RESPONSE"],
    ["engine-intelligence", () => detail({ engineIntelligence: { ...engineIntelligence(), extra: "x" } }), "INVALID_ENGINE_INTELLIGENCE_ENVELOPE"],
    ["analyst-recommendation", () => detail({ analystRecommendation: { ...analystRecommendation(), extra: "x" } }), "INVALID_ANALYST_RECOMMENDATION_ENVELOPE"],
    ["non-decisioning", () => detail({
      analystRecommendation: {
        ...analystRecommendation(),
        nonDecisioning: { ...analystRecommendation().nonDecisioning, extra: true }
      }
    }), "INVALID_ANALYST_RECOMMENDATION_NON_DECISIONING"]
  ])("rejects benign extra %s field", (_caseName, factory, reason) => {
    expect(validateTransactionRiskIntelligenceDetail(factory())).toMatchObject({ valid: false, reason });
  });

  it("rejects malformed display fixtures", () => {
    expect(validateTransactionRiskIntelligenceDetail(malformedMissingEngineIntelligence())).toMatchObject({
      valid: false,
      reason: "MISSING_ENGINE_INTELLIGENCE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedInvalidEngine())).toMatchObject({
      valid: false,
      reason: "INVALID_ENGINE_INTELLIGENCE_ENGINE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedInvalidWarning())).toMatchObject({
      valid: false,
      reason: "INVALID_ENGINE_INTELLIGENCE_WARNING"
    });
  });

  it("rejects missing analystRecommendation", () => {
    const value = detail();
    delete value.analystRecommendation;

    expect(validateTransactionRiskIntelligenceDetail(value)).toMatchObject({
      valid: false,
      reason: "MISSING_ANALYST_RECOMMENDATION"
    });
  });

  it("rejects malformed analyst recommendation fixtures", () => {
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationMissingFlags())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_NON_DECISIONING"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationAvailableWithoutReason())).toMatchObject({
      valid: false,
      reason: "ANALYST_RECOMMENDATION_REASON_REQUIRED"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationAvailableWithoutValue())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_VALUE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationUnavailableWithValue())).toMatchObject({
      valid: false,
      reason: "INCONSISTENT_ANALYST_RECOMMENDATION_VALUE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationFalseNonDecisioningFlag())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_NON_DECISIONING"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationTooManyReasonCodes())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_REASON_CODES"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationTooManyWarnings())).toMatchObject({
      valid: false,
      reason: "ANALYST_RECOMMENDATION_WARNING_LIMIT_EXCEEDED"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationMissingVersion())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_VERSION"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationBlankVersion())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_VERSION"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationMissingGeneratedAt())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_GENERATED_AT"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationAvailableWithoutGeneratedAt())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_GENERATED_AT"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationDegradedWithoutGeneratedAt())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_GENERATED_AT"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationAbsentWithInvalidGeneratedAt())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_GENERATED_AT"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationUnavailableWithInvalidGeneratedAt())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_GENERATED_AT"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationAvailableWithoutSource())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_SOURCE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationDegradedWithoutSource())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_SOURCE"
    });
    expect(validateTransactionRiskIntelligenceDetail(malformedRecommendationNullSource())).toMatchObject({
      valid: false,
      reason: "INVALID_ANALYST_RECOMMENDATION_SOURCE"
    });
  });

  it.each([
    ["ABSENT", absentRecommendationDetail()],
    ["INSUFFICIENT_DATA", insufficientDataRecommendationDetail()],
    ["UNAVAILABLE", unavailableRecommendationDetail()]
  ])("does not normalize %s to RECOMMEND_NO_ACTION", (_status, fixture) => {
    const result = validateTransactionRiskIntelligenceDetail(fixture);

    expect(result.valid).toBe(true);
    expect(result.detail.analystRecommendation.recommendation).toBeNull();
  });

  it.each([
    ["ABSENT", absentRecommendationDetail()],
    ["NOT_APPLICABLE", notApplicableRecommendationDetail()],
    ["INSUFFICIENT_DATA", insufficientDataRecommendationDetail()],
    ["UNAVAILABLE", unavailableRecommendationDetail()]
  ])("accepts %s with generatedAt null", (_status, fixture) => {
    const result = validateTransactionRiskIntelligenceDetail(fixture);

    expect(result.valid).toBe(true);
    expect(result.detail.analystRecommendation.generatedAt).toBeNull();
  });

  it("rejects unsafe fields inside analystRecommendation", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      analystRecommendation: {
        ...analystRecommendation(),
        rawEvidence: "hidden"
      }
    }))).toMatchObject({ valid: false, reason: "UNSAFE_DETAIL_RESPONSE" });
  });

  it("rejects invalid status", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), status: "EXECUTE" }
    })).valid).toBe(false);
  });

  it("rejects arrays above display bounds", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), engines: Array.from({ length: 5 }, () => engine()) }
    }))).toMatchObject({ valid: false, reason: "ENGINE_LIMIT_EXCEEDED" });
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), diagnosticSignals: Array.from({ length: 6 }, (_, index) => signal({ reasonCode: `R${index}` })) }
    }))).toMatchObject({ valid: false, reason: "DIAGNOSTIC_SIGNAL_LIMIT_EXCEEDED" });
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), warnings: Array.from({ length: 11 }, (_, index) => ({ warningCode: `WARNING_${index}`, count: index })) }
    }))).toMatchObject({ valid: false, reason: "WARNING_LIMIT_EXCEEDED" });
  });

  it("accepts velocity in its canonical slot alongside the full engine inventory", () => {
    const summary = engineIntelligence();
    const velocity = engine({
      engineId: "velocity.primary", engineType: "VELOCITY", riskLevel: "HIGH", scoreBucket: "HIGH",
      reasonCodes: ["RAPID_PLN_20K_BURST"]
    });
    const result = validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...summary,
        engines: summary.engines.map((item) => item.engineId === "velocity.primary" ? velocity : item),
        diagnosticSignals: [
          ...summary.diagnosticSignals,
          signal({
            engineId: "velocity.primary", engineType: "VELOCITY", riskLevel: "HIGH", scoreBucket: "HIGH",
            reasonCode: "RAPID_PLN_20K_BURST"
          })
        ]
      }
    }));

    expect(result.valid, result.reason).toBe(true);
  });

  it("rejects reasonCodes above display bound", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        engines: engineIntelligence().engines.map((item) => item.engineId === "rules.primary"
          ? engine({ reasonCodes: ["A", "B", "C", "D", "E", "F"] }) : item)
      }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENGINE" });
  });

  it.each([
    ["empty object", {}],
    ["unknown field", { banana: "x" }],
    ["missing agreementStatus", { riskMismatchStatus: "NOT_COMPARABLE", scoreDeltaBucket: "UNAVAILABLE" }],
    ["missing riskMismatchStatus", { agreementStatus: "PARTIAL", scoreDeltaBucket: "UNAVAILABLE" }],
    ["missing scoreDeltaBucket", { agreementStatus: "PARTIAL", riskMismatchStatus: "NOT_COMPARABLE" }],
    ["invalid enum", { comparisonType: "RULES_VS_ML", comparedEngineIds: ["rules.primary", "ml.python.primary"], agreementStatus: "BANANA", riskMismatchStatus: "NOT_COMPARABLE", scoreDeltaBucket: "UNAVAILABLE" }],
    ["unknown comparison type", { comparisonType: "ALL_ENGINES", comparedEngineIds: ["rules.primary", "ml.python.primary"], agreementStatus: "PARTIAL", riskMismatchStatus: "NOT_COMPARABLE", scoreDeltaBucket: "UNAVAILABLE" }],
    ["invalid compared engines", { comparisonType: "RULES_VS_ML", comparedEngineIds: ["rules.primary", "velocity.primary"], agreementStatus: "PARTIAL", riskMismatchStatus: "NOT_COMPARABLE", scoreDeltaBucket: "UNAVAILABLE" }]
  ])("rejects comparison %s", (_caseName, comparison) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), comparison }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_COMPARISON" });
  });

  it.each(sharedInvalidEngineIntelligenceCases())("rejects shared invalid semantic case $caseId", ({ engineIntelligence }) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        status: "AVAILABLE",
        ...engineIntelligence
      }
    })).valid).toBe(false);
  });

  it.each(sharedInvalidEngineIntelligenceResponseCases())("rejects shared invalid response status case $caseId", ({ engineIntelligenceResponse }) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: engineIntelligenceResponse
    })).valid).toBe(false);
  });

  it.each([
    ["offset timestamp", "2026-06-02T10:00:00+00:00"],
    ["twenty-four hour timestamp", "2026-06-02T24:00:00Z"],
    ["leap second timestamp", "2016-12-31T23:59:60Z"],
    ["year zero timestamp", "0000-01-01T00:00:00Z"],
    ["invalid calendar date", "2026-02-30T00:00:00Z"],
    ["not a date", "not-a-date"]
  ])("rejects non-canonical engine intelligence generatedAt: %s", (_caseName, generatedAt) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), generatedAt }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_METADATA" });
  });

  it.each(timestampCases())("applies shared timestamp matrix to engineIntelligence.generatedAt $caseId", ({ value, valid }) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), generatedAt: value }
    })).valid).toBe(valid);
  });

  it.each([
    "2026-06-18T10:00:00Z",
    "2026-06-18T10:00:00.123456789Z",
    "2026-06-18T12:00:00+02:00"
  ])("accepts valid scored detail timestamps %s", (timestamp) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      transactionTimestamp: timestamp,
      scoredAt: timestamp
    })).valid).toBe(true);
  });

  it.each([
    "2026-02-30T10:00:00Z",
    "2026-06-18T10:00:00",
    "2026-06-18T10:00:00+18:01",
    "not-a-date",
    1_797_000_000_000
  ])("rejects malformed scored detail timestamps %s", (timestamp) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ scoredAt: timestamp }))).toMatchObject({
      valid: false,
      reason: "INVALID_DETAIL_TIMESTAMP"
    });
  });

  it.each(stringBoundaryCases().filter(({ maxLength }) => maxLength === 128))("applies shared bounded-string matrix to transactionId $caseId", ({ value, valid }) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({ transactionId: value })).valid).toBe(valid);
  });

  it.each(stringBoundaryCases().filter(({ maxLength }) => maxLength === 64))("applies recommendationVersion bound $caseId", ({ value, valid }) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      analystRecommendation: analystRecommendation({ recommendationVersion: value })
    })).valid).toBe(valid);
  });

  it.each([
    ["without engineId", { engineId: "" }],
    ["without engineType", { engineType: undefined }],
    ["with invalid status", { status: "FALLBACK_USED" }],
    ["with reasonCodes not array", { reasonCodes: "HIGH_VELOCITY" }],
    ["with non-string reasonCode", { reasonCodes: ["HIGH_VELOCITY", 1] }],
    ["with invalid scoreBucket", { scoreBucket: "NOT_COMPARABLE" }]
  ])("rejects engine %s", (_caseName, engineOverride) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), engines: engineIntelligence().engines.map((item, index) => index === 0 ? engine(engineOverride) : item) }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENGINE" });
  });

  it("rejects extra public engine field", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), engines: engineIntelligence().engines.map((item, index) => index === 0 ? engine({ modelConfidence: "HIGH" }) : item) }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENGINE" });
  });

  it("accepts engine null risk level for unavailable projected risk", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence({
          status: "DEGRADED",
          comparison: {
            comparisonType: "RULES_VS_ML",
            comparedEngineIds: ["rules.primary", "ml.python.primary"],
            agreementStatus: "REQUIRED_ENGINE_NOT_COMPARABLE",
            riskMismatchStatus: "NOT_COMPARABLE",
            scoreDeltaBucket: "UNAVAILABLE"
          },
          engines: engineIntelligence().engines.map((item, index) => index === 0
            ? engine({ status: "UNAVAILABLE", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: ["ORCHESTRATOR_ENGINE_TIMEOUT"] })
            : item),
          diagnosticSignals: [signal({
            engineStatus: "UNAVAILABLE",
            signalCategory: "OPERATIONAL_SIGNAL",
            riskLevel: null,
            scoreBucket: "UNAVAILABLE",
            reasonCode: "ORCHESTRATOR_ENGINE_TIMEOUT"
          })]
        })
      }
    })).valid).toBe(true);
  });

  it.each([
    ["without reasonCode", { reasonCode: "" }],
    ["without engineId", { engineId: "" }],
    ["without engineType", { engineType: undefined }],
    ["without engineStatus", { engineStatus: undefined }],
    ["without signalCategory", { signalCategory: "" }],
    ["with invalid engineStatus", { engineStatus: "SKIPPED" }],
    ["with invalid scoreBucket", { scoreBucket: "NOT_COMPARABLE" }]
  ])("rejects diagnostic signal %s", (_caseName, signalOverride) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), diagnosticSignals: [signal(signalOverride)] }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL" });
  });

  it("rejects extra public diagnostic signal field", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), diagnosticSignals: [signal({ reasonCodes: ["HIGH_VELOCITY"] })] }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_DIAGNOSTIC_SIGNAL" });
  });

  it("accepts diagnostic signal null risk level for operational diagnostics", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence({
          status: "DEGRADED",
          comparison: {
            comparisonType: "RULES_VS_ML",
            comparedEngineIds: ["rules.primary", "ml.python.primary"],
            agreementStatus: "REQUIRED_ENGINE_NOT_COMPARABLE",
            riskMismatchStatus: "NOT_COMPARABLE",
            scoreDeltaBucket: "UNAVAILABLE"
          },
          engines: engineIntelligence().engines.map((item, index) => index === 0
            ? engine({ status: "TIMEOUT", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: ["ORCHESTRATOR_ENGINE_TIMEOUT"] })
            : item)
        }),
        diagnosticSignals: [signal({
          engineStatus: "TIMEOUT",
          signalCategory: "OPERATIONAL_SIGNAL",
          riskLevel: null,
          scoreBucket: "UNAVAILABLE",
          reasonCode: "ORCHESTRATOR_ENGINE_TIMEOUT"
        })]
      }
    })).valid).toBe(true);
  });

  it.each([
    ["without warningCode", { warningCode: "" }],
    ["without count", { count: undefined }],
    ["with negative count", { count: -1 }],
    ["with non-numeric count", { count: "1" }],
    ["with non-integer count", { count: 1.5 }]
  ])("rejects warning %s", (_caseName, warningOverride) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        warnings: [{ warningCode: "ENGINE_RESULT_LIMIT_APPLIED", count: 1, ...warningOverride }]
      }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_WARNING" });
  });

  it("rejects extra public warning field", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        warnings: [{ warningCode: "ENGINE_RESULT_LIMIT_APPLIED", count: 1, source: "runtime" }]
      }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_WARNING" });
  });

  it.each([
    "rawMlRequest",
    "rawMLRequest",
    "RawMlRequest",
    "rawFeatureVector",
    "RAWFEATUREVECTOR",
    "finalDecision",
    "FinalDecision",
    "paymentAuthorization",
    "PaymentAuthorization"
  ])("rejects unsafe internal field %s case-insensitively", (unsafeFieldName) => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: {
        ...engineIntelligence(),
        engines: engineIntelligence().engines.map((item, index) => index === 0
          ? engine({ extra: { [unsafeFieldName]: "hidden" } }) : item)
      }
    }))).toMatchObject({ valid: false, reason: "UNSAFE_DETAIL_RESPONSE" });
  });

  it("keeps rejecting unsafe field names nested inside transaction merchant attributes", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      merchantInfo: {
        merchantName: "Northwind Books",
        attributes: { privateMetadata: { Secret: "must-not-be-accepted" } }
      }
    }))).toMatchObject({ valid: false, reason: "UNSAFE_DETAIL_RESPONSE" });
  });

  it("rejects contradictory comparison values", () => {
    const comparison = {
      comparisonType: "RULES_VS_ML",
      comparedEngineIds: ["rules.primary", "ml.python.primary"],
      agreementStatus: "AGREEMENT",
      riskMismatchStatus: "SAME_RISK_LEVEL",
      scoreDeltaBucket: "LARGE"
    };
    const result = validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), comparison }
    }));

    expect(result).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_COMPARISON" });
  });

  it.each([
    ["duplicate rules", (engines) => { engines[1] = engine(); return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER"],
    ["duplicate ml", (engines) => { engines[2] = mlEngine(); return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER"],
    ["duplicate velocity", (engines) => { engines[3] = engine({ engineId: "velocity.primary", engineType: "VELOCITY", riskLevel: "HIGH", scoreBucket: "HIGH", reasonCodes: ["RAPID_PLN_20K_BURST"] }); return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER"],
    ["duplicate with omitted ml", (engines) => { engines[1] = engine(); return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER"],
    ["invalid order", (engines) => { [engines[0], engines[1]] = [engines[1], engines[0]]; return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE_ORDER"],
    ["wrong type pair", (engines) => { engines[2] = engine({ engineId: "velocity.primary", engineType: "RULES" }); return engines; }, "INVALID_ENGINE_INTELLIGENCE_ENGINE"]
  ])("rejects invalid engine identity set: %s", (_name, mutate, reason) => {
    const engines = mutate(engineIntelligence().engines.slice());
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), engines }
    }))).toMatchObject({ valid: false, reason });
  });

  it("rejects legacy engine contract version fields", () => {
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), contractVersion: 4 }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENVELOPE" });
    expect(validateTransactionRiskIntelligenceDetail(detail({
      engineIntelligence: { ...engineIntelligence(), contractVersion: 1 }
    }))).toMatchObject({ valid: false, reason: "INVALID_ENGINE_INTELLIGENCE_ENVELOPE" });
  });
});

function sharedExpandedFixture(name) {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence/expanded",
    name
  ), "utf8"));
}

function detail(overrides = {}) {
  return {
    transactionId: "txn-1",
    correlationId: "corr-1",
    transactionTimestamp: "2026-06-18T10:00:00Z",
    scoredAt: "2026-06-18T10:00:01Z",
    scoringOccurrenceToken: "a".repeat(64),
    fraudScore: 0.91,
    riskLevel: "CRITICAL",
    alertRecommended: true,
    reasonCodes: ["HIGH_VELOCITY"],
    engineIntelligence: engineIntelligence(),
    analystRecommendation: analystRecommendation(),
    ...overrides
  };
}

function engineIntelligence(overrides = {}) {
  return {
    status: "AVAILABLE",
    generatedAt: "2026-06-18T10:00:02Z",
    comparison: {
      comparisonType: "RULES_VS_ML",
      comparedEngineIds: ["rules.primary", "ml.python.primary"],
      agreementStatus: "DISAGREEMENT",
      riskMismatchStatus: "MATERIAL_RISK_MISMATCH",
      scoreDeltaBucket: "LARGE"
    },
    engines: [
      engine(),
      mlEngine(),
      notEvaluatedEngine("velocity.primary", "VELOCITY"),
      notEvaluatedEngine("device.primary", "DEVICE_RISK"),
      notEvaluatedEngine("merchant.primary", "MERCHANT_RISK"),
      notEvaluatedEngine("graph.primary", "GRAPH_RISK")
    ],
    diagnosticSignals: [signal()],
    warnings: [],
    ...overrides
  };
}

function engine(overrides = {}) {
  return {
    engineId: "rules.primary",
    engineType: "RULES",
    status: "AVAILABLE",
    riskLevel: "CRITICAL",
    scoreBucket: "HIGH",
    reasonCodes: ["HIGH_VELOCITY"],
    ...overrides
  };
}

function signal(overrides = {}) {
  return {
    engineId: "rules.primary",
    engineType: "RULES",
    engineStatus: "AVAILABLE",
    signalCategory: "FRAUD_SIGNAL",
    riskLevel: "CRITICAL",
    scoreBucket: "HIGH",
    reasonCode: "HIGH_VELOCITY",
    ...overrides
  };
}

function deviceEngine(overrides = {}) {
  return engine({
    engineId: "device.primary",
    engineType: "DEVICE_RISK",
    status: "DEGRADED",
    riskLevel: null,
    scoreBucket: "UNAVAILABLE",
    reasonCodes: ["DEVICE_SCORE_NOT_CALIBRATED"],
    ...overrides
  });
}

function deviceSignal(overrides = {}) {
  return signal({
    engineId: "device.primary",
    engineType: "DEVICE_RISK",
    engineStatus: "DEGRADED",
    signalCategory: "OPERATIONAL_SIGNAL",
    riskLevel: null,
    scoreBucket: "UNAVAILABLE",
    reasonCode: "DEVICE_SCORE_NOT_CALIBRATED",
    ...overrides
  });
}

function analystRecommendation(overrides = {}) {
  return {
    status: "AVAILABLE",
    recommendation: "RECOMMEND_REVIEW",
    recommendationVersion: "analyst-recommendation-v1",
    generatedAt: "2026-06-19T10:00:00Z",
    confidence: "LOW",
    source: "RULES_RISK",
    reasonCodes: ["RULES_HIGH_RISK"],
    warnings: [],
    nonDecisioning: {
      notPaymentAuthorization: true,
      notAutomaticDecisioning: true,
      notCaseAction: true,
      notWorkflowAction: true,
      notModelPromotion: true,
      notThresholdRecommendation: true
    },
    ...overrides
  };
}

function mlEngine(overrides = {}) {
  return engine({
    engineId: "ml.python.primary",
    engineType: "ML_MODEL",
    riskLevel: "LOW",
    scoreBucket: "LOW",
    reasonCodes: ["LOW_MODEL_RISK"],
    modelIdentity: {
      modelName: "python-logistic-fraud-model",
      modelVersion: "2026-06-18.v1",
      featureContractVersion: "feature-contract-v2"
    },
    ...overrides
  });
}

function goldenEngineIntelligence() {
  return embeddedEngineIntelligenceFixture("embedded_transaction_engine_intelligence_available.json");
}

function candidateDiagnosticEngineIntelligence() {
  return mappedEmbeddedFixtureFromInternalSummary("engine_intelligence_candidate_diagnostics_golden.json");
}

function notEvaluatedEngine(engineId, engineType) {
  return { engineId, engineType, status: "NOT_APPLICABLE", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: [] };
}

function sharedInvalidEngineIntelligenceCases() {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence/invalid_semantic_cases.json"
  ), "utf8")).cases
    .filter((semanticCase) => semanticCase.category === "engine-intelligence");
}

function sharedInvalidEngineIntelligenceResponseCases() {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence/invalid_semantic_cases.json"
  ), "utf8")).cases
    .filter((semanticCase) => semanticCase.category === "engine-intelligence-response");
}

function timestampCases() {
  return publicApiFixture("engine-intelligence-generated-at-cases.json").cases;
}

function stringBoundaryCases() {
  return publicApiFixture("public-string-boundary-cases.json").cases;
}

function publicApiFixture(name) {
  return JSON.parse(readFileSync(resolve(process.cwd(), "../contract-fixtures/public-api", name), "utf8"));
}
