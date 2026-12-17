package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.enums.RiskLevel;
import org.junit.jupiter.api.Test;

import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceContractTest {
    private static final String DEVICE_REASON = "DEVICE_SCORE_NOT_CALIBRATED";

    @Test
    void v2AcceptsDeviceAfterExistingCanonicalEnginesWithoutChangingComparisonIdentity() throws Exception {
        var summary = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                device(List.of(DEVICE_REASON))));

        assertThat(summary.contractVersion()).isEqualTo(2);
        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "device.primary");
        assertThat(summary.comparison().comparedEngineIds())
                .containsExactly("rules.primary", "ml.python.primary");
        String json = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);
        var decoded = EngineIntelligenceTestSupport.objectMapper().readValue(json, EngineIntelligenceSummary.class);
        assertThat(decoded).isEqualTo(summary);
        assertThat(EngineIntelligenceTestSupport.objectMapper().writeValueAsString(decoded)).isEqualTo(json);
        assertThat(json.getBytes(java.nio.charset.StandardCharsets.UTF_8).length)
                .isLessThanOrEqualTo(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES);
    }

    @Test
    void v2AllowsFourOrderedEnginesAndCoherentOperationalDeviceSignal() {
        var device = device(List.of(DEVICE_REASON));
        var diagnostic = new EngineIntelligenceDiagnosticSignal(
                "device.primary", FraudEngineType.DEVICE_RISK, FraudEngineStatus.DEGRADED,
                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, DEVICE_REASON);
        var summary = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                velocity(), device), List.of(diagnostic));

        assertThat(summary.contractVersion()).isEqualTo(2);
        assertThat(summary.engines()).hasSize(4);
        assertThat(summary.diagnosticSignals()).containsExactly(diagnostic);
    }

    @Test
    void v2CarriesAllFiveFixedDeviceSignalDiagnosticsWithoutRiskBuckets() {
        List<String> reasons = List.of(
                "DEVICE_NOVELTY_NOT_SEEN_IN_WINDOW",
                "DEVICE_SWITCH_OBSERVED",
                "DEVICE_SHARED_DEVICE_UNSUPPORTED_SOURCE",
                "DEVICE_COUNTRY_MISMATCH_UNSUPPORTED_SOURCE",
                "DEVICE_PROXY_OR_VPN_UNSUPPORTED_SOURCE");
        var signals = reasons.stream().map(reason -> new EngineIntelligenceDiagnosticSignal(
                "device.primary", FraudEngineType.DEVICE_RISK, FraudEngineStatus.DEGRADED,
                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, reason)).toList();
        var summary = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                device(reasons)), signals);

        assertThat(summary.engines().getLast().reasonCodes()).containsExactlyElementsOf(reasons);
        assertThat(summary.diagnosticSignals()).containsExactlyElementsOf(signals);
        assertThat(summary.engines().getLast().riskLevel()).isNull();
        assertThat(summary.engines().getLast().scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void v2KeepsDeviceAndVelocityOptional() {
        var twoEngines = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH)));
        var velocityOnly = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                velocity()));
        var deviceOnly = v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                device(List.of(DEVICE_REASON))));

        assertThat(twoEngines.engines()).hasSize(2);
        assertThat(twoEngines.contractVersion()).isEqualTo(2);
        assertThat(velocityOnly.contractVersion()).isEqualTo(2);
        assertThat(deviceOnly.contractVersion()).isEqualTo(2);
        assertThat(velocityOnly.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary");
        assertThat(deviceOnly.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "device.primary");
    }

    @Test
    void currentReadersRejectV1AndWrongEngineReasonCodes() {
        assertThatThrownBy(() -> new EngineIntelligenceSummary(1,
                EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(EngineIntelligenceTestSupport.rulesEngine(),
                        EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                        device(List.of(DEVICE_REASON))),
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");

        assertThatThrownBy(() -> EngineIntelligenceTestSupport.rulesEngine(List.of(DEVICE_REASON)))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
    }

    @Test
    void rejectsReasonCodesOwnedByAnotherNonDeviceEngineInResultsAndDiagnostics() {
        assertThatThrownBy(() -> EngineIntelligenceTestSupport.rulesEngine(List.of("ML_MODEL_TIMEOUT")))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> EngineIntelligenceTestSupport.rulesEngine(List.of("MODEL_HIGH_RISK")))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult(
                "velocity.primary", FraudEngineType.VELOCITY, FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, List.of("DEVICE_NOVELTY")
        )).hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> new EngineIntelligenceDiagnosticSignal(
                "rules.primary", FraudEngineType.RULES, FraudEngineStatus.AVAILABLE,
                EngineIntelligenceSignalCategory.FRAUD_SIGNAL, RiskLevel.HIGH,
                EngineIntelligenceScoreBucket.HIGH, "ML_MODEL_TIMEOUT"
        )).hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
    }

    @Test
    void acceptsExactAllowlistedSharedOrchestratorReasonCodesForTheirOwners() {
        for (String engineId : FraudEngineIdentityContract.engineOrder()) {
            FraudEngineType engineType = FraudEngineIdentityContract.expectedTypeFor(engineId).orElseThrow();
            boolean device = FraudEngineIdentityContract.DEVICE_PRIMARY_ENGINE_ID.equals(engineId);
            for (String reasonCode : EngineIntelligenceReasonCodePolicy.sharedOrchestratorReasonCodes()) {
                EngineIntelligenceEngineResult result = new EngineIntelligenceEngineResult(
                        engineId,
                        engineType,
                        device ? FraudEngineStatus.DEGRADED : FraudEngineStatus.AVAILABLE,
                        device ? null : RiskLevel.HIGH,
                        device ? EngineIntelligenceScoreBucket.UNAVAILABLE : EngineIntelligenceScoreBucket.HIGH,
                        List.of(reasonCode),
                        engineType == FraudEngineType.ML_MODEL
                                ? new MlModelIdentity("python-logistic-fraud-model", "2026-06-18.v1", "feature-contract-v2")
                                : null
                );

                assertThat(result.reasonCodes()).containsExactly(reasonCode);
            }
        }
    }

    @Test
    void currentNestedReaderRejectsV1Summaries() throws Exception {
        String json = "{\"contractVersion\":1,\"generatedAt\":\"2026-06-18T10:00:00Z\","
                + "\"engines\":[],\"comparison\":{\"comparisonType\":\"RULES_VS_ML\","
                + "\"comparedEngineIds\":[\"rules.primary\",\"ml.python.primary\"],"
                + "\"agreementStatus\":\"PARTIAL\",\"riskMismatchStatus\":\"NOT_COMPARABLE\","
                + "\"scoreDeltaBucket\":\"UNAVAILABLE\"},\"diagnosticSignals\":[],\"warnings\":[]}";

        assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                .readValue(json, EngineIntelligenceSummary.class))
                .hasMessageContaining("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
    }

    @Test
    void currentProducerAndIdentityUseOneFourEngineContract() {
        assertThat(EngineIntelligenceSummary.CONTRACT_VERSION).isEqualTo(2);
        assertThat(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES).isEqualTo(4);
        assertThat(FraudEngineIdentityContract.engineOrder())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary");
    }

    @Test
    void registryDefinitionsAreImmutableAndLegacyMethodsRemainV2Scoped() {
        var legacy = FraudEngineIdentityContract.definitionForVersion(2);
        var expanded = FraudEngineIdentityContract.definitionForVersion(3);

        assertThat(legacy.engineOrder()).containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary");
        assertThat(expanded.engineOrder()).containsExactly("rules.primary", "ml.python.primary", "velocity.primary",
                "device.primary", "merchant.primary", "graph.primary");
        assertThat(legacy.maxEngineCount()).isEqualTo(4);
        assertThat(expanded.maxEngineCount()).isEqualTo(6);
        assertThat(legacy.requiredEngineIds()).containsExactlyInAnyOrder("rules.primary", "ml.python.primary");
        assertThat(expanded.requiredEngineIds()).containsExactlyInAnyOrder("rules.primary", "ml.python.primary");
        assertThat(FraudEngineIdentityContract.isKnownEngineId("merchant.primary")).isFalse();
        assertThat(FraudEngineIdentityContract.isKnownEngineId(3, "merchant.primary")).isTrue();
        assertThatThrownBy(() -> legacy.engineOrder().add("merchant.primary"))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> expanded.engineTypes().put("extra.primary", FraudEngineType.RULES))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> FraudEngineIdentityContract.definitionForVersion(4))
                .hasMessage("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
    }

    @Test
    void v3AcceptsTheRequiredBaselineWithoutSynthesizingOptionalCandidates() throws Exception {
        var summary = new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(EngineIntelligenceTestSupport.rulesEngine(),
                        EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH)),
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of());

        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary");
        assertThat(FraudEngineIdentityContract.engineOrder(3))
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
        assertThat(FraudEngineIdentityContract.engineOrder())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary");
        String encoded = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);
        var decoded = EngineIntelligenceTestSupport.objectMapper().readValue(encoded, EngineIntelligenceSummary.class);
        assertThat(decoded).isEqualTo(summary);
        assertThat(EngineIntelligenceTestSupport.objectMapper().writeValueAsString(decoded)).isEqualTo(encoded);
    }

    @Test
    void v3AdmitsOnlyUncalibratedOptionalMerchantAndGraphDiagnostics() throws Exception {
        var merchant = EngineIntelligenceEngineResult.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.DEGRADED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null);
        var graph = EngineIntelligenceEngineResult.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.UNAVAILABLE, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("GRAPH_PROVIDER_NOT_CONFIGURED"), null);
        var merchantSignal = EngineIntelligenceDiagnosticSignal.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.DEGRADED,
                EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, "MERCHANT_FIRST_OBSERVED_IN_WINDOW");
        var graphSignal = EngineIntelligenceDiagnosticSignal.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.UNAVAILABLE,
                EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_PROVIDER_NOT_CONFIGURED");
        var summary = new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(EngineIntelligenceTestSupport.rulesEngine(),
                        EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                        merchant, graph), EngineIntelligenceTestSupport.comparison(),
                List.of(merchantSignal, graphSignal), List.of());

        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "merchant.primary", "graph.primary");
        assertThat(summary.engines().get(2).riskLevel()).isNull();
        assertThat(summary.engines().get(2).scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
        assertThat(summary.engines().get(2).modelIdentity()).isNull();
        assertThat(summary.comparison().comparedEngineIds())
                .containsExactly("rules.primary", "ml.python.primary");
        String encoded = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);
        assertThat(EngineIntelligenceTestSupport.objectMapper().readValue(encoded, EngineIntelligenceSummary.class))
                .isEqualTo(summary);
    }

    @Test
    void v2ConstructorsAndAggregatesRejectExpandedCandidates() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.DEGRADED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_SCORE_NOT_CALIBRATED")))
                .hasMessage("ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID");

        var expandedMerchant = EngineIntelligenceEngineResult.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.DEGRADED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null);
        assertThatThrownBy(() -> new EngineIntelligenceSummary(2, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(EngineIntelligenceTestSupport.rulesEngine(),
                        EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                        expandedMerchant), EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID");
    }

    @Test
    void expandedCandidatesCannotCarryCalibratedScoresOrForeignReasons() {
        assertThatThrownBy(() -> EngineIntelligenceEngineResult.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.AVAILABLE, RiskLevel.LOW,
                EngineIntelligenceScoreBucket.LOW, List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_STATUS_INVALID");
        assertThatThrownBy(() -> EngineIntelligenceEngineResult.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.UNAVAILABLE, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_SCORE_NOT_CALIBRATED"), null))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> EngineIntelligenceEngineResult.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.UNAVAILABLE, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_REASON_STATUS_INCONSISTENT");
        assertThatThrownBy(() -> EngineIntelligenceEngineResult.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.DEGRADED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("GRAPH_SIGNAL_NOT_CALIBRATED"), null))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_REASON_STATUS_INCONSISTENT");
        assertThatThrownBy(() -> EngineIntelligenceDiagnosticSignal.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.DEGRADED,
                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_SIGNAL_NOT_CALIBRATED"))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_DIAGNOSTIC_SIGNAL_CATEGORY_INVALID");
    }

    @Test
    void expandedAggregateEnforcesRequiredIdentitiesUniquenessAndCanonicalCandidateOrder() {
        var rules = EngineIntelligenceTestSupport.rulesEngine();
        var ml = EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH);
        var merchant = EngineIntelligenceEngineResult.forContractVersion(3, "merchant.primary",
                FraudEngineType.MERCHANT_RISK, FraudEngineStatus.DEGRADED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW"), null);
        var graph = EngineIntelligenceEngineResult.forContractVersion(3, "graph.primary",
                FraudEngineType.GRAPH_RISK, FraudEngineStatus.UNAVAILABLE, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("GRAPH_PROVIDER_NOT_CONFIGURED"), null);

        assertThatThrownBy(() -> new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(merchant, graph), EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_REQUIRED_ENGINES_MISSING");
        assertThatThrownBy(() -> new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(rules, ml, merchant, merchant), EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_DUPLICATE_ENGINE_ID");
        assertThatThrownBy(() -> new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(rules, ml, graph, merchant), EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
        assertThatThrownBy(() -> EngineIntelligenceEngineResult.forContractVersion(3, "future.primary",
                FraudEngineType.RULES, FraudEngineStatus.UNAVAILABLE, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of(), null))
                .hasMessage("ENGINE_INTELLIGENCE_UNKNOWN_ENGINE_ID");
    }

    @Test
    void expandedWireRejectsMissingNullFractionalAndWrongTypedVersionsAndFields() throws Exception {
        var summary = new EngineIntelligenceSummary(3, EngineIntelligenceTestSupport.GENERATED_AT,
                List.of(EngineIntelligenceTestSupport.rulesEngine(),
                        EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH)),
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of());
        String json = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);
        List<Map.Entry<String, String>> invalidWires = List.of(
                Map.entry(json.replace("\"contractVersion\":3,", ""), "ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION"),
                Map.entry(json.replace("\"contractVersion\":3", "\"contractVersion\":null"), "ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION"),
                Map.entry(json.replace("\"contractVersion\":3", "\"contractVersion\":3.0"), "ENGINE_INTELLIGENCE_CONTRACT_VERSION_INVALID"),
                Map.entry(json.replace("\"contractVersion\":3", "\"contractVersion\":\"3\""), "ENGINE_INTELLIGENCE_CONTRACT_VERSION_INVALID"),
                Map.entry(json.replace("\"contractVersion\":3", "\"contractVersion\":4"), "ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION"),
                Map.entry(json.replace("\"engineId\":\"rules.primary\"", "\"engineId\":12"), "ENGINE_INTELLIGENCE_ENGINE_ID_INVALID"),
                Map.entry(json.replace("\"engineType\":\"RULES\"", "\"engineType\":12"), "ENGINE_INTELLIGENCE_ENGINE_TYPE_INVALID"),
                Map.entry(json.replace("\"generatedAt\":\"2026-06-01T06:00:00Z\"", "\"generatedAt\":12"),
                        "ENGINE_INTELLIGENCE_GENERATED_AT_INVALID")
        );
        for (Map.Entry<String, String> invalid : invalidWires) {
            assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                    .readValue(invalid.getKey(), EngineIntelligenceSummary.class))
                    .hasRootCauseMessage(invalid.getValue());
        }
        String withUnknownChildField = json.replace("{\"engineId\"", "{\"unreviewed\":true,\"engineId\"");
        assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                .readValue(withUnknownChildField, EngineIntelligenceSummary.class))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
    }

    @Test
    void v2RejectsUnknownVersionInvalidOrderDeviceScoreAndReasonMisuse() {
        assertThatThrownBy(() -> v2(4, List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH))))
                .hasMessage("ENGINE_INTELLIGENCE_UNSUPPORTED_CONTRACT_VERSION");
        assertThatThrownBy(() -> v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(), device(List.of(DEVICE_REASON)),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH))))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
        assertThatThrownBy(() -> v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                velocity(), device(List.of(DEVICE_REASON)), device(List.of(DEVICE_REASON)))))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINES_LIMIT_EXCEEDED");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("device.primary", FraudEngineType.VELOCITY,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINE_TYPE_MISMATCH");
        assertThatThrownBy(() -> v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                device(List.of("HIGH_VELOCITY")))))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> v2(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH),
                new EngineIntelligenceEngineResult("device.primary", FraudEngineType.DEVICE_RISK,
                        FraudEngineStatus.AVAILABLE, RiskLevel.LOW,
                        EngineIntelligenceScoreBucket.LOW, List.of(DEVICE_REASON)))))
                .hasMessage("ENGINE_INTELLIGENCE_DEVICE_SCORE_UNCALIBRATED");
    }

    @Test
    void byteBoundaryIsExplicitAndFailClosed() {
        FraudEngineIdentityContract.requireEngineIntelligenceSerializedSize(1);
        FraudEngineIdentityContract.requireEngineIntelligenceSerializedSize(
                FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES);
        for (int invalid : new int[]{0, FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES + 1}) {
            assertThatThrownBy(() -> FraudEngineIdentityContract.requireEngineIntelligenceSerializedSize(invalid))
                    .hasMessage("ENGINE_INTELLIGENCE_PAYLOAD_BYTES_INVALID");
        }
    }

    private static EngineIntelligenceSummary v2(List<EngineIntelligenceEngineResult> engines) {
        return v2(2, engines);
    }

    private static EngineIntelligenceSummary v2(List<EngineIntelligenceEngineResult> engines,
                                                List<EngineIntelligenceDiagnosticSignal> signals) {
        return new EngineIntelligenceSummary(2, EngineIntelligenceTestSupport.GENERATED_AT,
                engines, EngineIntelligenceTestSupport.comparison(), signals, List.of());
    }

    private static EngineIntelligenceSummary v2(int version, List<EngineIntelligenceEngineResult> engines) {
        return new EngineIntelligenceSummary(version, EngineIntelligenceTestSupport.GENERATED_AT,
                engines, EngineIntelligenceTestSupport.comparison(), List.of(), List.of());
    }

    private static EngineIntelligenceEngineResult device(List<String> reasons) {
        return new EngineIntelligenceEngineResult("device.primary", FraudEngineType.DEVICE_RISK,
                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, reasons);
    }

    private static EngineIntelligenceEngineResult velocity() {
        return new EngineIntelligenceEngineResult("velocity.primary", FraudEngineType.VELOCITY,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("VELOCITY_FEATURES_UNAVAILABLE"));
    }
}
