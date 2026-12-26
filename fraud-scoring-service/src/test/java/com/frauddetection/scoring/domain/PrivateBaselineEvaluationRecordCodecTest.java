package com.frauddetection.scoring.domain;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import org.junit.jupiter.api.Test;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class PrivateBaselineEvaluationRecordCodecTest {
    private static final Instant CAPTURED_AT = Instant.parse("2026-04-20T10:16:00Z");
    private static final Instant INPUT_AVAILABLE_AT = CAPTURED_AT.minusSeconds(30);
    private static final SourceScope SOURCE = new SourceScope("issuer", "institution", "source", "epoch", "key-1",
            "source-event", CAPTURED_AT.minusSeconds(30), "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest", "a".repeat(64));

    @Test
    void roundTripsExactSelectedBaselineAndActualEngineExecutionSlots() {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        TransactionScoredEvent event = TransactionFixtures.scoredTransaction()
                .withFeatureSnapshot(input.featureSnapshot())
                .build();
        SourceLineage authorization = verifiedLineage(input);
        FraudScoreResult selected = new FraudScoreResult(event.fraudScore(), event.riskLevel(), event.scoringStrategy(),
                event.modelName(), event.modelVersion(), null, event.inferenceTimestamp(), event.reasonCodes(),
                Map.of("privateDiagnostic", "must-not-be-persisted"), event.featureSnapshot(), Map.of(),
                event.alertRecommended(), event.scoringEvidence(), null);
        String inputCommitment = PrivateBaselineEvaluationRecordCodec.featureSnapshotCommitment(input);
        var rules = new PrivateBaselineEvaluationRecord.EngineEvaluation(
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID, FraudEngineType.RULES, ScoringMode.RULE_BASED,
                OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY, "rules-implementation", inputCommitment,
                PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED, CAPTURED_AT.minusSeconds(29),
                CAPTURED_AT.minusSeconds(28),
                PrivateBaselineEvaluationRecord.BaselineOutput.from(selected));
        var ml = new PrivateBaselineEvaluationRecord.EngineEvaluation(
                FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID, FraudEngineType.ML_MODEL, ScoringMode.RULE_BASED,
                null, null, inputCommitment, PrivateBaselineEvaluationRecord.EvaluationStatus.NOT_EXECUTED, null, null, null);

        PrivateBaselineEvaluationRecord record = PrivateBaselineEvaluationRecord.capture("initial", authorization, event,
                inputCommitment, INPUT_AVAILABLE_AT, CAPTURED_AT, ScoringMode.RULE_BASED,
                FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                PrivateBaselineEvaluationRecord.BaselineOutput.from(selected), List.of(rules, ml));
        byte[] payload = PrivateBaselineEvaluationRecordCodec.encode(record);
        var snapshot = new SourceBaselineEvaluationAccess.Snapshot(PrivateBaselineEvaluationRecordCodec.commitment(payload), payload);

        PrivateBaselineEvaluationRecord restored = PrivateBaselineEvaluationRecordCodec.decode(snapshot, input, authorization, event);

        assertThat(restored).isEqualTo(record);
        assertThat(restored.velocityInputSnapshot())
                .isEqualTo(PrivateBaselineEvaluationRecord.VelocityInputSnapshot.capture(input.featureSnapshot()));
        assertThat(new String(payload, StandardCharsets.UTF_8)).doesNotContain("must-not-be-persisted");
        assertThat(new String(payload, StandardCharsets.UTF_8)).doesNotContain("txn-secret");
        assertThat(restored.engineEvaluations()).extracting(PrivateBaselineEvaluationRecord.EngineEvaluation::status)
                .containsExactly(PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED,
                        PrivateBaselineEvaluationRecord.EvaluationStatus.NOT_EXECUTED);
    }

    @Test
    void rejectsTamperedPayloadCommitmentAndChangedOccurrenceInput() {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        TransactionScoredEvent event = TransactionFixtures.scoredTransaction()
                .withFeatureSnapshot(input.featureSnapshot())
                .build();
        SourceLineage authorization = verifiedLineage(input);
        var record = record(input, event, authorization);
        byte[] payload = PrivateBaselineEvaluationRecordCodec.encode(record);
        var tampered = new SourceBaselineEvaluationAccess.Snapshot("b".repeat(64), payload);
        TransactionEnrichedEvent differentInput = TransactionFixtures.enrichedTransaction().withTransactionId("other").build();

        assertThatThrownBy(() -> PrivateBaselineEvaluationRecordCodec.decode(tampered, input, authorization, event))
                .hasMessage("PRIVATE_BASELINE_RECORD_INVALID");
        assertThatThrownBy(() -> PrivateBaselineEvaluationRecordCodec.decode(
                new SourceBaselineEvaluationAccess.Snapshot(PrivateBaselineEvaluationRecordCodec.commitment(payload), payload),
                differentInput, authorization, event))
                .hasMessage("PRIVATE_BASELINE_RECORD_INVALID");
    }

    private static PrivateBaselineEvaluationRecord record(TransactionEnrichedEvent input, TransactionScoredEvent event,
                                                          SourceLineage authorization) {
        String commitment = PrivateBaselineEvaluationRecordCodec.featureSnapshotCommitment(input);
        var selected = new FraudScoreResult(event.fraudScore(), event.riskLevel(), event.scoringStrategy(), event.modelName(),
                event.modelVersion(), null, event.inferenceTimestamp(), event.reasonCodes(), Map.of(), event.featureSnapshot(),
                Map.of(), event.alertRecommended(), event.scoringEvidence(), null);
        var rules = new PrivateBaselineEvaluationRecord.EngineEvaluation("rules.primary", FraudEngineType.RULES,
                ScoringMode.RULE_BASED, OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY, "rules-implementation",
                commitment, PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED,
                CAPTURED_AT.minusSeconds(29), CAPTURED_AT.minusSeconds(28),
                PrivateBaselineEvaluationRecord.BaselineOutput.from(selected));
        var ml = new PrivateBaselineEvaluationRecord.EngineEvaluation("ml.python.primary", FraudEngineType.ML_MODEL,
                ScoringMode.RULE_BASED, null, null, commitment, PrivateBaselineEvaluationRecord.EvaluationStatus.NOT_EXECUTED,
                null, null, null);
        return PrivateBaselineEvaluationRecord.capture("initial", authorization, event, commitment, INPUT_AVAILABLE_AT, CAPTURED_AT,
                ScoringMode.RULE_BASED, "rules.primary", PrivateBaselineEvaluationRecord.BaselineOutput.from(selected),
                List.of(rules, ml));
    }

    private static SourceLineage verifiedLineage(TransactionEnrichedEvent input) {
        SourceLineage authorization = mock(SourceLineage.class);
        when(authorization.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(authorization.receiptId()).thenReturn("c".repeat(64));
        when(authorization.eventCommitment()).thenReturn("d".repeat(64));
        when(authorization.source()).thenReturn(SOURCE);
        when(authorization.forEnriched(any(), any())).thenAnswer(invocation -> invocation.getArgument(0) == input
                ? authorization : SourceLineage.unavailable(SourceLineage.State.CONFLICT));
        return authorization;
    }
}
