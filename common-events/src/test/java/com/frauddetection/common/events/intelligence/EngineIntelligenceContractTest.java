package com.frauddetection.common.events.intelligence;

import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class EngineIntelligenceContractTest {
    private static final String DEVICE_REASON = "DEVICE_SCORE_NOT_CALIBRATED";

    @Test
    void oneImmutableIdentityDefinitionContainsExactlySixOrderedEngineTypes() {
        var definition = FraudEngineIdentityContract.definition();
        assertThat(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_ENGINES).isEqualTo(6);
        assertThat(definition.engineOrder()).containsExactly("rules.primary", "ml.python.primary", "velocity.primary",
                "device.primary", "merchant.primary", "graph.primary");
        assertThat(definition.engineTypes().values()).containsExactly(FraudEngineType.RULES, FraudEngineType.ML_MODEL,
                FraudEngineType.VELOCITY, FraudEngineType.DEVICE_RISK, FraudEngineType.MERCHANT_RISK,
                FraudEngineType.GRAPH_RISK);
        assertThat(definition.comparisonEngineIds()).containsExactly("rules.primary", "ml.python.primary");
        assertThat(definition.requiredScoringExecutionEngineIds()).containsExactly("rules.primary");
        assertThat(definition.engineOrder()).isUnmodifiable();
        assertThat(definition.engineTypes()).isUnmodifiable();
    }

    @Test
    void canonicalSummaryRoundTripsWithinTheByteBudget() throws Exception {
        EngineIntelligenceSummary summary = EngineIntelligenceTestSupport.summary();
        String json = EngineIntelligenceTestSupport.objectMapper().writeValueAsString(summary);
        EngineIntelligenceSummary decoded = EngineIntelligenceTestSupport.objectMapper()
                .readValue(json, EngineIntelligenceSummary.class);

        assertThat(decoded).isEqualTo(summary);
        assertThat(EngineIntelligenceTestSupport.objectMapper().writeValueAsString(decoded)).isEqualTo(json);
        assertThat(json.getBytes(StandardCharsets.UTF_8).length)
                .isLessThanOrEqualTo(FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES);
    }

    @Test
    void acceptsBoundedDeviceDiagnosticsWithoutRiskOrScore() {
        List<String> reasons = List.of("DEVICE_NOVELTY_NOT_SEEN_IN_WINDOW", "DEVICE_SWITCH_OBSERVED",
                "DEVICE_SHARED_DEVICE_UNSUPPORTED_SOURCE", "DEVICE_COUNTRY_MISMATCH_UNSUPPORTED_SOURCE",
                "DEVICE_PROXY_OR_VPN_UNSUPPORTED_SOURCE");
        var device = new EngineIntelligenceEngineResult("device.primary", FraudEngineType.DEVICE_RISK,
                FraudEngineStatus.DEGRADED, null, EngineIntelligenceScoreBucket.UNAVAILABLE, reasons);
        var signals = reasons.stream().map(reason -> new EngineIntelligenceDiagnosticSignal(
                "device.primary", FraudEngineType.DEVICE_RISK, FraudEngineStatus.DEGRADED,
                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, reason)).toList();
        List<EngineIntelligenceEngineResult> engines = new ArrayList<>(EngineIntelligenceTestSupport.summary().engines());
        engines.set(3, device);

        EngineIntelligenceSummary summary = new EngineIntelligenceSummary(
                EngineIntelligenceTestSupport.GENERATED_AT, engines,
                EngineIntelligenceTestSupport.comparison(), signals, List.of());
        assertThat(summary.engines().get(3).reasonCodes()).containsExactlyElementsOf(reasons);
        assertThat(summary.diagnosticSignals()).containsExactlyElementsOf(signals);
        assertThat(summary.engines().get(3).riskLevel()).isNull();
        assertThat(summary.engines().get(3).scoreBucket()).isEqualTo(EngineIntelligenceScoreBucket.UNAVAILABLE);
    }

    @Test
    void candidateEnginesPermitOnlyOwnedInformativeDiagnosticStates() {
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("merchant.primary", FraudEngineType.MERCHANT_RISK,
                FraudEngineStatus.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW,
                List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW")))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_STATUS_INVALID");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("graph.primary", FraudEngineType.GRAPH_RISK,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("MERCHANT_SCORE_NOT_CALIBRATED")))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("merchant.primary", FraudEngineType.MERCHANT_RISK,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE,
                List.of("MERCHANT_FIRST_OBSERVED_IN_WINDOW")))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_REASON_STATUS_INCONSISTENT");
        assertThatThrownBy(() -> new EngineIntelligenceDiagnosticSignal("graph.primary", FraudEngineType.GRAPH_RISK,
                FraudEngineStatus.UNAVAILABLE, EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, "GRAPH_PROVIDER_NOT_CONFIGURED"))
                .hasMessage("ENGINE_INTELLIGENCE_CANDIDATE_DIAGNOSTIC_SIGNAL_CATEGORY_INVALID");
    }

    @Test
    void reasonCodesRemainBoundToTheirEngineAndDeviceCannotClaimCalibratedScore() {
        assertThatThrownBy(() -> EngineIntelligenceTestSupport.rulesEngine(List.of(DEVICE_REASON)))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("velocity.primary", FraudEngineType.VELOCITY,
                FraudEngineStatus.AVAILABLE, RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH,
                List.of("DEVICE_NOVELTY")))
                .hasMessage("ENGINE_INTELLIGENCE_REASON_CODE_NOT_ALLOWED_FOR_ENGINE");
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("device.primary", FraudEngineType.DEVICE_RISK,
                FraudEngineStatus.AVAILABLE, RiskLevel.LOW, EngineIntelligenceScoreBucket.LOW, List.of(DEVICE_REASON)))
                .hasMessage("ENGINE_INTELLIGENCE_DEVICE_SCORE_UNCALIBRATED");
    }

    @Test
    void identityContractEnforcesExactEngineTypePairs() {
        assertThat(FraudEngineIdentityContract.expectedTypeFor("merchant.primary"))
                .contains(FraudEngineType.MERCHANT_RISK);
        assertThat(FraudEngineIdentityContract.isKnownEngineId("future.primary")).isFalse();
        assertThatThrownBy(() -> new EngineIntelligenceEngineResult("device.primary", FraudEngineType.VELOCITY,
                FraudEngineStatus.UNAVAILABLE, null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()))
                .hasMessage("ENGINE_INTELLIGENCE_ENGINE_TYPE_MISMATCH");
    }
}
