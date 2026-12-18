package com.frauddetection.scoring.orchestration.aggregation;

import tools.jackson.databind.ObjectMapper;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrationResult;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrationStatus;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrator;
import org.junit.jupiter.api.Test;

import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.mockito.ArgumentMatchers.any;
import static com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionTestSupport.pipeline;
import static com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionTestSupport.request;
import static com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionTestSupport.service;

class ProducerEngineIntelligenceFailureIsolationTest {

    @Test
    void aggregationFailureReturnsBaseEventWithoutNestedField() throws Exception {
        FraudScoringOrchestrator orchestrator = mock(FraudScoringOrchestrator.class);
        when(orchestrator.evaluate(any())).thenThrow(new IllegalStateException("raw-secret-must-not-leak"));
        var intelligence = service(true, pipeline(
                orchestrator, mock(FraudEngineAggregationService.class), new PublicEngineIntelligenceMapper()
        ))
                .emitIfEnabled(request());
        var event = new TransactionScoredEventMapper().toEvent(
                request(),
                scoreResult(),
                intelligence.enrichment().map(EngineIntelligenceEnrichmentResult::engineIntelligenceSummary),
                MlPredictionEvidenceOmissionReason.DIAGNOSTIC_ENRICHMENT_UNAVAILABLE,
                null
        );
        String json = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build().writeValueAsString(event);

        assertThat(intelligence.omissionReason())
                .contains(EngineIntelligenceEmissionOmissionReason.UNKNOWN_FAILURE);
        assertThat(json).doesNotContain("engineIntelligence", "raw-secret-must-not-leak");
    }

    @Test
    void mapperFailureReturnsEmptyOptional() {
        PublicEngineIntelligenceMapper mapper = mock(PublicEngineIntelligenceMapper.class);
        FraudEngineAggregationResult aggregation = mock(FraudEngineAggregationResult.class);
        FraudScoringOrchestrator orchestrator = mock(FraudScoringOrchestrator.class);
        FraudEngineAggregationService aggregationService = mock(FraudEngineAggregationService.class);
        when(orchestrator.evaluate(any())).thenReturn(mock(FraudScoringOrchestrationResult.class));
        when(aggregationService.aggregate(any())).thenReturn(aggregation);
        when(mapper.map(aggregation)).thenThrow(new IllegalStateException("raw-secret-must-not-leak"));
        var emission = service(true, pipeline(orchestrator, aggregationService, mapper));

        assertThat(emission.emitIfEnabled(request()).omissionReason())
                .contains(EngineIntelligenceEmissionOmissionReason.UNKNOWN_FAILURE);
    }

    @Test
    void registeredSkippedEngineIsOmittedAtTheActualEmissionBoundary() {
        assertRegisteredEngineFailureIsOmitted(orchestrationWithRegisteredVelocity(true));
    }

    @Test
    void missingRegisteredEngineIsOmittedAtTheActualEmissionBoundary() {
        assertRegisteredEngineFailureIsOmitted(orchestrationWithRegisteredVelocity(false));
    }

    @Test
    void warningIsBoundedAndDoesNotLogRawException() throws Exception {
        Path source = moduleRoot().resolve(
                "src/main/java/com/frauddetection/scoring/orchestration/aggregation/EngineIntelligenceEmissionService.java"
        );

        assertThat(Files.readString(source))
                .contains("log.warn(\"Engine intelligence enrichment omitted.\")")
                .doesNotContain("exception.getMessage()", "log.warn(\"Engine intelligence enrichment omitted.\", exception)");
    }

    private FraudScoreResult scoreResult() {
        return new FraudScoreResult(
                0.91d,
                RiskLevel.CRITICAL,
                "RULE_BASED",
                "rule-based-engine",
                "v1",
                Instant.parse("2026-05-31T10:00:00Z"),
                List.of("HIGH_VELOCITY"),
                Map.of(),
                Map.of(),
                Map.of(),
                true
        );
    }

    private void assertRegisteredEngineFailureIsOmitted(FraudScoringOrchestrationResult orchestration) {
        FraudScoringOrchestrator orchestrator = mock(FraudScoringOrchestrator.class);
        when(orchestrator.evaluate(any())).thenReturn(orchestration);
        FraudEngineAggregationService aggregationService = new FraudEngineAggregationService(
                FraudEngineAggregationPolicy.defaultInternalPolicy()
        );

        var emission = service(true, pipeline(
                orchestrator,
                aggregationService,
                new PublicEngineIntelligenceMapper()
        )).emitIfEnabled(request());

        assertThat(emission.enrichment()).isEmpty();
        assertThat(emission.omissionReason())
                .contains(EngineIntelligenceEmissionOmissionReason.UNKNOWN_FAILURE);
    }

    private FraudScoringOrchestrationResult orchestrationWithRegisteredVelocity(boolean includeSkippedResult) {
        List<com.frauddetection.common.events.engine.FraudEngineResult> results = includeSkippedResult
                ? List.of(
                        AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                        AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK"),
                        AggregationTestSupport.unavailable(
                                "velocity.primary",
                                FraudEngineStatus.SKIPPED,
                                "OPTIONAL_ENGINE_NOT_EVALUATED"
                        )
                )
                : List.of(
                        AggregationTestSupport.available("rules.primary", 0.8d, RiskLevel.HIGH, "HIGH_VELOCITY"),
                        AggregationTestSupport.available("ml.python.primary", 0.7d, RiskLevel.HIGH, "MODEL_HIGH_RISK")
                );
        return new FraudScoringOrchestrationResult(
                FraudScoringOrchestrationStatus.PARTIAL,
                results,
                List.of(
                        FraudEngineIdentityContract.RULES_PRIMARY_ENGINE_ID,
                        FraudEngineIdentityContract.PYTHON_ML_PRIMARY_ENGINE_ID,
                        FraudEngineIdentityContract.VELOCITY_PRIMARY_ENGINE_ID
                ),
                List.of(),
                AggregationTestSupport.GENERATED_AT
        );
    }

    private Path moduleRoot() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        return Files.exists(current.resolve("src/main"))
                ? current
                : current.resolve("fraud-scoring-service");
    }
}
