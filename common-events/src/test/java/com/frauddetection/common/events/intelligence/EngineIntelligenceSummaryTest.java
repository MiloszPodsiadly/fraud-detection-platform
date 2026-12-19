package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.node.ObjectNode;

import java.lang.reflect.RecordComponent;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceSummaryTest {

    @Test
    void canonicalSummaryHasExactlySixOrderedSlotsAndNoNestedVersionSelector() throws Exception {
        EngineIntelligenceSummary summary = EngineIntelligenceTestSupport.summary();
        String encoded = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);

        assertThat(summary.engines()).extracting(EngineIntelligenceEngineResult::engineId)
                .containsExactlyElementsOf(FraudEngineIdentityContract.engineOrder());
        assertThat(Arrays.stream(EngineIntelligenceSummary.class.getRecordComponents()).map(RecordComponent::getName))
                .doesNotContain("contractVersion");
        assertThat(encoded).doesNotContain("contractVersion");
    }

    @Test
    void oldNestedVersionSelectorIsRejectedByStrictWireDecoder() throws Exception {
        String canonical = EngineIntelligenceTestSupport.objectMapper()
                .writeValueAsString(EngineIntelligenceTestSupport.summary());
        String legacy = canonical.replaceFirst("\\{", "{\"contractVersion\":3,");

        assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                .readValue(legacy, EngineIntelligenceSummary.class))
                .isInstanceOf(RuntimeException.class);
    }

    @Test
    void summaryDefensivelyCopiesListsAndRejectsNullEntries() {
        List<EngineIntelligenceEngineResult> engines = new ArrayList<>(EngineIntelligenceTestSupport.summary().engines());
        EngineIntelligenceSummary summary = new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, engines,
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of());
        engines.clear();

        assertThat(summary.engines()).hasSize(6);
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT,
                Arrays.asList((EngineIntelligenceEngineResult) null),
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .isInstanceOf(NullPointerException.class);
    }

    @Test
    void rulesVersusMlComparisonIdentityIsFixedAndOrdered() {
        EngineIntelligenceComparison comparison = EngineIntelligenceTestSupport.comparison();
        assertThat(comparison.comparisonType()).isEqualTo(EngineIntelligenceComparisonType.RULES_VS_ML);
        assertThat(comparison.comparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThatThrownBy(() -> new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "velocity.primary"),
                EngineIntelligenceAgreementStatus.INSUFFICIENT_DATA,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE))
                .hasMessage("ENGINE_INTELLIGENCE_COMPARISON_ENGINE_IDS_INVALID");
    }

    @Test
    void rejectsMissingDuplicateOrReorderedSlots() {
        List<EngineIntelligenceEngineResult> canonical = EngineIntelligenceTestSupport.summary().engines();
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, canonical.subList(0, 5),
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_REQUIRED_ENGINES_MISSING");
        List<EngineIntelligenceEngineResult> duplicate = new ArrayList<>(canonical);
        duplicate.set(5, duplicate.get(4));
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, duplicate,
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_DUPLICATE_ENGINE_ID");
        List<EngineIntelligenceEngineResult> reordered = new ArrayList<>(canonical);
        java.util.Collections.swap(reordered, 2, 3);
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, reordered,
                EngineIntelligenceTestSupport.comparison(), List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINE_ORDER_INVALID");
    }

    @Test
    void rejectsComparisonContradictingAvailableRulesAndMlRisk() {
        List<EngineIntelligenceEngineResult> engines = EngineIntelligenceTestSupport.completeEngineInventory(List.of(
                EngineIntelligenceTestSupport.rulesEngine(),
                EngineIntelligenceTestSupport.mlEngine(RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW)));
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, engines,
                new EngineIntelligenceComparison(EngineIntelligenceComparisonType.RULES_VS_ML,
                        List.of("rules.primary", "ml.python.primary"), EngineIntelligenceAgreementStatus.AGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL, EngineIntelligenceScoreDeltaBucket.LARGE),
                List.of(), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_COMPARISON_RISK_MISMATCH_INCONSISTENT");
    }

    @Test
    void acceptsTruthfulSkippedSlotsWithoutReasonOrObservation() {
        EngineIntelligenceSummary summary = EngineIntelligenceTestSupport.summary();
        for (EngineIntelligenceEngineResult skipped : summary.engines().subList(2, 6)) {
            assertThat(skipped.status()).isEqualTo(FraudEngineStatus.SKIPPED);
            assertThat(skipped.riskLevel()).isNull();
            assertThat(skipped.scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
            assertThat(skipped.reasonCodes()).isEmpty();
            assertThat(skipped.modelIdentity()).isNull();
        }
        assertThat(summary.diagnosticSignals()).extracting(EngineIntelligenceDiagnosticSignal::engineId)
                .doesNotContain("velocity.primary", "device.primary", "merchant.primary", "graph.primary");
    }

    @Test
    void skippedSlotsCannotCarryReasonCodesOrDiagnosticSignals() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("velocity.primary", FraudEngineType.VELOCITY,
                FraudEngineStatus.SKIPPED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("VELOCITY_FEATURES_UNAVAILABLE")))
                .hasMessage("ENGINE_INTELLIGENCE_SKIPPED_ENGINE_HAS_OBSERVATIONS");

        List<EngineIntelligenceEngineResult> engines = EngineIntelligenceTestSupport.summary().engines();
        assertThatThrownBy(() -> new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, engines, EngineIntelligenceTestSupport.comparison(),
                List.of(new EngineIntelligenceDiagnosticSignal("velocity.primary", FraudEngineType.VELOCITY,
                        FraudEngineStatus.UNAVAILABLE, EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL,
                        null, EngineIntelligenceScoreBucket.UNAVAILABLE, "VELOCITY_FEATURES_UNAVAILABLE")), List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_SKIPPED_ENGINE_HAS_OBSERVATIONS");
    }

    @Test
    void strictDecoderRejectsCleanSkippedRequiredRulesAndMlSlots() throws Exception {
        String canonical = EngineIntelligenceTestSupport.objectMapper()
                .writeValueAsString(EngineIntelligenceTestSupport.summary());
        for (int engineIndex : List.of(0, 1)) {
            ObjectNode summary = (ObjectNode) EngineIntelligenceTestSupport.objectMapper().readTree(canonical);
            ObjectNode engine = (ObjectNode) summary.path("engines").get(engineIndex);
            engine.put("status", FraudEngineStatus.SKIPPED.name());
            engine.putNull("riskLevel");
            engine.put("scoreBucket", EngineIntelligenceScoreBucket.UNAVAILABLE.name());
            engine.putArray("reasonCodes");
            engine.remove("modelIdentity");

            assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                    .readValue(summary.toString(), EngineIntelligenceSummary.class))
                    .hasRootCauseMessage("ENGINE_INTELLIGENCE_REQUIRED_ENGINE_SKIPPED");
        }
    }

    @Test
    void acceptsOnlyTruthfulUncalibratedCandidateDiagnostics() throws Exception {
        var engines = new ArrayList<>(EngineIntelligenceTestSupport.summary().engines());
        engines.set(4, new EngineIntelligenceEngineResult("merchant.primary", FraudEngineType.MERCHANT_RISK,
                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW")));
        engines.set(5, new EngineIntelligenceEngineResult("graph.primary", FraudEngineType.GRAPH_RISK,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("GRAPH_PROVIDER_NOT_CONFIGURED")));
        EngineIntelligenceSummary candidate = new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, engines, EngineIntelligenceTestSupport.comparison(),
                List.of(
                        new EngineIntelligenceDiagnosticSignal("merchant.primary", FraudEngineType.MERCHANT_RISK,
                                FraudEngineStatus.DEGRADED, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "MERCHANT_FIRST_OBSERVED_IN_WINDOW"),
                        new EngineIntelligenceDiagnosticSignal("graph.primary", FraudEngineType.GRAPH_RISK,
                                FraudEngineStatus.UNAVAILABLE, EngineIntelligenceSignalCategory.DIAGNOSTIC_SIGNAL,
                                null, EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_PROVIDER_NOT_CONFIGURED")),
                List.of());
        String json = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(candidate);
        assertThat(EngineIntelligenceTestSupport.objectMapper().readValue(json, EngineIntelligenceSummary.class))
                .isEqualTo(candidate);
    }

    @Test
    void rejectsUnknownFieldsWrongTypesAndNonCanonicalTimestamps() throws Exception {
        String json = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(EngineIntelligenceTestSupport.summary());
        for (String invalid : List.of(
                json.replaceFirst("\\{", "{\"futureField\":true,"),
                json.replace("\"engineType\":\"RULES\"", "\"engineType\":12"),
                json.replace("2026-06-01T06:00:00Z", "2026-06-01T08:00:00+02:00"),
                json.replace("\"riskLevel\":\"HIGH\"", "\"riskLevel\":1"))) {
            assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                    .readValue(invalid, EngineIntelligenceSummary.class))
                    .isInstanceOf(RuntimeException.class);
        }
        ObjectNode payload = (ObjectNode) EngineIntelligenceTestSupport.objectMapper().readTree(json);
        ((ObjectNode) payload.get("engines").get(0)).put("futureField", true);
        assertThatThrownBy(() -> EngineIntelligenceTestSupport.objectMapper()
                .readValue(payload.toString(), EngineIntelligenceSummary.class))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
    }

    @Test
    void comparisonHasNoConstructorThatSynthesizesIdentity() {
        assertThat(Arrays.stream(EngineIntelligenceComparison.class.getDeclaredConstructors())
                .mapToInt(constructor -> constructor.getParameterTypes().length))
                .containsExactly(5);
    }
}
