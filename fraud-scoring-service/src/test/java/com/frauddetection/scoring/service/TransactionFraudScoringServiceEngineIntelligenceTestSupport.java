package com.frauddetection.scoring.service;

import tools.jackson.core.JacksonException;
import tools.jackson.databind.ObjectMapper;
import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.intelligence.MlPredictionEvidence;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import com.frauddetection.scoring.observability.ScoringMetrics;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionService;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionOmissionReason;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionResult;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEnrichmentResult;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.mockito.ArgumentCaptor;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Optional;

import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

final class TransactionFraudScoringServiceEngineIntelligenceTestSupport {
    static final Instant GENERATED_AT = Instant.parse("2026-05-31T10:00:00Z");
    private static final Clock RECOMMENDATION_CLOCK = Clock.fixed(GENERATED_AT, ZoneOffset.UTC);

    private TransactionFraudScoringServiceEngineIntelligenceTestSupport() {
    }

    static Harness harness(Optional<EngineIntelligenceSummary> summary) {
        return harness(summary.isPresent(), summary);
    }

    static Harness harness(boolean emitEnabled, Optional<EngineIntelligenceSummary> summary) {
        EngineIntelligenceEmissionService emissionService = mock(EngineIntelligenceEmissionService.class);
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest request = FraudScoringRequest.from(input);
        EngineIntelligenceEmissionResult emission = summary
                .map(value -> EngineIntelligenceEmissionResult.emitted(
                        EngineIntelligenceEnrichmentResult.withoutEvidence(
                        value,
                        MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE
                )))
                .orElseGet(() -> EngineIntelligenceEmissionResult.omitted(
                        emitEnabled
                                ? EngineIntelligenceEmissionOmissionReason.UNKNOWN_FAILURE
                                : EngineIntelligenceEmissionOmissionReason.DISABLED
                ));
        when(emissionService.emitIfEnabled(request)).thenReturn(emission);
        return harness(input, request, emissionService);
    }

    static Harness harness(EngineIntelligenceEmissionService emissionService) {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest request = FraudScoringRequest.from(input);
        return harness(input, request, emissionService);
    }

    static Harness harnessWithEnrichment(EngineIntelligenceEnrichmentResult enrichment) {
        EngineIntelligenceEmissionService emissionService = mock(EngineIntelligenceEmissionService.class);
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest request = FraudScoringRequest.from(input);
        when(emissionService.emitIfEnabled(request)).thenReturn(EngineIntelligenceEmissionResult.emitted(enrichment));
        return harness(input, request, emissionService);
    }

    private static Harness harness(
            TransactionEnrichedEvent input,
            FraudScoringRequest request,
            EngineIntelligenceEmissionService emissionService
    ) {
        FraudScoreResult result = scoreResult();
        FraudScoringEngine scoringEngine = mock(FraudScoringEngine.class);
        TransactionScoredEventPublisher publisher = mock(TransactionScoredEventPublisher.class);
        when(scoringEngine.score(request)).thenReturn(result);
        var service = new TransactionFraudScoringService(
                scoringEngine,
                new TransactionScoredEventMapper(),
                publisher,
                new ScoringProperties(0.75d, 0.90d, ScoringMode.RULE_BASED),
                new ScoringMetrics(new SimpleMeterRegistry()),
                emissionService,
                analystRecommendationService()
        );
        return new Harness(input, request, result, scoringEngine, publisher, emissionService, service);
    }

    static AnalystRecommendationService analystRecommendationService() {
        return new AnalystRecommendationService(RECOMMENDATION_CLOCK);
    }

    static FraudScoreResult scoreResult() {
        return new FraudScoreResult(
                0.91d,
                RiskLevel.CRITICAL,
                "RULE_BASED",
                "rule-based-engine",
                "v1",
                GENERATED_AT,
                List.of("HIGH_VELOCITY"),
                Map.of("finalScore", 0.91d),
                Map.of("transactionAmount", 100.0d),
                Map.of("explanationType", "WEIGHTED_REASON_CODES"),
                true
        );
    }

    static EngineIntelligenceSummary summary() {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                com.frauddetection.scoring.EngineIntelligenceTestSupport.completeWithNotEvaluatedSlots(List.of(
                        new EngineIntelligenceEngineResult(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineResult(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.TIMEOUT,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_TIMEOUT")
                        )
                )),
                new EngineIntelligenceComparison(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        List.of("rules.primary", "ml.python.primary"),
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(),
                List.of()
        );
    }

    static EngineIntelligenceSummary availableMlSummary() {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                com.frauddetection.scoring.EngineIntelligenceTestSupport.completeWithNotEvaluatedSlots(List.of(
                        new EngineIntelligenceEngineResult(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineResult(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.VERY_HIGH,
                                List.of("MODEL_HIGH_RISK"),
                                mlModelIdentity()
                        )
                )),
                new EngineIntelligenceComparison(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        List.of("rules.primary", "ml.python.primary"),
                        EngineIntelligenceAgreementStatus.AGREEMENT,
                        EngineIntelligenceRiskMismatchStatus.SAME_RISK_LEVEL,
                        EngineIntelligenceScoreDeltaBucket.SMALL
                ),
                List.of(),
                List.of()
        );
    }

    static EngineIntelligenceSummary degradedMlSummary() {
        return new EngineIntelligenceSummary(
                GENERATED_AT,
                com.frauddetection.scoring.EngineIntelligenceTestSupport.completeWithNotEvaluatedSlots(List.of(
                        new EngineIntelligenceEngineResult(
                                "rules.primary",
                                FraudEngineType.RULES,
                                FraudEngineStatus.AVAILABLE,
                                RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH,
                                List.of("HIGH_VELOCITY")
                        ),
                        new EngineIntelligenceEngineResult(
                                "ml.python.primary",
                                FraudEngineType.ML_MODEL,
                                FraudEngineStatus.DEGRADED,
                                null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE,
                                List.of("ML_MODEL_INVALID_RESPONSE")
                        )
                )),
                new EngineIntelligenceComparison(
                        EngineIntelligenceComparisonType.RULES_VS_ML,
                        List.of("rules.primary", "ml.python.primary"),
                        EngineIntelligenceAgreementStatus.PARTIAL,
                        EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                        EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
                ),
                List.of(),
                List.of()
        );
    }

    static MlPredictionEvidence mlPredictionEvidence() {
        return new MlPredictionEvidence(
                0.8123d,
                RiskLevel.HIGH,
                mlModelIdentity(),
                "a".repeat(64),
                GENERATED_AT
        );
    }

    private static MlModelIdentity mlModelIdentity() {
        return new MlModelIdentity(
                "python-logistic-fraud-model",
                "2026-05-30.v1",
                "2026-05-30.feature-contract.v1"
        );
    }

    static String json(TransactionScoredEvent event) throws JacksonException {
        return tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build().writeValueAsString(event);
    }

    record Harness(
            TransactionEnrichedEvent input,
            FraudScoringRequest request,
            FraudScoreResult scoreResult,
            FraudScoringEngine scoringEngine,
            TransactionScoredEventPublisher publisher,
            EngineIntelligenceEmissionService emissionService,
            TransactionFraudScoringService service
    ) {
        TransactionScoredEvent scoreAndCapture() {
            service.score(input);
            ArgumentCaptor<TransactionScoredEvent> captor = ArgumentCaptor.forClass(TransactionScoredEvent.class);
            verify(publisher).publish(captor.capture());
            return captor.getValue();
        }
    }
}
