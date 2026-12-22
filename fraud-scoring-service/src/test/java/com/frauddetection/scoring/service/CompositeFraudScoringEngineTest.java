package com.frauddetection.scoring.service;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.features.FraudFeatureContract;
import com.frauddetection.common.events.model.Money;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.domain.MlModelInput;
import com.frauddetection.scoring.domain.MlModelOutput;
import com.frauddetection.scoring.observability.ScoringMetrics;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

class CompositeFraudScoringEngineTest {
    private static final String FEATURE_CONTRACT_VERSION = "2026-05-30.feature-contract.v1";

    @Test
    void shouldUseRuleBasedScoringByDefault() {
        CompositeFraudScoringEngine engine = engine(ScoringMode.RULE_BASED);
        FraudScoringRequest request = lowRiskRequestWithDiagnosticEvidence();

        var result = engine.score(request);

        assertThat(result.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(result.modelName()).isEqualTo("rule-based-engine");
        assertThat(result.scoreDetails()).doesNotContainKey("mlDiagnostics");
    }

    @Test
    void shouldFallbackToRuleBasedWhenMlModeHasNoModelRuntime() {
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        CompositeFraudScoringEngine engine = engine(ScoringMode.ML, new PlaceholderMlModelScoringClient(), new ScoringMetrics(meterRegistry));
        FraudScoringRequest request = FraudScoringRequest.from(TransactionFixtures.enrichedTransaction().build());

        var result = engine.score(request);

        assertThat(result.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(result.modelName()).isEqualTo("rule-based-engine");
        assertThat(result.scoreDetails()).containsKey("mlDiagnostics");
        assertThat(mlDiagnostics(result))
                .containsEntry("fallbackUsed", true)
                .containsEntry("fallbackReasonCode", "ml_runtime_unavailable")
                .containsEntry("mlModelName", null)
                .containsEntry("mlModelVersion", null);
        assertThat(meterRegistry.get("fraud.scoring.fallbacks")
                .tags("mode", "ml", "reason", "no_ml_model_runtime_is_configured_yet")
                .counter()
                .count()).isEqualTo(1.0d);
    }

    @Test
    void shouldComputeShadowMlScoreWithoutChangingFinalDecision() {
        CompositeFraudScoringEngine engine = engine(ScoringMode.SHADOW);
        FraudScoringRequest request = lowRiskRequestWithDiagnosticEvidence();

        var result = engine.score(request);

        assertThat(result.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(result.riskLevel()).isEqualTo(RiskLevel.LOW);
        assertThat(mlDiagnostics(result))
                .containsEntry("mode", "SHADOW")
                .containsEntry("finalDecisionSource", "RULE_BASED")
                .containsEntry("shadowModelName", null)
                .containsEntry("shadowModelVersion", null)
                .containsKey("modelMonitoring");
        assertThat(modelMonitoring(result))
                .containsEntry("mode", "SHADOW")
                .containsEntry("modelName", null)
                .containsEntry("modelVersion", null)
                .containsEntry("finalDecisionSource", "RULE_BASED")
                .containsEntry("modelAvailable", false)
                .containsEntry("mlScore", null)
                .containsEntry("mlRiskLevel", null)
                .containsEntry("mlScoreBucket", "UNAVAILABLE")
                .containsEntry("scoreDelta", null)
                .containsEntry("absoluteScoreDelta", null)
                .containsEntry("decisionDisagreementSample", 0)
                .containsEntry("riskLevelMismatchSample", 0)
                .containsKey("prometheusSamples")
                .containsKey("modelPerformanceByVersion");
    }

    @Test
    void shouldNotReportShadowFallbackWhenMlModelIsAvailable() {
        CompositeFraudScoringEngine engine = engine(ScoringMode.SHADOW, input -> new MlModelOutput(
                true,
                0.42d,
                RiskLevel.LOW,
                "python-logistic-fraud-model",
                "test-version",
                FEATURE_CONTRACT_VERSION,
                "a".repeat(64),
                Instant.now(),
                List.of("LOW_MODEL_RISK"),
                Map.of("modelAvailable", true),
                Map.of("modelAvailable", true),
                null
        ));
        FraudScoringRequest request = lowRiskRequestWithDiagnosticEvidence();

        var result = engine.score(request);

        assertThat(mlDiagnostics(result))
                .containsEntry("shadowModelAvailable", true)
                .containsEntry("shadowModelName", "python-logistic-fraud-model")
                .doesNotContainKey("shadowFallbackReasonCode");
        assertThat(modelMonitoring(result))
                .containsEntry("modelAvailable", true)
                .containsEntry("mlScoreBucket", "0.25-0.50");
    }

    @Test
    void shouldAttachComparisonMetadataWithoutChangingFinalDecision() {
        CompositeFraudScoringEngine engine = engine(ScoringMode.COMPARE);
        FraudScoringRequest request = FraudScoringRequest.from(TransactionFixtures.enrichedTransaction().build());

        var result = engine.score(request);

        assertThat(result.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(mlDiagnostics(result))
                .containsEntry("mode", "COMPARE")
                .containsEntry("finalDecisionSource", "RULE_BASED")
                .containsKey("scoreDelta")
                .containsKey("riskLevelMatch");
        assertThat(modelMonitoring(result))
                .containsEntry("mode", "COMPARE")
                .containsEntry("modelAvailable", false)
                .containsEntry("mlScore", null)
                .containsEntry("mlRiskLevel", null)
                .containsEntry("mlScoreBucket", "UNAVAILABLE")
                .containsEntry("scoreDelta", null)
                .containsEntry("absoluteScoreDelta", null)
                .containsEntry("decisionDisagreementSample", 0)
                .containsEntry("riskLevelMismatchSample", 0);
        assertThat(mlDiagnostics(result))
                .containsEntry("scoreDelta", null)
                .containsEntry("riskLevelMatch", null);
    }

    @Test
    void shouldTrackRiskMismatchAndDisagreementForAvailableCompareModel() {
        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        CompositeFraudScoringEngine engine = engine(ScoringMode.COMPARE, input -> new MlModelOutput(
                true,
                0.95d,
                RiskLevel.CRITICAL,
                "python-logistic-fraud-model",
                "test-version",
                FEATURE_CONTRACT_VERSION,
                "a".repeat(64),
                Instant.now(),
                List.of("MODEL_HIGH_RISK"),
                Map.of("modelAvailable", true),
                Map.of("modelAvailable", true),
                null
        ), new ScoringMetrics(meterRegistry));
        FraudScoringRequest request = lowRiskRequestWithDiagnosticEvidence();

        var result = engine.score(request);

        assertThat(result.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(modelMonitoring(result))
                .containsEntry("modelVersion", "test-version")
                .containsEntry("riskLevelMismatch", true)
                .containsEntry("riskLevelMismatchSample", 1)
                .containsEntry("decisionDisagreementSample", 1);
        assertThat(meterRegistry.get("fraud.scoring.ml.diagnostics.disagreements")
                .tags("mode", "compare", "signal", "decision")
                .counter()
                .count()).isEqualTo(1.0d);
        assertThat(meterRegistry.get("fraud.scoring.ml.diagnostics.disagreements")
                .tags("mode", "compare", "signal", "risk_level")
                .counter()
                .count()).isEqualTo(1.0d);
    }

    @Test
    void primaryEngineSelectionDoesNotChangeFactualSnapshotPropagatedDownstream() {
        FraudScoringRequest request = rapidTransferRequestWithEvidence();
        MlModelScoringClient availableMl = input -> new MlModelOutput(
                true,
                0.82d,
                RiskLevel.HIGH,
                "python-logistic-fraud-model",
                "test-version",
                FEATURE_CONTRACT_VERSION,
                "a".repeat(64),
                Instant.now(),
                List.of("MODEL_HIGH_RISK"),
                Map.of("modelAvailable", true),
                Map.of("modelAvailable", true),
                null
        );

        var rulesPrimary = engine(ScoringMode.RULE_BASED, availableMl).score(
                FraudScoringRequest.from(request.event(), request.sourceLineage(), request.runId())
        );
        var mlPrimary = engine(ScoringMode.ML, availableMl).score(
                FraudScoringRequest.from(request.event(), request.sourceLineage(), request.runId())
        );
        var shadowMode = engine(ScoringMode.SHADOW, availableMl).score(
                FraudScoringRequest.from(request.event(), request.sourceLineage(), request.runId())
        );

        assertThat(rulesPrimary.featureSnapshot()).containsExactlyInAnyOrderEntriesOf(request.featureSnapshot());
        assertThat(mlPrimary.featureSnapshot()).containsExactlyInAnyOrderEntriesOf(request.featureSnapshot());
        assertThat(shadowMode.featureSnapshot()).containsExactlyInAnyOrderEntriesOf(request.featureSnapshot());
        assertThat(rulesPrimary.featureSnapshot().get(FraudFeatureContract.RAPID_TRANSFER_TRANSACTION_IDS))
                .isEqualTo(List.of("rapid-txn-1", "rapid-txn-2"));
    }

    @Test
    void deeplyFreezesResultDetailsFeatureSnapshotAndExplanationMetadata() {
        List<Object> mutableDetailValues = new ArrayList<>(List.of("private-detail"));
        Map<String, Object> mutableDetail = new HashMap<>();
        mutableDetail.put("signals", mutableDetailValues);
        Map<String, Object> mutableDetails = new HashMap<>();
        mutableDetails.put("nested", mutableDetail);

        List<Object> mutableFeatureValues = new ArrayList<>(List.of("private-feature"));
        Map<String, Object> mutableFeature = new HashMap<>();
        mutableFeature.put("signals", mutableFeatureValues);
        Map<String, Object> mutableFeatureSnapshot = new HashMap<>();
        mutableFeatureSnapshot.put("nested", mutableFeature);

        List<Object> mutableExplanationValues = new ArrayList<>(List.of("private-explanation"));
        Map<String, Object> mutableExplanation = new HashMap<>();
        mutableExplanation.put("signals", mutableExplanationValues);
        Map<String, Object> mutableExplanationMetadata = new HashMap<>();
        mutableExplanationMetadata.put("nested", mutableExplanation);

        var result = new com.frauddetection.scoring.domain.FraudScoreResult(
                0.21d,
                RiskLevel.LOW,
                "RULE_BASED",
                "rule-based-engine",
                "2.0.0",
                null,
                Instant.parse("2026-06-01T10:00:00Z"),
                List.of("BASELINE"),
                mutableDetails,
                mutableFeatureSnapshot,
                mutableExplanationMetadata,
                false,
                List.of(),
                null
        );

        mutableDetailValues.add("late-detail");
        mutableDetail.put("late", true);
        mutableDetails.put("late", true);
        mutableFeatureValues.add("late-feature");
        mutableFeature.put("late", true);
        mutableFeatureSnapshot.put("late", true);
        mutableExplanationValues.add("late-explanation");
        mutableExplanation.put("late", true);
        mutableExplanationMetadata.put("late", true);

        Map<?, ?> frozenDetail = (Map<?, ?>) result.scoreDetails().get("nested");
        List<?> frozenDetailValues = (List<?>) frozenDetail.get("signals");
        Map<?, ?> frozenFeature = (Map<?, ?>) result.featureSnapshot().get("nested");
        List<?> frozenFeatureValues = (List<?>) frozenFeature.get("signals");
        Map<?, ?> frozenExplanation = (Map<?, ?>) result.explanationMetadata().get("nested");
        List<?> frozenExplanationValues = (List<?>) frozenExplanation.get("signals");

        assertThat(frozenDetailValues).isEqualTo(List.of("private-detail"));
        assertThat(frozenFeatureValues).isEqualTo(List.of("private-feature"));
        assertThat(frozenExplanationValues).isEqualTo(List.of("private-explanation"));
        assertThat(result.scoreDetails()).doesNotContainKey("late");
        assertThat(result.featureSnapshot()).doesNotContainKey("late");
        assertThat(result.explanationMetadata()).doesNotContainKey("late");
        assertThatThrownBy(frozenDetail::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenDetailValues::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenFeature::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenFeatureValues::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenExplanation::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(frozenExplanationValues::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThat(result.toString()).doesNotContain("private-detail", "private-feature", "private-explanation");
    }

    private CompositeFraudScoringEngine engine(ScoringMode mode) {
        return engine(mode, new PlaceholderMlModelScoringClient(), new ScoringMetrics(new SimpleMeterRegistry()));
    }

    private CompositeFraudScoringEngine engine(ScoringMode mode, MlModelScoringClient mlModelScoringClient) {
        return engine(mode, mlModelScoringClient, new ScoringMetrics(new SimpleMeterRegistry()));
    }

    private CompositeFraudScoringEngine engine(ScoringMode mode, MlModelScoringClient mlModelScoringClient, ScoringMetrics scoringMetrics) {
        ScoringProperties properties = new ScoringProperties(0.75d, 0.90d, mode);
        return new CompositeFraudScoringEngine(
                new RuleBasedFraudScoringEngine(properties),
                new MlFraudScoringEngine(mlModelScoringClient, scoringMetrics),
                properties,
                scoringMetrics
        );
    }

    private FraudScoringRequest lowRiskRequestWithDiagnosticEvidence() {
        TransactionEnrichedEvent base = TransactionFixtures.enrichedTransaction().build();
        return FraudScoringRequest.from(new TransactionEnrichedEvent(
                base.eventId(),
                base.transactionId(),
                base.correlationId(),
                base.customerId(),
                base.accountId(),
                base.createdAt(),
                base.transactionTimestamp(),
                new Money(new BigDecimal("1500.00"), "PLN"),
                base.merchantInfo(),
                base.deviceInfo(),
                base.locationInfo(),
                base.customerContext(),
                Map.ofEntries(
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.RECENT_TRANSACTION_COUNT, 1),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, "PT1M"),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE, 1.0d),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.RECENT_AMOUNT_SUM_PLN, new BigDecimal("1500.00")),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.RECENT_AMOUNT_SUM_WINDOW, "PT1M"),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.CURRENT_TRANSACTION_AMOUNT_PLN, new BigDecimal("1500.00")),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.MERCHANT_FREQUENCY_7D, 1),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.DEVICE_NOVELTY, false),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.COUNTRY_MISMATCH, false),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.PROXY_OR_VPN_DETECTED, false),
                        Map.entry(com.frauddetection.common.events.features.FraudFeatureContract.CURRENCY, "PLN")
                )
        ));
    }

    private FraudScoringRequest rapidTransferRequestWithEvidence() {
        TransactionEnrichedEvent base = TransactionFixtures.enrichedTransaction().build();
        return FraudScoringRequest.from(new TransactionEnrichedEvent(
                base.eventId(),
                base.transactionId(),
                base.correlationId(),
                base.customerId(),
                base.accountId(),
                base.createdAt(),
                base.transactionTimestamp(),
                new Money(new BigDecimal("10000.00"), "PLN"),
                base.merchantInfo(),
                base.deviceInfo(),
                base.locationInfo(),
                base.customerContext(),
                Map.ofEntries(
                        Map.entry(FraudFeatureContract.RECENT_TRANSACTION_COUNT, 2),
                        Map.entry(FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, "PT1M"),
                        Map.entry(FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE, 2.0d),
                        Map.entry(FraudFeatureContract.RECENT_AMOUNT_SUM_PLN, new BigDecimal("20000.00")),
                        Map.entry(FraudFeatureContract.RECENT_AMOUNT_SUM_WINDOW, "PT1M"),
                        Map.entry(FraudFeatureContract.CURRENT_TRANSACTION_AMOUNT_PLN, new BigDecimal("10000.00")),
                        Map.entry(FraudFeatureContract.RAPID_TRANSFER_TRANSACTION_IDS, List.of("rapid-txn-1", "rapid-txn-2")),
                        Map.entry(FraudFeatureContract.MERCHANT_FREQUENCY_7D, 1),
                        Map.entry(FraudFeatureContract.DEVICE_NOVELTY, false),
                        Map.entry(FraudFeatureContract.COUNTRY_MISMATCH, false),
                        Map.entry(FraudFeatureContract.PROXY_OR_VPN_DETECTED, false),
                        Map.entry(FraudFeatureContract.CURRENCY, "PLN")
                )
        ));
    }

    @SuppressWarnings("unchecked")
    private java.util.Map<String, Object> mlDiagnostics(com.frauddetection.scoring.domain.FraudScoreResult result) {
        return (java.util.Map<String, Object>) result.scoreDetails().get("mlDiagnostics");
    }

    @SuppressWarnings("unchecked")
    private java.util.Map<String, Object> modelMonitoring(com.frauddetection.scoring.domain.FraudScoreResult result) {
        return (java.util.Map<String, Object>) mlDiagnostics(result).get("modelMonitoring");
    }
}
