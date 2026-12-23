package com.frauddetection.scoring.service;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.source.SourceBaselineEvaluationAccess;
import com.frauddetection.common.events.source.SourceLineage;
import com.frauddetection.common.events.source.SourceLineageAccess;
import com.frauddetection.common.events.source.SourceScope;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecord;
import com.frauddetection.scoring.domain.PrivateBaselineEvaluationRecordCodec;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import com.frauddetection.scoring.observability.ScoringMetrics;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionService;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionOmissionReason;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionResult;
import com.frauddetection.scoring.source.SourceOccurrencePublisher;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

class TransactionFraudScoringServicePrivateBaselineTest {
    @Test
    void persistsBothBaselineEvaluationsCapturedByInitialRulesSelectedInvocation() {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        SourceLineage lineage = mock(SourceLineage.class);
        when(lineage.state()).thenReturn(SourceLineage.State.VERIFIED);
        when(lineage.receiptId()).thenReturn("a".repeat(64));
        when(lineage.eventCommitment()).thenReturn("b".repeat(64));
        when(lineage.source()).thenReturn(new SourceScope("issuer", "institution",
                "source", "epoch", "key-1", "source-event", Instant.parse("2026-04-20T10:15:28Z"),
                "TRANSACTION_SOURCE_ATTESTATION", "transaction-ingest", "c".repeat(64)));
        when(lineage.forEnriched(any(), any())).thenReturn(lineage);
        SourceLineageAccess lineageAccess = mock(SourceLineageAccess.class);
        when(lineageAccess.enriched(input)).thenReturn(lineage);

        ScoringProperties properties = new ScoringProperties(0.75d, 0.90d, ScoringMode.RULE_BASED);
        FraudScoreResult rulesResult = new FraudScoreResult(0.81d, RiskLevel.HIGH, "RULE_BASED", "rule-based-engine", "v2", null,
                Instant.parse("2026-04-20T10:15:31Z"), List.of("COUNTRY_MISMATCH"), Map.of("ruleDetail", "private"),
                input.featureSnapshot(), Map.of(), true, List.of(), null);
        FraudScoreResult mlResult = new FraudScoreResult(0.42d, RiskLevel.LOW, "ML", "python-logistic-fraud-model", "model-v3",
                "feature-v1", Instant.parse("2026-04-20T10:15:32Z"), List.of("MODEL_SCORE"), Map.of("mlDetail", "private"),
                input.featureSnapshot(), Map.of(), false, List.of(), "d".repeat(64));
        RuleBasedFraudScoringEngine rules = mock(RuleBasedFraudScoringEngine.class);
        MlFraudScoringEngine ml = mock(MlFraudScoringEngine.class);
        when(rules.score(any())).thenReturn(rulesResult);
        when(ml.score(any())).thenReturn(mlResult);
        FraudScoringEngine baselineScoring = mock(FraudScoringEngine.class);
        when(baselineScoring.score(any())).thenAnswer(invocation -> {
            FraudScoringRequest request = invocation.getArgument(0);
            request.scoreRules(rules, ScoringMode.RULE_BASED, OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY);
            request.scoreMl(ml, ScoringMode.RULE_BASED,
                    OccurrenceScoringResultReuse.Purpose.ML_BASELINE_EVALUATION);
            return rulesResult;
        });
        EngineIntelligenceEmissionService emission = mock(EngineIntelligenceEmissionService.class);
        when(emission.emitIfEnabled(any())).thenReturn(
                EngineIntelligenceEmissionResult.omitted(EngineIntelligenceEmissionOmissionReason.DISABLED));
        SourceOccurrencePublisher occurrencePublisher = mock(SourceOccurrencePublisher.class);
        var service = new TransactionFraudScoringService(baselineScoring, new TransactionScoredEventMapper(),
                mock(TransactionScoredEventPublisher.class), properties, new ScoringMetrics(new SimpleMeterRegistry()),
                emission, new AnalystRecommendationService(), lineageAccess, occurrencePublisher);
        var captured = new java.util.concurrent.atomic.AtomicReference<PrivateBaselineEvaluationRecord>();
        when(occurrencePublisher.publish(eq(input), eq("initial"), any(), any())).thenAnswer(invocation -> {
            TransactionScoredEvent scoredEvent = invocation.<Supplier<TransactionScoredEvent>>getArgument(2).get();
            byte[] payload = invocation.<Supplier<byte[]>>getArgument(3).get();
            assertThat(payload).isNotNull();
            captured.set(PrivateBaselineEvaluationRecordCodec.decode(new SourceBaselineEvaluationAccess.Snapshot(
                    PrivateBaselineEvaluationRecordCodec.commitment(payload), payload), input, lineage, scoredEvent));
            return scoredEvent;
        });

        service.score(input);

        assertThat(captured).hasValueSatisfying(record -> {
            assertThat(record.scoringMode()).isEqualTo(ScoringMode.RULE_BASED);
            assertThat(record.selectedEngineId()).isEqualTo(FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID);
            assertThat(record.engineEvaluations()).extracting(PrivateBaselineEvaluationRecord.EngineEvaluation::status)
                    .containsExactly(PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED,
                            PrivateBaselineEvaluationRecord.EvaluationStatus.EVALUATED);
            assertThat(record.engineEvaluations()).extracting(PrivateBaselineEvaluationRecord.EngineEvaluation::purpose)
                    .containsExactly(OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY,
                            OccurrenceScoringResultReuse.Purpose.ML_BASELINE_EVALUATION);
            assertThat(record.engineEvaluations().get(1).output().modelArtifactSha256()).isEqualTo("d".repeat(64));
        });
    }
}
