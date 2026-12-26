package com.frauddetection.scoring.engine.velocity;

import com.frauddetection.common.events.engine.FraudEngineConfidence;
import com.frauddetection.common.events.engine.FraudEngineEvidenceType;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.features.FraudFeatureContract;
import com.frauddetection.common.events.features.FraudFeatureThresholdContract;
import com.frauddetection.common.events.features.VelocityFeatureContract;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.context.ScoringContext;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecordCodec;
import com.frauddetection.scoring.features.FeatureSnapshotReaderFactory;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceScope;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.math.BigDecimal;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class VelocitySignalEngineTest {
    private static final Instant RECEIVED_AT = Instant.parse("2026-05-30T10:00:00Z");

    private final VelocitySignalEngine engine = new VelocitySignalEngine(new FeatureSnapshotReaderFactory());

    @Test
    void descriptorDeclaresOptionalDiagnosticVelocityEngine() {
        assertThat(engine.descriptor().engineId()).isEqualTo(FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID);
        assertThat(engine.descriptor().engineType()).isEqualTo(FraudEngineType.VELOCITY);
        assertThat(engine.descriptor().engineLanguage()).isEqualTo("java");
        assertThat(engine.descriptor().version()).isEqualTo("velocity-v1");
        assertThat(engine.descriptor().required()).isFalse();
    }

    @Test
    void rapidBurstWithHighRateProducesCriticalDiagnosticSignal() {
        var result = engine.evaluate(context(producerSnapshot(5, "25000.00")));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.AVAILABLE);
        assertThat(result.score()).isEqualTo(0.95d);
        assertThat(result.riskLevel()).isEqualTo(RiskLevel.CRITICAL);
        assertThat(result.confidence()).isEqualTo(FraudEngineConfidence.UNKNOWN);
        assertThat(result.reasonCodes()).containsExactly(
                "RAPID_PLN_20K_BURST",
                "TRANSACTION_VELOCITY"
        );
        assertThat(result.reasonCodes()).doesNotContain("RECENT_TRANSACTION_SPIKE");
        assertThat(result.contributions()).hasSize(2);
        assertThat(result.contributions()).extracting("value").containsOnlyNulls();
        assertThat(result.evidence()).hasSize(2);
        assertThat(result.evidence()).extracting("evidenceType").containsOnly(FraudEngineEvidenceType.VELOCITY_SIGNAL);
        assertThat(flatten(result)).doesNotContain("25000", "txn-", "cust-", "acct-", "card-");
    }

    @Test
    void retainedScoreTableBranchesAreReachableThroughProducerShapedFacts() {
        assertAvailable(producerSnapshot(5, "20000.00"), 0.95d, RiskLevel.CRITICAL);
        assertAvailable(producerSnapshot(2, "20000.00"), 0.80d, RiskLevel.HIGH);
        assertAvailable(producerSnapshot(5, "100.00"), 0.75d, RiskLevel.HIGH);
        assertAvailable(producerSnapshot(1, "20000.00"), 0.50d, RiskLevel.MEDIUM);
        assertAvailable(producerSnapshot(1, "100.00"), 0.10d, RiskLevel.LOW);
    }

    @Test
    void removedDeadBranchHasNoRemainingVelocityReasonOrScore() {
        var highAmountAndHighRate = engine.evaluate(context(producerSnapshot(5, "20000.00")));

        assertThat(highAmountAndHighRate.score()).isNotEqualTo(0.70d);
        assertThat(highAmountAndHighRate.reasonCodes()).doesNotContain("RECENT_TRANSACTION_SPIKE");
    }

    @Test
    void velocityScoreIsMonotonicAcrossCanonicalProducerSignals() {
        double baseline = score(producerSnapshot(1, "100.00"));
        double highAmount = score(producerSnapshot(1, "20000.00"));
        double highRate = score(producerSnapshot(5, "100.00"));
        double rapidBurst = score(producerSnapshot(2, "20000.00"));
        double rapidBurstAndHighRate = score(producerSnapshot(5, "20000.00"));

        assertThat(highAmount).isGreaterThanOrEqualTo(baseline);
        assertThat(highRate).isGreaterThanOrEqualTo(highAmount);
        assertThat(rapidBurst).isGreaterThanOrEqualTo(highRate);
        assertThat(rapidBurstAndHighRate).isGreaterThanOrEqualTo(rapidBurst);
    }

    @Test
    void missingOnlyVelocityFeatureIsUnavailable() {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.remove(FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE);

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.UNAVAILABLE);
        assertThat(result.score()).isNull();
        assertThat(result.riskLevel()).isNull();
        assertThat(result.confidence()).isEqualTo(FraudEngineConfidence.UNKNOWN);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURES_UNAVAILABLE");
        assertThat(result.reasonCodes()).containsExactly("VELOCITY_FEATURES_UNAVAILABLE");
    }

    @Test
    void missingWindowIsUnavailable() {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.remove(FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW);

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.UNAVAILABLE);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURES_UNAVAILABLE");
    }

    @Test
    void invalidTypeTakesPrecedenceOverMissing() {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.put(FraudFeatureContract.RECENT_AMOUNT_SUM_PLN, "25000.00");
        featureSnapshot.remove(FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE);

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.score()).isNull();
        assertThat(result.riskLevel()).isNull();
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURE_TYPE_INVALID");
    }

    @Test
    void invalidDomainTakesPrecedenceOverMissing() {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.put(FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE, Double.NaN);
        featureSnapshot.remove(FraudFeatureContract.RECENT_AMOUNT_SUM_PLN);

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
    }

    @ParameterizedTest
    @ValueSource(strings = {"PT60S", "PT59S", "PT2M", "PT1H", "PT24H", "PT0S", "PT-1S", "not-a-duration"})
    void nonCanonicalWindowIsDegradedInvalidValue(String window) {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.put(FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, window);

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(result.score()).isNull();
        assertThat(result.riskLevel()).isNull();
    }

    @Test
    void oversizedWindowTextIsRejectedBeforeDurationParsing() {
        Map<String, Object> featureSnapshot = producerSnapshot(5, "25000.00");
        featureSnapshot.put(FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, "P" + "1".repeat(40) + "D");

        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
    }

    @Test
    void invalidDomainValuesAreDegraded() {
        assertThat(engine.evaluate(context(snapshot(-1, "PT1M", "100.00", 1.0d))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(engine.evaluate(context(snapshot(1, "PT1M", "-0.01", 1.0d))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(engine.evaluate(context(snapshot(1, "PT1M", "100.00", -1.0d))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(engine.evaluate(context(snapshot(1, "PT1M", "100.00", Double.NaN))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(engine.evaluate(context(snapshot(1, "PT1M", "100.00", Double.POSITIVE_INFINITY))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
        assertThat(engine.evaluate(context(snapshot(1, "PT1M", "100.00", Double.NEGATIVE_INFINITY))).statusReason())
                .isEqualTo("VELOCITY_FEATURE_VALUE_INVALID");
    }

    @Test
    void inconsistentCountWindowRateRelationshipIsDegraded() {
        var result = engine.evaluate(context(snapshot(1, "PT1M", "0.00", 100.0d)));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.DEGRADED);
        assertThat(result.statusReason()).isEqualTo("VELOCITY_FEATURES_INCONSISTENT");
    }

    @Test
    void zeroFactsAreValidZero() {
        var result = engine.evaluate(context(snapshot(0, "PT1M", "0.00", -0.0d)));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.AVAILABLE);
        assertThat(result.score()).isEqualTo(0.10d);
        assertThat(result.riskLevel()).isEqualTo(RiskLevel.LOW);
    }

    @Test
    void postPublicationEvaluationReusesTheSealedPreScoreSnapshotAndKeepsItsTimeBasis() {
        Map<String, Object> snapshot = producerSnapshot(5, "25000.00");
        snapshot.put(FraudFeatureContract.RAPID_TRANSFER_TRANSACTION_IDS, "txn-secret");
        PrivateBaselineEvaluationRecord baseline = baseline(snapshot);
        Instant acknowledgedAt = baseline.scoredCreatedAt().plusSeconds(2);
        Instant startedAt = acknowledgedAt.plusSeconds(1);
        Instant evaluatedAt = startedAt.plusSeconds(2);

        var result = engine.evaluatePostPublicationSnapshot(baseline, acknowledgedAt, startedAt, evaluatedAt);

        assertThat(result.cutoffAt()).isEqualTo(baseline.scoredCreatedAt());
        assertThat(result.inputAvailableAt()).isEqualTo(baseline.inputAvailableAt());
        assertThat(result.publicationAcknowledgedAt()).isEqualTo(acknowledgedAt);
        assertThat(result.evaluationStartedAt()).isEqualTo(startedAt);
        assertThat(result.evaluatedAt()).isEqualTo(evaluatedAt);
        assertThat(result.status()).isEqualTo(VelocitySignalEngine.PostPublicationSnapshotStatus.AVAILABLE);
        assertThat(result.category()).isEqualTo(VelocitySignalEngine.PostPublicationSnapshotCategory.RAPID_BURST_AND_HIGH_RATE);
        assertThat(result.reasonCodes()).containsExactly("RAPID_PLN_20K_BURST", "TRANSACTION_VELOCITY");
        assertThat(result.toString()).doesNotContain("txn-secret", "0.95");
        assertThatThrownBy(() -> engine.evaluatePostPublicationSnapshot(baseline,
                baseline.scoredCreatedAt().minusMillis(1), startedAt, evaluatedAt))
                .hasMessage("VELOCITY_POSTPUBLICATION_SNAPSHOT_BINDING_INVALID");
    }

    @Test
    void authoritativeThresholdsAndWindowComeFromSharedFeatureContract() {
        assertThat(VelocityFeatureContract.CANONICAL_RECENT_TRANSACTION_COUNT_WINDOW_TEXT).isEqualTo("PT1M");
        assertThat(FraudFeatureThresholdContract.RAPID_TRANSFER_MIN_COUNT).isEqualTo(2);
        assertThat(FraudFeatureThresholdContract.RAPID_TRANSFER_PLN_THRESHOLD).isEqualByComparingTo("20000");
    }

    private void assertAvailable(Map<String, Object> featureSnapshot, double score, RiskLevel riskLevel) {
        var result = engine.evaluate(context(featureSnapshot));

        assertThat(result.status()).isEqualTo(FraudEngineStatus.AVAILABLE);
        assertThat(result.score()).isEqualTo(score);
        assertThat(result.riskLevel()).isEqualTo(riskLevel);
        assertThat(result.score()).isBetween(0.0d, 1.0d);
        assertThat(result.confidence()).isEqualTo(FraudEngineConfidence.UNKNOWN);
    }

    private double score(Map<String, Object> featureSnapshot) {
        return engine.evaluate(context(featureSnapshot)).score();
    }

    private ScoringContext context(Map<String, Object> featureSnapshot) {
        var event = TransactionFixtures.enrichedTransaction().build();
        return new ScoringContext(event, featureSnapshot, ScoringMode.ML, event.correlationId(), RECEIVED_AT);
    }

    private Map<String, Object> producerSnapshot(int count, String amountPln) {
        return snapshot(count, "PT1M", amountPln, (double) count);
    }

    private Map<String, Object> snapshot(int count, String window, String amountPln, double velocityPerMinute) {
        Map<String, Object> snapshot = new HashMap<>();
        snapshot.put(FraudFeatureContract.RECENT_TRANSACTION_COUNT, count);
        snapshot.put(FraudFeatureContract.RECENT_TRANSACTION_COUNT_WINDOW, window);
        snapshot.put(FraudFeatureContract.RECENT_AMOUNT_SUM_PLN, new BigDecimal(amountPln));
        snapshot.put(FraudFeatureContract.TRANSACTION_VELOCITY_PER_MINUTE, velocityPerMinute);
        snapshot.put(FraudFeatureContract.RAPID_TRANSFER_TRANSACTION_IDS, "txn-secret");
        return snapshot;
    }

    private PrivateBaselineEvaluationRecord baseline(Map<String, Object> featureSnapshot) {
        TransactionEnrichedEvent template = TransactionFixtures.enrichedTransaction().build();
        TransactionEnrichedEvent input = new TransactionEnrichedEvent(template.eventId(), template.transactionId(),
                template.correlationId(), template.customerId(), template.accountId(), template.createdAt(),
                template.transactionTimestamp(), template.transactionAmount(), template.merchantInfo(), template.deviceInfo(),
                template.locationInfo(), template.customerContext(), featureSnapshot);
        TransactionScoredEvent scored = TransactionFixtures.scoredTransaction()
                .withFeatureSnapshot(featureSnapshot).build();
        Instant capturedAt = scored.createdAt().minusMillis(1);
        Instant inputAvailableAt = scored.createdAt().minusSeconds(10);
        String inputCommitment = PrivateBaselineEvaluationRecordCodec.featureSnapshotCommitment(input);
        FraudScoreResult result = new FraudScoreResult(scored.fraudScore(), scored.riskLevel(), scored.scoringStrategy(),
                scored.modelName(), scored.modelVersion(), null, scored.inferenceTimestamp(), scored.reasonCodes(),
                Map.of(), scored.featureSnapshot(), Map.of(), scored.alertRecommended(), scored.scoringEvidence(), null);
        PrivateBaselineEvaluationRecord.BaselineOutput output = new PrivateBaselineEvaluationRecord.BaselineOutput(
                result.fraudScore(), result.riskLevel(), result.scoringStrategy(), result.modelName(), result.modelVersion(),
                result.featureContractVersion(), result.modelArtifactSha256(), result.inferenceTimestamp(), result.reasonCodes(),
                result.alertRecommended(), result.scoringEvidence());
        var rules = new PrivateBaselineEvaluationRecord.EngineEvaluation("rules.primary", FraudEngineType.RULES,
                ScoringMode.RULE_BASED, OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY, "rules-v1", inputCommitment,
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, capturedAt.minusSeconds(2),
                capturedAt.minusSeconds(1), output);
        var ml = new PrivateBaselineEvaluationRecord.EngineEvaluation("ml.python.primary", FraudEngineType.ML_MODEL,
                ScoringMode.RULE_BASED, null, null, inputCommitment,
                PrivateBaselineEvaluationRecord.EvaluationStatus.NOT_EXECUTED, null, null, null);
        SourceLineage authorization = mock(SourceLineage.class);
        SourceScope source = new SourceScope("issuer", "institution", "source", "epoch", "key-1", "source-event",
                scored.transactionTimestamp(), "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest", "a".repeat(64));
        when(authorization.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(authorization.receiptId()).thenReturn("b".repeat(64));
        when(authorization.eventCommitment()).thenReturn("c".repeat(64));
        when(authorization.source()).thenReturn(source);
        return PrivateBaselineEvaluationRecord.capture("initial", authorization, scored, inputCommitment,
                inputAvailableAt, capturedAt, ScoringMode.RULE_BASED,
                "ML".equals(scored.scoringStrategy()) ? "ml.python.primary" : "rules.primary", output, List.of(rules, ml));
    }

    private String flatten(Object value) {
        return String.valueOf(value);
    }
}
