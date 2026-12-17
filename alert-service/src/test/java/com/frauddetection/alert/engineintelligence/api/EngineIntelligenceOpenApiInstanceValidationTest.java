package com.frauddetection.alert.engineintelligence.api;

import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.api.EngineIntelligenceComparisonResponse;
import com.frauddetection.alert.api.EngineIntelligenceDiagnosticSignalResponse;
import com.frauddetection.alert.api.EngineIntelligenceEngineResponse;
import com.frauddetection.alert.api.EngineIntelligenceEngineStatusResponse;
import com.frauddetection.alert.api.EngineIntelligenceResponse;
import com.frauddetection.alert.api.EngineIntelligenceResponseStatus;
import com.frauddetection.alert.api.MoneyResponse;
import com.frauddetection.alert.api.ScoredMerchantInfoResponse;
import com.frauddetection.alert.api.ScoredTransactionDetailResponse;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceDiagnosticSignalProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceEngineProjection;
import com.frauddetection.alert.engineintelligence.EngineIntelligenceProjection;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.recommendation.AnalystRecommendation;
import com.frauddetection.common.events.recommendation.AnalystRecommendationConfidence;
import com.frauddetection.common.events.recommendation.AnalystRecommendationNonDecisioning;
import com.frauddetection.common.events.recommendation.AnalystRecommendationResult;
import com.frauddetection.common.events.recommendation.AnalystRecommendationSource;
import com.frauddetection.common.events.recommendation.AnalystRecommendationStatus;
import com.networknt.schema.Error;
import com.networknt.schema.InputFormat;
import com.networknt.schema.Schema;
import com.networknt.schema.SchemaRegistry;
import com.networknt.schema.SpecificationVersion;
import org.junit.jupiter.api.Test;
import org.yaml.snakeyaml.Yaml;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.ObjectMapper;
import tools.jackson.databind.json.JsonMapper;

import java.math.BigDecimal;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class EngineIntelligenceOpenApiInstanceValidationTest {

    private final ObjectMapper objectMapper = JsonMapper.builder().findAndAddModules().build();
    private final OpenApiInstanceValidator validator = new OpenApiInstanceValidator(schemas(), objectMapper);

    @Test
    void instanceValidationAcceptsCanonicalValidResponse() {
        assertValid("EngineIntelligenceResponse", canonicalResponse());
    }

    @Test
    void instanceValidationAcceptsIncompleteProjectionAsUnavailableAfterMapping() {
        EngineIntelligenceProjection incompleteProjection = new EngineIntelligenceProjection(
                "txn-incomplete",
                new ScoringOccurrenceOwnership(
                        "event-incomplete",
                        Instant.parse("2026-06-18T10:00:01Z"),
                        "a".repeat(64)
                ),
                EngineIntelligenceSummary.CONTRACT_VERSION,
                Instant.parse("2026-06-18T10:00:02Z"),
                null,
                null,
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE,
                List.of(new EngineIntelligenceEngineProjection(
                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        FraudEngineType.RULES,
                        FraudEngineStatus.AVAILABLE,
                        RiskLevel.LOW,
                        EngineIntelligenceScoreBucket.LOW,
                        List.of("HIGH_VELOCITY")
                )),
                List.of(),
                List.of(),
                Instant.parse("2026-06-18T10:00:03Z"),
                Instant.parse("2026-06-18T10:00:04Z")
        );

        EngineIntelligenceResponse response;
        try {
            response = new EngineIntelligenceResponseMapper()
                    .toResponse(new EngineIntelligenceReadModelMapper().map(incompleteProjection));
        } catch (EngineIntelligenceProjectionReadUnavailableException exception) {
            response = new EngineIntelligenceResponseMapper().unavailable();
        }

        assertValid("EngineIntelligenceResponse", response);
        assertThat(response.status()).isEqualTo(EngineIntelligenceResponseStatus.UNAVAILABLE);
        assertThat(response.comparison()).isNull();
    }

    @Test
    void instanceValidationAcceptsThreeEngineResponse() {
        assertValid("EngineIntelligenceResponse", threeEngineResponse());
    }

    @Test
    void instanceValidationAcceptsCurrentFourEngineDeviceResponse() {
        assertValid("EngineIntelligenceResponse", v2DeviceResponse());
    }

    @Test
    void instanceValidationAcceptsExpandedCandidateDiagnosticsWithoutCalibratedValues() {
        assertValid("EngineIntelligenceResponse", v3CandidateResponse());
    }

    @Test
    void instanceValidationAcceptsActualReadModelShapeForBothSupportedVersions() {
        assertValid("EngineIntelligenceReadModel", v2ReadModel());
        assertValid("EngineIntelligenceReadModel", v3ReadModel());
        assertInvalid("EngineIntelligenceReadModel", mutate(v3ReadModel(), instance -> instance.put("contractVersion", 2)));
        assertInvalid("EngineIntelligenceReadModel", mutate(v3ReadModel(), instance ->
                engines(instance).get(4).put("riskLevel", "LOW")));
        assertInvalid("EngineIntelligenceReadModel", mutate(v3ReadModel(), instance ->
                engines(instance).get(4).put("riskLevel", null)));
        assertInvalid("EngineIntelligenceReadModel", mutate(v3ReadModel(), instance ->
                engines(instance).get(5).put("modelIdentity", Map.of(
                        "modelName", "forbidden-model",
                        "modelVersion", "forbidden-version",
                        "featureContractVersion", "forbidden-contract"))));
        assertInvalid("EngineIntelligenceReadModel", mutate(v3ReadModel(), instance ->
                map(list(instance.get("diagnosticSignals")).getFirst()).put("riskLevel", null)));
    }

    @Test
    void instanceValidationAcceptsFullPathCompositionFixture() throws Exception {
        assertValid("EngineIntelligenceResponse", publicApiFixtureMap("engine-intelligence-full-path-composition-response.json"));
    }

    @Test
    void instanceValidationAcceptsDegradedAbsentAndUnavailableResponses() {
        assertValid("EngineIntelligenceResponse", degradedResponse());
        assertValid("EngineIntelligenceResponse", EngineIntelligenceResponse.absent());
        assertValid("EngineIntelligenceResponse", EngineIntelligenceResponse.unavailable());
    }

    @Test
    void instanceValidationAcceptsValidAnalystRecommendation() {
        assertValid("AnalystRecommendationResult", analystRecommendation());
    }

    @Test
    void instanceValidationAcceptsScoredTransactionDetailResponse() {
        assertValid("ScoredTransactionDetailResponse", scoredTransactionDetail(canonicalResponse()));
    }

    @Test
    void instanceValidationRejectsNegativeInstances() {
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.put("extra", "x")));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.put("contractVersion", 1)));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.remove("status")));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.put("generatedAt", "2026-06-11T10:15:30+00:00")));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> engine(instance, 0).put("reasonCodes", List.of("A".repeat(129)))));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> comparison(instance).put("comparedEngineIds", List.of("ml.python.primary", "rules.primary"))));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> engine(instance, 0).put("riskLevel", null)));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> engine(instance, 0).put("status", null)));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.put("engines", List.of(engine(instance, 0)))));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> engine(instance, 1).remove("modelIdentity")));
        assertInvalid("EngineIntelligenceResponse", mutate(EngineIntelligenceResponse.unavailable(), instance -> instance.put("generatedAt", "2026-06-18T10:00:02Z")));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> engine(instance, 0).put("engineId", "unknown.primary")));
        assertInvalid("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> comparison(instance).put("scoreDeltaBucket", "SMALL")));
        assertInvalid("EngineIntelligenceResponse", mutate(threeEngineResponse(), instance -> engines(instance).add(engineMap(
                "velocity.primary",
                "VELOCITY",
                "AVAILABLE",
                "HIGH",
                "HIGH",
                List.of("RAPID_TRANSFER_BURST_SIGNAL")
        ))));
        assertInvalid("EngineIntelligenceResponse", mutate(v3CandidateResponse(), instance -> instance.put("contractVersion", 2)));
        assertInvalid("EngineIntelligenceResponse", mutate(v3CandidateResponse(), instance ->
                engines(instance).get(4).put("riskLevel", "LOW")));
        assertInvalid("EngineIntelligenceResponse", mutate(v3CandidateResponse(), instance ->
                engines(instance).get(5).put("scoreBucket", "LOW")));
        assertInvalid("EngineIntelligenceResponse", mutate(v3CandidateResponse(), instance ->
                map(list(instance.get("diagnosticSignals")).getFirst()).put("signalCategory", "FRAUD_SIGNAL")));
        assertInvalid("EngineIntelligenceResponse", mutate(v3CandidateResponse(), instance ->
                engines(instance).get(4).put("reasonCodes", List.of("GRAPH_OWNER_CONFLICT"))));
    }

    @Test
    void instanceValidationRejectsSharedInvalidResponseStatusCases() throws Exception {
        for (Map<String, Object> semanticCase : sharedEngineIntelligenceFixture("invalid_semantic_cases.json")) {
            if (!"engine-intelligence-response".equals(semanticCase.get("category"))) {
                continue;
            }

            assertThat(validate("EngineIntelligenceResponse", semanticCase.get("engineIntelligenceResponse")))
                    .as(semanticCase.get("caseId").toString())
                    .isNotEmpty();
        }
    }

    @Test
    void instanceValidationUsesSharedTimestampMatrix() throws Exception {
        for (Map<String, Object> timestampCase : publicApiFixture("canonical-utc-timestamp-cases.json")) {
            String caseId = timestampCase.get("caseId").toString();
            boolean valid = Boolean.TRUE.equals(timestampCase.get("valid"));
            Object value = timestampCase.get("value");
            List<String> errors = validate("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> instance.put("generatedAt", value)));

            assertThat(errors.isEmpty())
                    .as(caseId)
                    .isEqualTo(valid);
        }
    }

    @Test
    void instanceValidationUsesSharedBoundedStringMatrix() throws Exception {
        for (Map<String, Object> stringCase : publicApiFixture("public-string-boundary-cases.json")) {
            if (!Integer.valueOf(128).equals(stringCase.get("maxLength"))) {
                continue;
            }
            String caseId = stringCase.get("caseId").toString();
            boolean valid = Boolean.TRUE.equals(stringCase.get("valid"));
            Object value = stringCase.get("value");
            List<String> errors = validate("EngineIntelligenceResponse", mutate(canonicalResponse(), instance -> {
                engine(instance, 0).put("reasonCodes", List.of(value));
                instance.put("diagnosticSignals", List.of());
            }));

            assertThat(errors.isEmpty())
                    .as(caseId)
                    .isEqualTo(valid);
        }
    }

    @Test
    void instanceValidationUsesSharedMlModelIdentitySyntaxMatrix() throws Exception {
        Map<String, Object> fixture = publicApiFixtureMap("ml-model-identity-cases.json");
        Map<String, Object> canonicalIdentity = map(fixture.get("canonicalIdentity"));
        List<Map<String, Object>> identityCases = list(fixture.get("cases"));
        for (Map<String, Object> identityCase : identityCases) {
            Map<String, Object> identity = new LinkedHashMap<>(canonicalIdentity);
            identity.put(identityCase.get("field").toString(), identityCase.get("value"));
            List<String> errors = validate("EngineIntelligenceResponse", mutate(canonicalResponse(), instance ->
                    engine(instance, 1).put("modelIdentity", identity)
            ));

            assertThat(errors.isEmpty())
                    .as(identityCase.get("caseId").toString())
                    .isEqualTo(Boolean.TRUE.equals(identityCase.get("validSyntax")));
        }
    }

    private void assertValid(String schemaName, Object instance) {
        assertThat(validate(schemaName, instance)).isEmpty();
    }

    private void assertInvalid(String schemaName, Object instance) {
        assertThat(validate(schemaName, instance)).isNotEmpty();
    }

    private List<String> validate(String schemaName, Object instance) {
        List<String> errors = new ArrayList<>(validator.validate(schemaName, toMap(instance)));
        if (!errors.isEmpty()) {
            return errors;
        }
        if ("EngineIntelligenceResponse".equals(schemaName)) {
            errors.addAll(validateEngineIntelligenceSemantics(toMap(instance)));
        }
        if ("ScoredTransactionDetailResponse".equals(schemaName)) {
            Map<String, Object> detail = toMap(instance);
            errors.addAll(validateEngineIntelligenceSemantics(map(detail.get("engineIntelligence"))));
        }
        if ("EngineIntelligenceReadModel".equals(schemaName)) {
            errors.addAll(validateReadModelSemantics(toMap(instance)));
        }
        return errors;
    }

    private List<String> validateReadModelSemantics(Map<String, Object> instance) {
        List<String> errors = new ArrayList<>();
        if (!Boolean.TRUE.equals(instance.get("available"))) {
            return errors;
        }
        Object versionValue = instance.get("contractVersion");
        int version = versionValue instanceof Number number ? number.intValue() : 0;
        if (version != EngineIntelligenceSummary.CONTRACT_VERSION
                && version != FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION) {
            errors.add("read model contract version must be explicitly supported");
            return errors;
        }
        List<Map<String, Object>> readModelEngines = engines(instance);
        if (!Integer.valueOf(readModelEngines.size()).equals(instance.get("engineCount"))) {
            errors.add("read model engine count must match its rows");
        }
        FraudEngineIdentityContract.Definition versionDefinition = FraudEngineIdentityContract.definitionForVersion(version);
        Map<String, Map<String, Object>> enginesById = new LinkedHashMap<>();
        int previousOrder = -1;
        for (Map<String, Object> engine : readModelEngines) {
            String engineId = String.valueOf(engine.get("engineId"));
            int currentOrder = FraudEngineIdentityContract.orderOf(version, engineId);
            if (currentOrder == Integer.MAX_VALUE || currentOrder <= previousOrder
                    || enginesById.put(engineId, engine) != null) {
                errors.add("read model engine identities must use unique versioned canonical order");
            }
            previousOrder = currentOrder;
            if (("merchant.primary".equals(engineId) || "graph.primary".equals(engineId))
                    && ("AVAILABLE".equals(engine.get("status")) || engine.get("riskLevel") != null
                    || !"UNAVAILABLE".equals(engine.get("scoreBucket"))
                    || engine.get("modelIdentity") != null)) {
                errors.add("candidate read model rows must remain uncalibrated");
            }
        }
        if (readModelEngines.size() > versionDefinition.maxEngineCount()
                || !enginesById.keySet().containsAll(versionDefinition.requiredEngineIds())) {
            errors.add("read model rows must satisfy versioned engine membership and bounds");
        }
        List<Object> diagnosticSignals = list(instance.get("diagnosticSignals"));
        if (!Integer.valueOf(diagnosticSignals.size()).equals(instance.get("diagnosticSignalCount"))) {
            errors.add("read model diagnostic signal count must match its rows");
        }
        for (Object value : diagnosticSignals) {
            Map<String, Object> signal = map(value);
            String engineId = String.valueOf(signal.get("engineId"));
            if (("merchant.primary".equals(engineId) || "graph.primary".equals(engineId))
                    && (!"DIAGNOSTIC_SIGNAL".equals(signal.get("signalCategory"))
                    || "AVAILABLE".equals(signal.get("engineStatus"))
                    || signal.get("riskLevel") != null
                    || !"UNAVAILABLE".equals(signal.get("scoreBucket")))) {
                errors.add("candidate read model signals must remain diagnostic and uncalibrated");
            }
        }
        return errors;
    }

    private EngineIntelligenceResponse canonicalResponse() {
        return new EngineIntelligenceResponse(
                EngineIntelligenceResponseStatus.AVAILABLE,
                EngineIntelligenceSummary.CONTRACT_VERSION,
                Instant.parse("2026-06-18T10:00:02Z"),
                comparisonResponse(
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(
                        engineResponse(
                                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                                FraudEngineType.RULES,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE,
                                RiskLevel.CRITICAL,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        engineResponse(
                                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                                FraudEngineType.ML_MODEL,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE,
                                RiskLevel.LOW,
                                EngineIntelligenceScoreBucket.LOW,
                                List.of("LOW_MODEL_RISK")
                        )
                ),
                List.of(signalResponse(
                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        FraudEngineType.RULES,
                        EngineIntelligenceEngineStatusResponse.AVAILABLE,
                        EngineIntelligenceSignalCategory.FRAUD_SIGNAL,
                        RiskLevel.CRITICAL,
                        EngineIntelligenceScoreBucket.HIGH,
                        "HIGH_VELOCITY"
                )),
                List.of()
        );
    }

    private EngineIntelligenceResponse threeEngineResponse() {
        return new EngineIntelligenceResponse(
                EngineIntelligenceResponseStatus.AVAILABLE,
                EngineIntelligenceSummary.CONTRACT_VERSION,
                Instant.parse("2026-06-18T10:00:02Z"),
                comparisonResponse(
                        EngineIntelligenceAgreementStatus.AGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                        EngineIntelligenceScoreDeltaBucket.NONE
                ),
                List.of(
                        engineResponse("rules.primary", FraudEngineType.RULES, EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW, List.of("HIGH_VELOCITY")),
                        engineResponse("ml.python.primary", FraudEngineType.ML_MODEL, EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW, List.of("ML_MODEL_SIGNAL")),
                        engineResponse("velocity.primary", FraudEngineType.VELOCITY, EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, List.of("RAPID_PLN_20K_BURST"))
                ),
                List.of(signalResponse("velocity.primary", FraudEngineType.VELOCITY, EngineIntelligenceEngineStatusResponse.AVAILABLE, EngineIntelligenceSignalCategory.FRAUD_SIGNAL, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, "RAPID_PLN_20K_BURST")),
                List.of()
        );
    }

    private EngineIntelligenceResponse v2DeviceResponse() {
        return new EngineIntelligenceResponse(
                EngineIntelligenceResponseStatus.DEGRADED,
                EngineIntelligenceSummary.CONTRACT_VERSION,
                Instant.parse("2026-06-18T10:00:02Z"),
                comparisonResponse(
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(
                        engineResponse("rules.primary", FraudEngineType.RULES, EngineIntelligenceEngineStatusResponse.AVAILABLE,
                                RiskLevel.CRITICAL, EngineIntelligenceScoreBucket.HIGH, List.of("HIGH_VELOCITY")),
                        engineResponse("ml.python.primary", FraudEngineType.ML_MODEL, EngineIntelligenceEngineStatusResponse.AVAILABLE,
                                RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW, List.of("LOW_MODEL_RISK")),
                        engineResponse("velocity.primary", FraudEngineType.VELOCITY, EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("VELOCITY_FEATURES_UNAVAILABLE")),
                        engineResponse("device.primary", FraudEngineType.DEVICE_RISK, EngineIntelligenceEngineStatusResponse.DEGRADED,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("DEVICE_SCORE_NOT_CALIBRATED"))
                ),
                List.of(signalResponse("device.primary", FraudEngineType.DEVICE_RISK,
                        EngineIntelligenceEngineStatusResponse.DEGRADED, EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                        null, EngineIntelligenceScoreBucket.UNAVAILABLE, "DEVICE_SCORE_NOT_CALIBRATED")),
                List.of()
        );
    }

    private EngineIntelligenceResponse v3CandidateResponse() {
        int version = FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION;
        return new EngineIntelligenceResponse(
                EngineIntelligenceResponseStatus.DEGRADED,
                version,
                Instant.parse("2026-06-18T10:00:02Z"),
                comparisonResponse(
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(
                        versionedEngineResponse(version, "rules.primary", FraudEngineType.RULES,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH, List.of("HIGH_VELOCITY")),
                        versionedEngineResponse(version, "ml.python.primary", FraudEngineType.ML_MODEL,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.LOW,
                                EngineIntelligenceScoreBucket.LOW, List.of("LOW_MODEL_RISK")),
                        versionedEngineResponse(version, "velocity.primary", FraudEngineType.VELOCITY,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE, RiskLevel.MEDIUM,
                                EngineIntelligenceScoreBucket.MEDIUM, List.of("RAPID_PLN_20K_BURST")),
                        versionedEngineResponse(version, "device.primary", FraudEngineType.DEVICE_RISK,
                                EngineIntelligenceEngineStatusResponse.NOT_APPLICABLE, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("DEVICE_SCORE_NOT_CALIBRATED")),
                        versionedEngineResponse(version, "merchant.primary", FraudEngineType.MERCHANT_RISK,
                                EngineIntelligenceEngineStatusResponse.DEGRADED, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("MERCHANT_SCORE_NOT_CALIBRATED", "MERCHANT_FIRST_OBSERVED_IN_WINDOW")),
                        versionedEngineResponse(version, "graph.primary", FraudEngineType.GRAPH_RISK,
                                EngineIntelligenceEngineStatusResponse.DEGRADED, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("GRAPH_SIGNAL_NOT_CALIBRATED", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED"))
                ),
                List.of(
                        versionedSignalResponse(version, "merchant.primary", FraudEngineType.MERCHANT_RISK,
                                EngineIntelligenceEngineStatusResponse.DEGRADED,
                                EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE, "MERCHANT_SCORE_NOT_CALIBRATED"),
                        versionedSignalResponse(version, "graph.primary", FraudEngineType.GRAPH_RISK,
                                EngineIntelligenceEngineStatusResponse.DEGRADED,
                                EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_SIGNAL_NOT_CALIBRATED")
                ),
                List.of()
        );
    }

    private EngineIntelligenceReadModel v2ReadModel() {
        int version = FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION;
        return EngineIntelligenceReadModel.projected(
                "txn-v2",
                version,
                Instant.parse("2026-06-18T10:00:02Z"),
                new EngineIntelligenceComparisonReadModel(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(version),
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(
                        new EngineIntelligenceEngineReadModel("rules.primary", FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY"), null, version),
                        new EngineIntelligenceEngineReadModel("ml.python.primary", FraudEngineType.ML_MODEL,
                                FraudEngineStatus.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW,
                                List.of("LOW_MODEL_RISK"),
                                new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2"),
                                version)
                ),
                List.of(),
                List.of()
        );
    }

    private EngineIntelligenceReadModel v3ReadModel() {
        int version = FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION;
        return EngineIntelligenceReadModel.projected(
                "txn-v3",
                version,
                Instant.parse("2026-06-18T10:00:02Z"),
                new EngineIntelligenceComparisonReadModel(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(version),
                        EngineIntelligenceAgreementStatus.DISAGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.MATERIAL_RISK_MISMATCH,
                        EngineIntelligenceScoreDeltaBucket.LARGE
                ),
                List.of(
                        new EngineIntelligenceEngineReadModel("rules.primary", FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY"), null, version),
                        new EngineIntelligenceEngineReadModel("ml.python.primary", FraudEngineType.ML_MODEL,
                                FraudEngineStatus.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW,
                                List.of("LOW_MODEL_RISK"),
                                new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2"),
                                version),
                        new EngineIntelligenceEngineReadModel("velocity.primary", FraudEngineType.VELOCITY,
                                FraudEngineStatus.AVAILABLE, RiskLevel.MEDIUM, EngineIntelligenceScoreBucket.MEDIUM,
                                List.of("RAPID_PLN_20K_BURST"), null, version),
                        new EngineIntelligenceEngineReadModel("device.primary", FraudEngineType.DEVICE_RISK,
                                FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("DEVICE_SCORE_NOT_CALIBRATED"), null, version),
                        new EngineIntelligenceEngineReadModel("merchant.primary", FraudEngineType.MERCHANT_RISK,
                                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("MERCHANT_SCORE_NOT_CALIBRATED", "MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null,
                                version),
                        new EngineIntelligenceEngineReadModel("graph.primary", FraudEngineType.GRAPH_RISK,
                                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("GRAPH_SIGNAL_NOT_CALIBRATED", "GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED"), null,
                                version)
                ),
                List.of(
                        new EngineIntelligenceDiagnosticSignalReadModel("merchant.primary", FraudEngineType.MERCHANT_RISK,
                                FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "MERCHANT_SCORE_NOT_CALIBRATED", version),
                        new EngineIntelligenceDiagnosticSignalReadModel("graph.primary", FraudEngineType.GRAPH_RISK,
                                FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_SIGNAL_NOT_CALIBRATED", version)
                ),
                List.of()
        );
    }

    private EngineIntelligenceEngineResponse versionedEngineResponse(
            int version,
            String engineId,
            FraudEngineType engineType,
            EngineIntelligenceEngineStatusResponse status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            List<String> reasonCodes
    ) {
        MlModelIdentity modelIdentity = engineType == FraudEngineType.ML_MODEL
                && status == EngineIntelligenceEngineStatusResponse.AVAILABLE
                ? new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")
                : null;
        return new EngineIntelligenceEngineResponse(engineId, engineType, status, riskLevel,
                scoreBucket, reasonCodes, modelIdentity, version);
    }

    private EngineIntelligenceDiagnosticSignalResponse versionedSignalResponse(
            int version,
            String engineId,
            FraudEngineType engineType,
            EngineIntelligenceEngineStatusResponse engineStatus,
            EngineIntelligenceSignalCategory signalCategory,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            String reasonCode
    ) {
        return new EngineIntelligenceDiagnosticSignalResponse(engineId, engineType, engineStatus,
                signalCategory, riskLevel, scoreBucket, reasonCode, version);
    }

    private EngineIntelligenceResponse degradedResponse() {
        return new EngineIntelligenceResponse(
                EngineIntelligenceResponseStatus.DEGRADED,
                EngineIntelligenceSummary.CONTRACT_VERSION,
                Instant.parse("2026-06-18T10:00:02Z"),
                comparisonResponse(
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(
                        engineResponse(
                                "rules.primary",
                                FraudEngineType.RULES,
                                EngineIntelligenceEngineStatusResponse.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        engineResponse(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                EngineIntelligenceEngineStatusResponse.TIMEOUT,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_TIMEOUT")
                        )
                ),
                List.of(signalResponse(
                        "ml.python.primary",
                        FraudEngineType.ML_MODEL,
                        EngineIntelligenceEngineStatusResponse.TIMEOUT,
                        EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                        null,
                        EngineIntelligenceScoreBucket.UNAVAILABLE,
                        "ML_MODEL_TIMEOUT"
                )),
                List.of(new com.frauddetection.alert.api.EngineIntelligenceWarningResponse(
                        EngineIntelligenceWarningCode.ENGINE_RESULT_LIMIT_APPLIED,
                        1
                ))
        );
    }

    private EngineIntelligenceComparisonResponse comparisonResponse(
            EngineIntelligenceAgreementStatus agreementStatus,
            EngineIntelligenceRiskMismatchStatus riskMismatchStatus,
            EngineIntelligenceScoreDeltaBucket scoreDeltaBucket
    ) {
        return new EngineIntelligenceComparisonResponse(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(),
                agreementStatus,
                riskMismatchStatus,
                scoreDeltaBucket
        );
    }

    private EngineIntelligenceEngineResponse engineResponse(
            String engineId,
            FraudEngineType engineType,
            EngineIntelligenceEngineStatusResponse status,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            List<String> reasonCodes
    ) {
        MlModelIdentity modelIdentity = engineType == FraudEngineType.ML_MODEL
                && status == EngineIntelligenceEngineStatusResponse.AVAILABLE
                ? new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")
                : null;
        return new EngineIntelligenceEngineResponse(
                engineId,
                engineType,
                status,
                riskLevel,
                scoreBucket,
                reasonCodes,
                modelIdentity
        );
    }

    private EngineIntelligenceDiagnosticSignalResponse signalResponse(
            String engineId,
            FraudEngineType engineType,
            EngineIntelligenceEngineStatusResponse engineStatus,
            EngineIntelligenceSignalCategory signalCategory,
            RiskLevel riskLevel,
            EngineIntelligenceScoreBucket scoreBucket,
            String reasonCode
    ) {
        return new EngineIntelligenceDiagnosticSignalResponse(
                engineId,
                engineType,
                engineStatus,
                signalCategory,
                riskLevel,
                scoreBucket,
                reasonCode
        );
    }

    private AnalystRecommendationResult analystRecommendation() {
        return new AnalystRecommendationResult(
                AnalystRecommendationStatus.AVAILABLE,
                AnalystRecommendation.RECOMMEND_REVIEW,
                AnalystRecommendationResult.RECOMMENDATION_VERSION,
                Instant.parse("2026-06-19T10:00:00Z"),
                AnalystRecommendationConfidence.LOW,
                AnalystRecommendationSource.RULES_RISK,
                List.of("RULES_HIGH_RISK"),
                List.of(),
                AnalystRecommendationNonDecisioning.advisoryOnly()
        );
    }

    private ScoredTransactionDetailResponse scoredTransactionDetail(EngineIntelligenceResponse engineIntelligence) {
        return new ScoredTransactionDetailResponse(
                "txn-detail-1",
                "customer-1",
                "corr-1",
                Instant.parse("2026-06-18T10:00:00Z"),
                Instant.parse("2026-06-18T10:00:01Z"),
                new MoneyResponse(new BigDecimal("100.00"), "USD"),
                new ScoredMerchantInfoResponse("merchant-1", "Store", "5411", "GROCERY", "ECOMMERCE", "US"),
                0.91d,
                RiskLevel.CRITICAL,
                true,
                List.of("HIGH_VELOCITY"),
                engineIntelligence,
                analystRecommendation(),
                "b".repeat(64)
        );
    }

    private Map<String, Object> mutate(Object instance, java.util.function.Consumer<Map<String, Object>> mutator) {
        Map<String, Object> copy = deepCopy(toMap(instance));
        mutator.accept(copy);
        return copy;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> comparison(Map<String, Object> instance) {
        return (Map<String, Object>) instance.get("comparison");
    }

    @SuppressWarnings("unchecked")
    private List<Map<String, Object>> engines(Map<String, Object> instance) {
        return (List<Map<String, Object>>) instance.get("engines");
    }

    private Map<String, Object> engine(Map<String, Object> instance, int index) {
        return engines(instance).get(index);
    }

    private Map<String, Object> engineMap(
            String engineId,
            String engineType,
            String status,
            String riskLevel,
            String scoreBucket,
            List<String> reasonCodes
    ) {
        Map<String, Object> engine = new LinkedHashMap<>();
        engine.put("engineId", engineId);
        engine.put("engineType", engineType);
        engine.put("status", status);
        engine.put("riskLevel", riskLevel);
        engine.put("scoreBucket", scoreBucket);
        engine.put("reasonCodes", reasonCodes);
        return engine;
    }

    private List<String> validateEngineIntelligenceSemantics(Map<String, Object> instance) {
        List<String> errors = new ArrayList<>();
        if (instance == null) {
            return errors;
        }
        Object status = instance.get("status");
        if ("ABSENT".equals(status) || "UNAVAILABLE".equals(status)) {
            if (instance.get("contractVersion") != null || instance.get("generatedAt") != null || instance.get("comparison") != null
                    || !list(instance.get("engines")).isEmpty() || !list(instance.get("diagnosticSignals")).isEmpty() || !list(instance.get("warnings")).isEmpty()) {
                errors.add("unavailable/absent engine intelligence must not expose projected fields");
            }
            return errors;
        }
        Object versionValue = instance.get("contractVersion");
        int version = versionValue instanceof Number number ? number.intValue() : 0;
        if (version != EngineIntelligenceSummary.CONTRACT_VERSION
                && version != FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION) {
            errors.add("unsupported engine-intelligence contract version");
            return errors;
        }
        if (!FraudEngineIdentityContract.rulesVsMlComparisonEngineIds(version).equals(list(comparison(instance).get("comparedEngineIds")))) {
            errors.add("comparison ids must be exact and ordered");
        }
        Map<String, Map<String, Object>> enginesById = new LinkedHashMap<>();
        int previousOrder = -1;
        for (Map<String, Object> engine : engines(instance)) {
            String engineId = engine.get("engineId").toString();
            if (!FraudEngineIdentityContract.hasExpectedType(
                    version, engineId, FraudEngineType.valueOf(engine.get("engineType").toString()))) {
                errors.add("unknown or mismatched engine identity");
            }
            int currentOrder = FraudEngineIdentityContract.orderOf(version, engineId);
            if (enginesById.put(engineId, engine) != null || currentOrder <= previousOrder) {
                errors.add("engine ids must be unique and canonical ordered");
            }
            previousOrder = currentOrder;
            boolean available = "AVAILABLE".equals(engine.get("status"));
            boolean riskPresent = engine.get("riskLevel") != null;
            boolean usableBucket = List.of("LOW", "MEDIUM", "HIGH", "VERY_HIGH").contains(engine.get("scoreBucket"));
            if (available && (!riskPresent || !usableBucket)) {
                errors.add("available engine must expose risk and usable bucket");
            }
            if (!available && (riskPresent || !"UNAVAILABLE".equals(engine.get("scoreBucket")))) {
                errors.add("non-available engine must not expose risk");
            }
            if (version == FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION
                    && ("merchant.primary".equals(engineId) || "graph.primary".equals(engineId))
                    && (available || riskPresent || !"UNAVAILABLE".equals(engine.get("scoreBucket"))
                    || engine.get("modelIdentity") != null || list(engine.get("reasonCodes")).isEmpty())) {
                errors.add("uncalibrated candidate must remain diagnostic without a score or model identity");
            }
        }
        FraudEngineIdentityContract.Definition versionDefinition = FraudEngineIdentityContract.definitionForVersion(version);
        if (enginesById.size() < 2 || enginesById.size() > versionDefinition.maxEngineCount()) {
            errors.add("engine set must remain within its versioned contract bound");
        }
        if (!enginesById.keySet().containsAll(versionDefinition.requiredEngineIds())) {
            errors.add("required Rules and ML engines missing");
        }
        Map<String, Object> device = enginesById.get("device.primary");
        if (device != null && ("AVAILABLE".equals(device.get("status"))
                || device.get("riskLevel") != null
                || !"UNAVAILABLE".equals(device.get("scoreBucket")))) {
            errors.add("Device Risk must remain uncalibrated");
        }
        validateCandidateStatusSemantics(enginesById, errors);
        if (enginesById.containsKey("rules.primary") && enginesById.containsKey("ml.python.primary")) {
            errors.addAll(validateComparisonCoherence(comparison(instance), enginesById.get("rules.primary"), enginesById.get("ml.python.primary")));
        }
        String expectedStatus = deriveResponseStatus(enginesById, list(instance.get("warnings")));
        if (!expectedStatus.equals(status)) {
            errors.add("engine intelligence response status must match projected engine health");
        }
        for (Object signalObject : list(instance.get("diagnosticSignals"))) {
            Map<String, Object> signal = map(signalObject);
            Map<String, Object> engine = enginesById.get(signal.get("engineId").toString());
            if (engine == null) {
                errors.add("diagnostic signal engine must exist");
                continue;
            }
            if (!signal.get("engineType").equals(engine.get("engineType")) || !signal.get("engineStatus").equals(engine.get("status"))) {
                errors.add("diagnostic signal must match engine identity and status");
            }
            boolean fraudSignal = "FRAUD_SIGNAL".equals(signal.get("signalCategory"));
            boolean candidateSignal = "merchant.primary".equals(signal.get("engineId"))
                    || "graph.primary".equals(signal.get("engineId"));
            boolean available = "AVAILABLE".equals(signal.get("engineStatus"));
            boolean riskPresent = signal.get("riskLevel") != null;
            boolean usableBucket = List.of("LOW", "MEDIUM", "HIGH", "VERY_HIGH").contains(signal.get("scoreBucket"));
            if (available && fraudSignal && (!riskPresent || !usableBucket)) {
                errors.add("available fraud signal must expose risk and usable bucket");
            }
            if ((!available || !fraudSignal) && (riskPresent || !"UNAVAILABLE".equals(signal.get("scoreBucket")))) {
                errors.add("operational signal must not expose fraud risk");
            }
            if (candidateSignal && (!"DIAGNOSTIC_SIGNAL".equals(signal.get("signalCategory"))
                    || available || riskPresent || !"UNAVAILABLE".equals(signal.get("scoreBucket")))) {
                errors.add("uncalibrated candidate signal must remain diagnostic without risk");
            }
            if (!list(engine.get("reasonCodes")).contains(signal.get("reasonCode"))) {
                errors.add("diagnostic signal reason must belong to engine reason codes");
            }
        }
        return errors;
    }

    private String deriveResponseStatus(Map<String, Map<String, Object>> enginesById, List<Object> warnings) {
        if (!warnings.isEmpty()) {
            return "DEGRADED";
        }
        if (!"AVAILABLE".equals(statusFor(enginesById, FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID))
                || !"AVAILABLE".equals(statusFor(enginesById, FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID))) {
            return "DEGRADED";
        }
        Object velocityStatus = statusFor(enginesById, FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        Object deviceStatus = statusFor(enginesById, FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID);
        Object merchantStatus = statusFor(enginesById, FraudEngineIdentityContract.MERCHANT_PRIMARY_ENGINE_ID);
        Object graphStatus = statusFor(enginesById, FraudEngineIdentityContract.GRAPH_PRIMARY_ENGINE_ID);
        if (isOptionalDiagnosticAvailable(velocityStatus) && isOptionalDiagnosticAvailable(deviceStatus)) {
            if (isOptionalDiagnosticAvailable(merchantStatus) && isOptionalDiagnosticAvailable(graphStatus)) {
                return "AVAILABLE";
            }
        }
        return "DEGRADED";
    }

    private void validateCandidateStatusSemantics(
            Map<String, Map<String, Object>> enginesById,
            List<String> errors
    ) {
        Map<String, Object> merchant = enginesById.get("merchant.primary");
        if (merchant != null) {
            List<Object> reasons = list(merchant.get("reasonCodes"));
            boolean informative = reasons.contains("MERCHANT_FIRST_OBSERVED_IN_WINDOW")
                    || reasons.contains("MERCHANT_PREVIOUSLY_OBSERVED_IN_WINDOW");
            boolean degraded = "DEGRADED".equals(merchant.get("status"));
            if (degraded != informative
                    || (reasons.contains("MERCHANT_SCORE_NOT_CALIBRATED") && !degraded)
                    || (degraded && reasons.contains("MERCHANT_SIGNALS_UNAVAILABLE"))) {
                errors.add("Merchant candidate status must match its bounded observation reasons");
            }
        }
        Map<String, Object> graph = enginesById.get("graph.primary");
        if (graph != null) {
            List<Object> reasons = list(graph.get("reasonCodes"));
            boolean observed = reasons.contains("GRAPH_SHARED_DEVICE_OCCURRENCES_OBSERVED");
            boolean notCalibrated = reasons.contains("GRAPH_SIGNAL_NOT_CALIBRATED");
            boolean degraded = "DEGRADED".equals(graph.get("status"));
            if (degraded != observed || observed != notCalibrated) {
                errors.add("Graph candidate status must match its bounded observation reasons");
            }
        }
    }

    private boolean isOptionalDiagnosticAvailable(Object status) {
        return status == null || "AVAILABLE".equals(status) || "NOT_APPLICABLE".equals(status);
    }

    private Object statusFor(Map<String, Map<String, Object>> enginesById, String engineId) {
        Map<String, Object> engine = enginesById.get(engineId);
        return engine == null ? null : engine.get("status");
    }

    private List<String> validateComparisonCoherence(
            Map<String, Object> comparison,
            Map<String, Object> rules,
            Map<String, Object> ml
    ) {
        boolean rulesAvailable = "AVAILABLE".equals(rules.get("status"));
        boolean mlAvailable = "AVAILABLE".equals(ml.get("status"));
        if (!rulesAvailable || !mlAvailable) {
            String expectedAgreement = rulesAvailable ? "PARTIAL" : "REQUIRED_ENGINE_NOT_COMPARABLE";
            if (!"NOT_COMPARABLE".equals(comparison.get("riskMismatchStatus"))
                    || !"UNAVAILABLE".equals(comparison.get("scoreDeltaBucket"))
                    || !expectedAgreement.equals(comparison.get("agreementStatus"))) {
                return List.of("operational comparison must not expose risk delta");
            }
            return List.of();
        }
        String expectedRiskMismatch = riskMismatch(rules.get("riskLevel").toString(), ml.get("riskLevel").toString());
        String expectedAgreement = agreementFor(expectedRiskMismatch);
        Object delta = comparison.get("scoreDeltaBucket");
        if (!expectedRiskMismatch.equals(comparison.get("riskMismatchStatus"))
                || !expectedAgreement.equals(comparison.get("agreementStatus"))
                || "UNAVAILABLE".equals(delta)
                || !deltaBucketCanDescribe(rules.get("scoreBucket").toString(), ml.get("scoreBucket").toString(), delta.toString())) {
            return List.of("available comparison must describe Rules and ML risk/score relationship");
        }
        return List.of();
    }

    private String riskMismatch(String rulesRiskLevel, String mlRiskLevel) {
        int distance = Math.abs(riskSeverity(rulesRiskLevel) - riskSeverity(mlRiskLevel));
        if (distance == 0) {
            return "SAME_RISK_LEVEL";
        }
        if (distance == 1) {
            return "ADJACENT_RISK_LEVEL";
        }
        return "MATERIAL_RISK_MISMATCH";
    }

    private String agreementFor(String riskMismatch) {
        return switch (riskMismatch) {
            case "SAME_RISK_LEVEL" -> "AGREEMENT";
            case "ADJACENT_RISK_LEVEL" -> "ADJACENT_RISK_VARIANCE";
            default -> "DISAGREEMENT";
        };
    }

    private int riskSeverity(String riskLevel) {
        return switch (riskLevel) {
            case "LOW" -> 0;
            case "MEDIUM" -> 1;
            case "HIGH" -> 2;
            case "CRITICAL" -> 3;
            default -> -1;
        };
    }

    private boolean deltaBucketCanDescribe(String rulesScoreBucket, String mlScoreBucket, String scoreDeltaBucket) {
        if ("UNAVAILABLE".equals(scoreDeltaBucket)) {
            return false;
        }
        int distance = Math.abs(scoreBucketSeverity(rulesScoreBucket) - scoreBucketSeverity(mlScoreBucket));
        return switch (distance) {
            case 0 -> !"LARGE".equals(scoreDeltaBucket);
            case 1 -> !"NONE".equals(scoreDeltaBucket);
            case 2 -> "MEDIUM".equals(scoreDeltaBucket) || "LARGE".equals(scoreDeltaBucket);
            case 3 -> "LARGE".equals(scoreDeltaBucket);
            default -> false;
        };
    }

    private int scoreBucketSeverity(String scoreBucket) {
        return switch (scoreBucket) {
            case "LOW" -> 0;
            case "MEDIUM" -> 1;
            case "HIGH" -> 2;
            case "VERY_HIGH" -> 3;
            default -> -1;
        };
    }

    private List<Map<String, Object>> publicApiFixture(String name) throws Exception {
        Map<String, Object> root = objectMapper.readValue(
                publicApiFixturePath(name).toFile(),
                new TypeReference<>() {
                }
        );
        return list(root.get("cases"));
    }

    private List<Map<String, Object>> sharedEngineIntelligenceFixture(String name) throws Exception {
        Map<String, Object> root = objectMapper.readValue(
                sharedEngineIntelligenceFixturePath(name).toFile(),
                new TypeReference<>() {
                }
        );
        return list(root.get("cases"));
    }

    private Map<String, Object> publicApiFixtureMap(String name) throws Exception {
        return objectMapper.readValue(
                publicApiFixturePath(name).toFile(),
                new TypeReference<>() {
                }
        );
    }

    private Path publicApiFixturePath(String name) {
        Path fromRoot = Path.of("contract-fixtures", "public-api", name);
        if (Files.exists(fromRoot)) {
            return fromRoot;
        }
        return Path.of("..", "contract-fixtures", "public-api", name);
    }

    private Path sharedEngineIntelligenceFixturePath(String name) {
        Path fromRoot = Path.of("common-events", "src", "test", "resources", "fixtures", "engine-intelligence", name);
        if (Files.exists(fromRoot)) {
            return fromRoot;
        }
        return Path.of("..", "common-events", "src", "test", "resources", "fixtures", "engine-intelligence", name);
    }

    private Map<String, Object> schemas() {
        try {
            Map<String, Object> root = map(new Yaml().load(Files.readString(openApiPath())));
            Map<String, Object> components = map(root.get("components"));
            return map(components.get("schemas"));
        } catch (Exception exception) {
            throw new IllegalStateException(exception);
        }
    }

    private Path openApiPath() {
        Path fromRoot = Path.of("docs", "openapi", "alert_service.openapi.yaml");
        if (Files.exists(fromRoot)) {
            return fromRoot;
        }
        return Path.of("..", "docs", "openapi", "alert_service.openapi.yaml");
    }

    private Map<String, Object> toMap(Object instance) {
        return objectMapper.convertValue(instance, new TypeReference<>() {
        });
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> map(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private <T> List<T> list(Object value) {
        return value == null ? List.of() : (List<T>) value;
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> deepCopy(Map<String, Object> source) {
        return objectMapper.convertValue(source, new TypeReference<>() {
        });
    }

    private static final class OpenApiInstanceValidator {
        private final ObjectMapper objectMapper;
        private final SchemaRegistry schemaRegistry = SchemaRegistry.withDefaultDialect(SpecificationVersion.DRAFT_4);
        private final Map<String, Object> definitions;

        private OpenApiInstanceValidator(Map<String, Object> schemas, ObjectMapper objectMapper) {
            this.objectMapper = objectMapper;
            this.definitions = convertSchemas(schemas);
        }

        private List<String> validate(String schemaName, Map<String, Object> instance) {
            Map<String, Object> document = new LinkedHashMap<>();
            document.put("$schema", "http://json-schema.org/draft-04/schema#");
            document.put("$ref", "#/definitions/" + schemaName);
            document.put("definitions", definitions);
            Schema schema = schemaRegistry.getSchema(objectMapper.writeValueAsString(document));
            List<Error> errors = schema.validate(objectMapper.writeValueAsString(instance), InputFormat.JSON);
            return errors.stream().map(Error::getMessage).toList();
        }

        private Map<String, Object> convertSchemas(Map<String, Object> schemas) {
            Map<String, Object> converted = new LinkedHashMap<>();
            schemas.forEach((name, schema) -> converted.put(name, convert(schema)));
            return converted;
        }

        private Object convert(Object value) {
            if (value instanceof Map<?, ?> source) {
                Map<String, Object> target = new LinkedHashMap<>();
                boolean nullable = Boolean.TRUE.equals(source.get("nullable"));
                for (Map.Entry<?, ?> entry : source.entrySet()) {
                    String key = entry.getKey().toString();
                    if ("nullable".equals(key)) {
                        continue;
                    }
                    if ("$ref".equals(key)) {
                        target.put(key, entry.getValue().toString().replace("#/components/schemas/", "#/definitions/"));
                    } else {
                        target.put(key, convert(entry.getValue()));
                    }
                }
                if (nullable) {
                    addNullable(target);
                }
                return target;
            }
            if (value instanceof List<?> source) {
                return source.stream().map(this::convert).toList();
            }
            return value;
        }

        private void addNullable(Map<String, Object> schema) {
            Object type = schema.get("type");
            if (type instanceof String typeName) {
                schema.put("type", List.of(typeName, "null"));
            }
            if (schema.containsKey("enum")) {
                List<Object> values = new ArrayList<>(list(schema.get("enum")));
                if (!values.contains(null)) {
                    values.add(null);
                }
                schema.put("enum", values);
            }
        }

        @SuppressWarnings("unchecked")
        private static <T> List<T> list(Object value) {
            return value == null ? List.of() : (List<T>) value;
        }
    }
}
