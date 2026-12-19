import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  COMPARED_ENGINE_IDS,
  COMPARISON_TYPE,
  ENGINE_ORDER,
  ENGINE_TYPE_BY_ID,
  ENGINE_REASON_CODES_BY_ID,
  MAX_ENGINE_INTELLIGENCE_ENGINES,
  deriveEngineIntelligenceResponseStatus,
  isCanonicalEngineIntelligenceTimestamp,
  isCanonicalUtcTimestamp,
  isComparisonShape,
  isDiagnosticSignalShape,
  isDedicatedDiagnosticSignalShape,
  isDedicatedEngineShape,
  isEngineIntelligenceResponseShape,
  isWithinEngineIntelligenceSerializedByteLimit,
  isEngineShape,
  isPublicDiagnosticSignalShape,
  isPublicEngineShape,
  hasRequiredRulesMlEngineSet,
  isModelIdentityShape,
  isWarningShape,
  safeString
} from "./engineIntelligenceContractValidation.js";
import {
  dedicatedEngineIntelligenceFixture,
  embeddedEngineIntelligenceFixture,
  publicEngineIntelligenceMutation,
  readSharedEngineIntelligenceFixture,
  type SharedMutationCase
} from "../test-utils/engineIntelligenceBoundaryFixtures.js";

describe("engineIntelligenceContractValidation", () => {
  it("measures the serialized payload limit in UTF-8 bytes", () => {
    const maximum = 16_384;
    const exact = { padding: "é".repeat((maximum - 14) / 2) };
    const oversized = { padding: `${"é".repeat((maximum - 14) / 2)}a` };

    expect(new TextEncoder().encode(JSON.stringify(exact)).byteLength).toBe(maximum);
    expect(isWithinEngineIntelligenceSerializedByteLimit(exact)).toBe(true);
    expect(isWithinEngineIntelligenceSerializedByteLimit(oversized)).toBe(false);
  });

  it("matches shared canonical engine registry fixture", () => {
    const registry = sharedFixture("engine_registry_contract.json");

    expect(registry.maxEngineCount).toBe(MAX_ENGINE_INTELLIGENCE_ENGINES);
    expect(registry.order).toEqual(ENGINE_ORDER);
    expect(registry.comparison.comparisonType).toBe(COMPARISON_TYPE);
    expect(registry.comparison.comparedEngineIds).toEqual(COMPARED_ENGINE_IDS);
    expect(Object.fromEntries(registry.engines.map((engine) => [engine.engineId, engine.engineType])))
      .toEqual(Object.fromEntries(ENGINE_ORDER.map((engineId) => [engineId, ENGINE_TYPE_BY_ID[engineId]])));
    expect(new Set(registry.engines.map((engine) => engine.engineId)).size).toBe(registry.engines.length);

    expect(registry.engines.map((engine) => engine.order)).toEqual([0, 1, 2, 3, 4, 5]);
    expect(Object.fromEntries(registry.engines.map((engine) => [engine.engineId, engine.engineType])))
      .toEqual(ENGINE_TYPE_BY_ID);
  });

  it("loads canonical and diagnostic examples from the shared Java test contract corpus", () => {
    const corpus = sharedFixture("engine_intelligence_contract_corpus.json");

    expect(corpus.purpose).toContain("Synthetic");
    expect(corpus.canonicalSummaryCases).toHaveLength(2);
    expect(corpus.legacyRejectedFixtures).toHaveLength(7);
    expect(new Set(corpus.canonicalSummaryCases.map((fixtureCase) => fixtureCase.caseId)).size)
      .toBe(corpus.canonicalSummaryCases.length);
    expect(new Set(corpus.canonicalSummaryCases.map((fixtureCase) => fixtureCase.fixture)).size)
      .toBe(corpus.canonicalSummaryCases.length);
    for (const fixtureCase of corpus.canonicalSummaryCases) {
      const fixture = sharedFixture(fixtureCase.fixture);
      expect(fixture.engines.map((engine) => engine.engineId)).toEqual(fixtureCase.expectedEngineIds);
      expect(fixture.diagnosticSignals).toHaveLength(fixtureCase.expectedDiagnosticCount);
      expect(isEngineIntelligenceResponseShape(apiResponseFromSharedFixture(fixture)), fixtureCase.caseId).toBe(true);
    }
  });

  it("applies the shared reason-code ownership matrix", () => {
    const ownership = reasonCodeOwnershipFixture();
    const allowedByEngine = allowedReasonCodesByEngine(ownership);
    const expected = Object.fromEntries(Object.entries(allowedByEngine)
      .map(([engineId, reasonCodes]) => [engineId, [...reasonCodes].sort()]));
    const actual = Object.fromEntries(Object.entries(ENGINE_REASON_CODES_BY_ID)
      .map(([engineId, reasonCodes]) => [engineId, [...reasonCodes].sort()]));

    expect(actual).toEqual(expected);

    const canonicalExpected = {
      ...expected,
      ...Object.fromEntries(Object.entries(ownership.candidateReasonCodes)
        .map(([engineId, reasonCodes]) => [engineId, [...reasonCodes].sort()]))
    };
    const canonicalActual = Object.fromEntries(Object.entries(ENGINE_REASON_CODES_BY_ID)
      .map(([engineId, reasonCodes]) => [engineId, [...reasonCodes].sort()]));
    expect(canonicalActual).toEqual(canonicalExpected);

    const candidates = [...new Set(Object.values(allowedByEngine).flat())];
    for (const engineId of ENGINE_ORDER) {
      for (const reasonCode of candidates) {
        const allowed = allowedByEngine[engineId].includes(reasonCode);
        if (engineId === "merchant.primary" || engineId === "graph.primary") {
          expect(ENGINE_REASON_CODES_BY_ID[engineId].has(reasonCode)).toBe(allowed);
        } else {
          expect(isEngineShape(engineWithReasonCode(engineId, reasonCode))).toBe(allowed);
        }
      }
    }
    for (const reasonCode of ownership.nonDeviceSharedReasonCodes) {
      expect(isEngineShape(engineWithReasonCode("device.primary", reasonCode))).toBe(false);
    }
  });

  it("accepts the shared canonical six-engine golden fixture", () => {
    expect(isValidEngineIntelligence(sharedFixture("engine_intelligence_canonical_six_engine_golden.json"))).toBe(true);
  });

  it("keeps shared SKIPPED and public NOT_APPLICABLE vocabularies at their own boundaries", () => {
    const shared = sharedFixture("engine_intelligence_canonical_six_engine_golden.json");
    const publicResponse = apiResponseFromSharedFixture(shared);
    const sharedVelocity = shared.engines[2];
    const publicVelocity = publicResponse.engines[2];
    const requiredRulesSkipped = {
      ...shared.engines[0],
      status: "SKIPPED",
      riskLevel: null,
      scoreBucket: "UNAVAILABLE",
      reasonCodes: []
    };

    expect(isEngineShape(sharedVelocity)).toBe(true);
    expect(isPublicEngineShape(publicVelocity)).toBe(true);
    expect(isEngineShape(publicVelocity)).toBe(false);
    expect(isPublicEngineShape(sharedVelocity)).toBe(false);
    expect(isEngineShape(requiredRulesSkipped)).toBe(false);
    expect(isPublicEngineShape({ ...publicVelocity, status: "FALLBACK_USED" })).toBe(false);
    expect(isPublicEngineShape({ ...publicVelocity, reasonCodes: ["VELOCITY_FEATURES_UNAVAILABLE"] })).toBe(false);

    const internalFallbackSignal = {
      engineId: "velocity.primary",
      engineType: "VELOCITY",
      engineStatus: "FALLBACK_USED",
      signalCategory: "OPERATIONAL_SIGNAL",
      riskLevel: null,
      scoreBucket: "UNAVAILABLE",
      reasonCode: "VELOCITY_FEATURES_UNAVAILABLE"
    };
    expect(isDiagnosticSignalShape(internalFallbackSignal)).toBe(true);
    expect(isPublicDiagnosticSignalShape(internalFallbackSignal)).toBe(false);
  });

  it("validates dedicated internal statuses and omitted risk separately from embedded public wire data", () => {
    const skippedVelocity = {
      engineId: "velocity.primary",
      engineType: "VELOCITY",
      status: "SKIPPED",
      scoreBucket: "UNAVAILABLE",
      reasonCodes: []
    };
    const fallbackMl = {
      engineId: "ml.python.primary",
      engineType: "ML_MODEL",
      status: "FALLBACK_USED",
      scoreBucket: "UNAVAILABLE",
      reasonCodes: ["ML_MODEL_UNAVAILABLE"]
    };

    expect(isDedicatedEngineShape(skippedVelocity)).toBe(true);
    expect(isPublicEngineShape({ ...skippedVelocity, status: "NOT_APPLICABLE", riskLevel: null })).toBe(true);
    expect(isDedicatedEngineShape({ ...skippedVelocity, status: "NOT_APPLICABLE" })).toBe(false);
    expect(isDedicatedEngineShape({ ...skippedVelocity, riskLevel: null })).toBe(false);
    expect(isDedicatedEngineShape({ ...skippedVelocity, riskLevel: undefined })).toBe(false);
    expect(isDedicatedEngineShape({ ...fallbackMl, riskLevel: null })).toBe(false);
    expect(isDedicatedEngineShape({ ...fallbackMl, riskLevel: "HIGH" })).toBe(false);
    expect(isDedicatedEngineShape({ ...fallbackMl, reasonCodes: ["HIGH_VELOCITY"] })).toBe(false);
    expect(isDedicatedEngineShape({
      ...fallbackMl,
      status: "AVAILABLE",
      riskLevel: "HIGH",
      scoreBucket: "HIGH"
    })).toBe(false);

    const fallbackSignal = {
      engineId: "ml.python.primary",
      engineType: "ML_MODEL",
      engineStatus: "FALLBACK_USED",
      signalCategory: "OPERATIONAL_SIGNAL",
      scoreBucket: "UNAVAILABLE",
      reasonCode: "ML_MODEL_UNAVAILABLE"
    };
    expect(isDedicatedDiagnosticSignalShape(fallbackSignal)).toBe(true);
    expect(isPublicDiagnosticSignalShape({ ...fallbackSignal, engineStatus: "DEGRADED", riskLevel: null })).toBe(true);
    expect(isDedicatedDiagnosticSignalShape({ ...fallbackSignal, engineStatus: "NOT_APPLICABLE" })).toBe(false);
    expect(isDedicatedDiagnosticSignalShape({ ...fallbackSignal, riskLevel: null })).toBe(false);
    expect(isDedicatedDiagnosticSignalShape({ ...fallbackSignal, riskLevel: "LOW" })).toBe(false);
  });

  it("proves a pristine Java dedicated skipped slot is valid before one-field pollution is rejected", () => {
    const baseline = dedicatedEngineIntelligenceFixture("txn-dedicated-control");
    const velocity = baseline.engines[2];

    expect(isDedicatedEngineShape(velocity)).toBe(true);
    expect(isDedicatedEngineShape({ ...velocity, reasonCodes: ["VELOCITY_FEATURES_UNAVAILABLE"] })).toBe(false);
  });

  it("rejects every shared public boundary mutation through the response shape validator", () => {
    const corpus = readSharedEngineIntelligenceFixture<{
      baseFixture: string;
      expectedCaseCount: number;
      cases: SharedMutationCase[];
    }>("engine_intelligence_public_boundary_cases.json");
    expect(corpus.cases).toHaveLength(corpus.expectedCaseCount);
    const pristine = embeddedEngineIntelligenceFixture(corpus.baseFixture);
    expect(isEngineIntelligenceResponseShape(pristine)).toBe(true);
    expect(pristine.status).toBe("DEGRADED");
    expect(pristine.engines.map(({ engineId }) => engineId)).toEqual([
      "rules.primary", "ml.python.primary", "velocity.primary", "device.primary", "merchant.primary", "graph.primary"
    ]);

    let rejected = 0;
    for (const mutationCase of corpus.cases) {
      const response = publicEngineIntelligenceMutation(mutationCase);
      expect(isEngineIntelligenceResponseShape(response), mutationCase.caseId).toBe(false);
      rejected++;
    }
    expect(rejected).toBe(corpus.expectedCaseCount);
    expect(rejected).toBeGreaterThan(0);
  });

  it.each(sharedSemanticMatrixCases())("accepts shared semantic matrix case $caseId", (semanticCase) => {
    expect(isEngineIntelligenceResponseShape(semanticMatrixResponse(semanticCase))).toBe(true);
  });

  it.each(sharedSemanticMatrixCases())("rejects comparison drift in shared semantic matrix case $caseId", (semanticCase) => {
    const value = JSON.parse(JSON.stringify(semanticMatrixResponse(semanticCase)));
    value.comparison.agreementStatus = semanticCase.invalidAgreementStatus;

    expect(isEngineIntelligenceResponseShape(value)).toBe(false);
  });

  it("matches the shared Merchant and Graph candidate coherence matrix", () => {
    const matrix = sharedFixture("engine_intelligence_candidate_coherence_matrix.json");
    expect(matrix.validCases).toHaveLength(matrix.expectedValidCaseCount);
    expect(matrix.invalidCases).toHaveLength(matrix.expectedInvalidCaseCount);

    let accepted = 0;
    for (const candidateCase of matrix.validCases) {
      expect(isEngineIntelligenceResponseShape(candidateCoherenceResponse(candidateCase, matrix)), candidateCase.caseId)
        .toBe(true);
      accepted++;
    }
    expect(accepted).toBe(15);

    let rejected = 0;
    for (const candidateCase of matrix.invalidCases) {
      expect(isEngineIntelligenceResponseShape(candidateCoherenceResponse(candidateCase, matrix)), candidateCase.caseId)
        .toBe(false);
      rejected++;
    }
    expect(rejected).toBe(25);
  });

  it("rejects a diagnostic signal that refers to an engine absent from the shared matrix case", () => {
    const semanticCase = sharedSemanticMatrixCases()
      .find((candidate) => candidate.engineIntelligence.diagnosticSignals.length > 0);
    const value = JSON.parse(JSON.stringify(semanticMatrixResponse(semanticCase)));
    value.diagnosticSignals[0].engineId = "velocity.primary";
    value.diagnosticSignals[0].engineType = "VELOCITY";
    value.diagnosticSignals[0].reasonCode = "ORCHESTRATOR_ENGINE_TIMEOUT";

    expect(isEngineIntelligenceResponseShape(value)).toBe(false);
  });

  it("accepts the canonical six-engine response with operational Device Risk and Rules-vs-ML comparison", () => {
    const value = canonicalSixEngineResponse();

    expect(isEngineIntelligenceResponseShape(value)).toBe(true);
    expect(value.engines.map((engine) => engine.engineId)).toEqual([
      ...ENGINE_ORDER
    ]);
  });

  it("rejects a response when a required optional-engine slot is missing", () => {
    const value = canonicalSixEngineResponse();
    value.engines.splice(2, 1);
    value.diagnosticSignals = value.diagnosticSignals.filter((signal) => signal.engineId !== "velocity.primary");

    expect(isEngineIntelligenceResponseShape(value)).toBe(false);
  });

  it("rejects legacy nested contract version selectors", () => {
    const canonical = apiResponseFromSharedFixture(
      sharedFixture("engine_intelligence_canonical_six_engine_golden.json")
    );
    canonical.contractVersion = 3;

    expect(isEngineIntelligenceResponseShape(canonical)).toBe(false);
  });

  it.each([
    ["calibrated risk level", (response) => { response.engines[4].riskLevel = "HIGH"; }],
    ["calibrated score bucket", (response) => { response.engines[4].scoreBucket = "LOW"; }],
    ["available status", (response) => { response.engines[4].status = "AVAILABLE"; }],
    ["foreign reason", (response) => { response.engines[4].reasonCodes = ["HIGH_VELOCITY"]; }],
    ["inconsistent informative reason", (response) => { response.engines[4].reasonCodes = ["MERCHANT_FIRST_OBSERVED_IN_WINDOW"]; response.engines[4].status = "UNAVAILABLE"; }]
  ])("rejects Merchant diagnostic candidate with %s", (_name, mutate) => {
    const response = apiResponseFromSharedFixture(sharedFixture("engine_intelligence_candidate_diagnostics_golden.json"));
    mutate(response);

    expect(isEngineIntelligenceResponseShape(response)).toBe(false);
  });

  it.each([
    ["calibrated risk level", (response) => { response.diagnosticSignals[0].riskLevel = "HIGH"; }],
    ["operational signal category", (response) => { response.diagnosticSignals[0].signalCategory = "OPERATIONAL_SIGNAL"; }],
    ["fraud signal category", (response) => { response.diagnosticSignals[0].signalCategory = "FRAUD_SIGNAL"; }]
  ])("rejects candidate diagnostic with %s", (_name, mutate) => {
    const response = apiResponseFromSharedFixture(sharedFixture("engine_intelligence_candidate_diagnostics_golden.json"));
    mutate(response);

    expect(isEngineIntelligenceResponseShape(response)).toBe(false);
  });

  it.each(reasonCodeOwnershipFixture().deviceOwnedReasonCodes)(
    "rejects Device Risk reason %s in every non-Device engine result",
    (reasonCode) => {
      for (const engineId of ENGINE_ORDER.filter((id) => id !== "device.primary")) {
        const value = canonicalSixEngineResponse();
        engine(value, engineId).reasonCodes = [reasonCode];

        expect(isEngineIntelligenceResponseShape(value)).toBe(false);
      }
    }
  );

  it.each(reasonCodeOwnershipFixture().deviceOwnedReasonCodes)(
    "rejects Device Risk reason %s in every non-Device diagnostic signal",
    (reasonCode) => {
      for (const engineId of ENGINE_ORDER.filter((id) => id !== "device.primary")) {
        const value = canonicalSixEngineResponse();
        const sourceEngine = engine(value, engineId);
        sourceEngine.reasonCodes = [reasonCode];
        value.diagnosticSignals = [diagnosticSignal(sourceEngine, reasonCode)];

        expect(isEngineIntelligenceResponseShape(value)).toBe(false);
      }
    }
  );

  it.each(reasonCodeOwnershipFixture().deviceOwnedReasonCodes)(
    "accepts Device Risk reason %s only on device.primary",
    (reasonCode) => {
      const value = canonicalSixEngineResponse();
      const device = engine(value, "device.primary");
      device.reasonCodes = [reasonCode];
      value.diagnosticSignals = [diagnosticSignal(device, reasonCode)];

      expect(isEngineIntelligenceResponseShape(value)).toBe(true);
    }
  );

  it.each(reasonCodeOwnershipFixture().sharedOrchestratorReasonCodes)(
    "preserves shared orchestrator reason %s on every canonical engine",
    (reasonCode) => {
      for (const engineId of ENGINE_ORDER.slice(0, 4)) {
        const value = canonicalSixEngineResponse();
        const sourceEngine = engine(value, engineId);
        Object.assign(sourceEngine, engineWithReasonCode(engineId, reasonCode));
        sourceEngine.reasonCodes = [reasonCode];
        value.diagnosticSignals = [diagnosticSignal(sourceEngine, reasonCode)];

        expect(isEngineIntelligenceResponseShape(value)).toBe(true);
      }
    }
  );

  it("accepts bounded non-sensitive per-signal Device Risk reason codes", () => {
    const value = canonicalSixEngineResponse();
    const reasonCodes = [
      "DEVICE_NOVELTY_NOT_SEEN_IN_WINDOW",
      "DEVICE_SWITCH_OBSERVED",
      "DEVICE_SHARED_DEVICE_UNSUPPORTED_SOURCE",
      "DEVICE_COUNTRY_MISMATCH_UNSUPPORTED_SOURCE",
      "DEVICE_PROXY_OR_VPN_UNSUPPORTED_SOURCE"
    ];
    value.engines[3].reasonCodes = reasonCodes;
    value.diagnosticSignals = reasonCodes.map((reasonCode) => ({
      engineId: "device.primary",
      engineType: "DEVICE_RISK",
      engineStatus: "DEGRADED",
      signalCategory: "OPERATIONAL_SIGNAL",
      riskLevel: null,
      scoreBucket: "UNAVAILABLE",
      reasonCode
    }));

    expect(isEngineIntelligenceResponseShape(value)).toBe(true);
  });

  it("requires all six identities in canonical order", () => {
    expect(hasRequiredRulesMlEngineSet(ENGINE_ORDER.map((engineId) => ({ engineId })))).toBe(true);
    expect(hasRequiredRulesMlEngineSet([{ engineId: "rules.primary" }, { engineId: "ml.python.primary" }])).toBe(false);
  });

  it.each([
    ["available Device Risk", (value) => { value.engines[3] = deviceEngine({ status: "AVAILABLE", riskLevel: "HIGH", scoreBucket: "HIGH" }); }],
    ["unknown Device Risk reason", (value) => { value.engines[3] = deviceEngine({ reasonCodes: ["device-id:customer-123"] }); }],
    ["legacy nested contract version", (value) => { value.contractVersion = 1; }]
  ])("rejects %s", (_name, mutate) => {
    const value = canonicalSixEngineResponse();
    mutate(value);

    expect(isEngineIntelligenceResponseShape(value)).toBe(false);
  });

  it("accepts full-path public API composition fixture", () => {
    expect(isEngineIntelligenceResponseShape(
      publicApiFixture("engine-intelligence-full-path-composition-response.json")
    )).toBe(true);
  });

  it.each(sharedInvalidEngineIntelligenceCases())("rejects shared invalid semantic case $caseId", ({ engineIntelligence }) => {
    expect(isValidEngineIntelligence(engineIntelligence)).toBe(false);
  });

  it.each(sharedInvalidEngineIntelligenceResponseCases())("rejects shared invalid response status case $caseId", ({ engineIntelligenceResponse }) => {
    expect(isEngineIntelligenceResponseShape(engineIntelligenceResponse)).toBe(false);
  });

  it.each(timestampCases())("applies shared timestamp matrix $caseId", ({ value, valid }) => {
    expect(isCanonicalUtcTimestamp(value)).toBe(valid);
  });

  it.each(engineIntelligenceTimestampCases())("applies the canonical EI generatedAt matrix $caseId", ({ value, valid }) => {
    expect(isCanonicalEngineIntelligenceTimestamp(value)).toBe(valid);
    const response = publicApiFixture("engine-intelligence-full-path-composition-response.json");
    response.generatedAt = value;
    expect(isEngineIntelligenceResponseShape(response)).toBe(valid);
  });

  it.each(stringBoundaryCases())("applies shared bounded-string matrix $caseId", ({ value, maxLength, valid }) => {
    expect(safeString(value, maxLength)).toBe(valid);
  });

  it.each(modelIdentityCases())("applies shared ML model identity syntax matrix $caseId", ({ field, value, validSyntax }) => {
    const fixture = publicApiFixture("ml-model-identity-cases.json");
    const identity = { ...fixture.canonicalIdentity, [field]: value };

    expect(isModelIdentityShape(identity)).toBe(validSyntax);
  });

  it("accepts an available ML engine with complete canonical model identity", () => {
    expect(isEngineShape({
      ...availableEngine("ml.python.primary", "ML_MODEL"),
      modelIdentity: canonicalModelIdentity()
    })).toBe(true);
  });

  it("rejects a current available ML engine without model identity", () => {
    expect(isEngineShape(availableEngine("ml.python.primary", "ML_MODEL"))).toBe(false);
  });

  it("accepts a timeout ML engine when model identity is absent", () => {
    expect(isEngineShape(operationalMlEngine("TIMEOUT"))).toBe(true);
  });

  it.each(["UNAVAILABLE", "DEGRADED", "TIMEOUT"])(
    "rejects model identity on a %s ML engine",
    (status) => {
      expect(isEngineShape({
        ...operationalMlEngine(status),
        modelIdentity: canonicalModelIdentity()
      })).toBe(false);
    }
  );

  it.each([
    ["rules.primary", "RULES"],
    ["velocity.primary", "VELOCITY"]
  ])("rejects model identity on the %s engine", (engineId, engineType) => {
    expect(isEngineShape({
      ...availableEngine(engineId, engineType),
      modelIdentity: canonicalModelIdentity()
    })).toBe(false);
  });

  it.each(modelIdentityCases().filter(({ validSyntax }) => !validSyntax))(
    "rejects noncanonical model identity in an engine for $caseId",
    ({ field, value }) => {
      expect(isEngineShape({
        ...availableEngine("ml.python.primary", "ML_MODEL"),
        modelIdentity: { ...canonicalModelIdentity(), [field]: value }
      })).toBe(false);
    }
  );

  it("rejects extra field at every nested public DTO", () => {
    const fixture = sharedFixture("engine_intelligence_candidate_diagnostics_golden.json");

    expect(isComparisonShape({ ...fixture.comparison, extra: "x" })).toBe(false);
    expect(isEngineShape({ ...fixture.engines[0], extra: "x" })).toBe(false);
    expect(isDiagnosticSignalShape({ ...fixture.diagnosticSignals[0], extra: "x" })).toBe(false);
    expect(isWarningShape({ warningCode: "ENGINE_RESULT_LIMIT_APPLIED", count: 1, extra: "x" })).toBe(false);
  });
});

function isValidEngineIntelligence(value) {
  const apiValue = apiResponseFromSharedFixture(value);
  return isEngineIntelligenceResponseShape({
    status: "AVAILABLE",
    ...apiValue
  });
}

function sharedInvalidEngineIntelligenceCases() {
  return sharedFixture("invalid_semantic_cases.json").cases
    .filter((semanticCase) => semanticCase.category === "engine-intelligence");
}

function sharedSemanticMatrixCases() {
  return sharedFixture("engine_intelligence_semantic_matrix.json").cases;
}

function semanticMatrixResponse(semanticCase) {
  const response = apiResponseFromSharedFixture(semanticCase.engineIntelligence);
  return {
    status: semanticCase.responseStatus,
    ...response
  };
}

function candidateCoherenceResponse(candidateCase, matrix) {
  const response = apiResponseFromSharedFixture(sharedFixture(matrix.baseFixture));
  const candidate = engine(response, candidateCase.engineId);
  candidate.status = candidateCase.status === "SKIPPED" ? "NOT_APPLICABLE" : candidateCase.status;
  candidate.reasonCodes = [...candidateCase.reasonCodes];
  Object.assign(candidate, candidateCase.engineOverrides ?? {});

  response.diagnosticSignals = response.diagnosticSignals.filter((signal) => signal.engineId !== candidateCase.engineId);
  const signalOverrides = candidateCase.signalOverrides ?? {};
  for (const reasonCode of candidateCase.diagnosticReasonCodes) {
    response.diagnosticSignals.push({
      engineId: candidateCase.engineId,
      engineType: candidate.engineType,
      engineStatus: signalOverrides.engineStatus
        ?? (candidateCase.status === "SKIPPED" ? "NOT_APPLICABLE" : candidateCase.status),
      signalCategory: signalOverrides.signalCategory ?? "DIAGNOSTIC_SIGNAL",
      riskLevel: signalOverrides.riskLevel ?? null,
      scoreBucket: signalOverrides.scoreBucket ?? "UNAVAILABLE",
      reasonCode
    });
  }
  response.status = deriveEngineIntelligenceResponseStatus(response.engines, response.warnings);
  return response;
}

function sharedInvalidEngineIntelligenceResponseCases() {
  return sharedFixture("invalid_semantic_cases.json").cases
    .filter((semanticCase) => semanticCase.category === "engine-intelligence-response");
}

function sharedFixture(name) {
  return JSON.parse(readFileSync(resolve(
    process.cwd(),
    "../common-events/src/test/resources/fixtures/engine-intelligence",
    name
  ), "utf8"));
}

function apiResponseFromSharedFixture(summary) {
  const response = JSON.parse(JSON.stringify(summary));
  for (const engine of response.engines) {
    if (engine.status === "SKIPPED") engine.status = "NOT_APPLICABLE";
  }
  for (const engine of response.engines) {
    if (engine.status === "NOT_APPLICABLE") engine.reasonCodes = [];
  }
  response.status = deriveEngineIntelligenceResponseStatus(response.engines, response.warnings);
  return response;
}

function timestampCases() {
  return publicApiFixture("canonical-utc-timestamp-cases.json").cases;
}

function engineIntelligenceTimestampCases() {
  return publicApiFixture("engine-intelligence-generated-at-cases.json").cases;
}

function stringBoundaryCases() {
  return publicApiFixture("public-string-boundary-cases.json").cases;
}

function modelIdentityCases() {
  return publicApiFixture("ml-model-identity-cases.json").cases;
}

function reasonCodeOwnershipFixture() {
  return sharedFixture("engine_reason_code_ownership_contract.json");
}

function allowedReasonCodesByEngine(ownership) {
  const shared = [...ownership.nonDeviceSharedReasonCodes, ...ownership.sharedOrchestratorReasonCodes];
  const rulesMlShared = ownership.rulesMlSharedReasonCodes;
  const mlVelocityShared = ownership.mlVelocitySharedReasonCodes;
  return {
    "rules.primary": [...shared, ...rulesMlShared, ...ownership.rulesOwnedReasonCodes],
    "ml.python.primary": [...shared, ...rulesMlShared, ...mlVelocityShared, ...ownership.mlOwnedReasonCodes],
    "velocity.primary": [...shared, ...mlVelocityShared, ...ownership.velocityOwnedReasonCodes],
    "device.primary": [...ownership.deviceOwnedReasonCodes, ...ownership.sharedOrchestratorReasonCodes],
    ...Object.fromEntries(Object.entries(ownership.candidateReasonCodes))
  };
}

function canonicalModelIdentity() {
  return publicApiFixture("ml-model-identity-cases.json").canonicalIdentity;
}

function availableEngine(engineId, engineType) {
  const reasonCode = engineId === "rules.primary"
    ? "HIGH_VELOCITY"
    : engineId === "velocity.primary" ? "TRANSACTION_VELOCITY" : "MODEL_HIGH_RISK";
  return {
    engineId,
    engineType,
    status: "AVAILABLE",
    riskLevel: "HIGH",
    scoreBucket: "HIGH",
    reasonCodes: [reasonCode]
  };
}

function operationalMlEngine(status) {
  return {
    engineId: "ml.python.primary",
    engineType: "ML_MODEL",
    status,
    riskLevel: null,
    scoreBucket: "UNAVAILABLE",
    reasonCodes: ["ML_MODEL_UNAVAILABLE"]
  };
}

function canonicalSixEngineResponse() {
  const engines = [
    availableEngine("rules.primary", "RULES"),
    { ...availableEngine("ml.python.primary", "ML_MODEL"), modelIdentity: canonicalModelIdentity() },
    { ...availableEngine("velocity.primary", "VELOCITY"), status: "NOT_APPLICABLE", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: [] },
    deviceEngine(),
    { engineId: "merchant.primary", engineType: "MERCHANT_RISK", status: "NOT_APPLICABLE", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: [] },
    { engineId: "graph.primary", engineType: "GRAPH_RISK", status: "NOT_APPLICABLE", riskLevel: null, scoreBucket: "UNAVAILABLE", reasonCodes: [] }
  ];
  return {
    status: "DEGRADED",
    generatedAt: "2026-06-02T10:00:00Z",
    comparison: {
      comparisonType: "RULES_VS_ML",
      comparedEngineIds: ["rules.primary", "ml.python.primary"],
      agreementStatus: "AGREEMENT",
      riskMismatchStatus: "SAME_RISK_LEVEL",
      scoreDeltaBucket: "NONE"
    },
    engines,
    diagnosticSignals: [{
      engineId: "device.primary",
      engineType: "DEVICE_RISK",
      engineStatus: "DEGRADED",
      signalCategory: "OPERATIONAL_SIGNAL",
      riskLevel: null,
      scoreBucket: "UNAVAILABLE",
      reasonCode: "DEVICE_SCORE_NOT_CALIBRATED"
    }],
    warnings: []
  };
}

function deviceEngine(overrides = {}) {
  return {
    engineId: "device.primary",
    engineType: "DEVICE_RISK",
    status: "DEGRADED",
    riskLevel: null,
    scoreBucket: "UNAVAILABLE",
    reasonCodes: ["DEVICE_SCORE_NOT_CALIBRATED"],
    ...overrides
  };
}

function engine(value, engineId) {
  return value.engines.find((candidate) => candidate.engineId === engineId);
}

function diagnosticSignal(sourceEngine, reasonCode) {
  const available = sourceEngine.status === "AVAILABLE";
  return {
    engineId: sourceEngine.engineId,
    engineType: sourceEngine.engineType,
    engineStatus: sourceEngine.status,
    signalCategory: available ? "FRAUD_SIGNAL" : "OPERATIONAL_SIGNAL",
    riskLevel: available ? sourceEngine.riskLevel : null,
    scoreBucket: available ? sourceEngine.scoreBucket : "UNAVAILABLE",
    reasonCode
  };
}

function engineWithReasonCode(engineId, reasonCode) {
  const value = canonicalSixEngineResponse();
  const sourceEngine = structuredClone(engine(value, engineId));
  if (engineId === "device.primary") {
    sourceEngine.status = "DEGRADED";
    sourceEngine.riskLevel = null;
    sourceEngine.scoreBucket = "UNAVAILABLE";
    delete sourceEngine.modelIdentity;
  } else {
    sourceEngine.status = "AVAILABLE";
    sourceEngine.riskLevel = "HIGH";
    sourceEngine.scoreBucket = "HIGH";
    if (engineId === "ml.python.primary") {
      sourceEngine.modelIdentity = canonicalModelIdentity();
    } else {
      delete sourceEngine.modelIdentity;
    }
  }
  sourceEngine.reasonCodes = [reasonCode];
  return sourceEngine;
}

function publicApiFixture(name) {
  return JSON.parse(readFileSync(resolve(process.cwd(), "../contract-fixtures/public-api", name), "utf8"));
}
