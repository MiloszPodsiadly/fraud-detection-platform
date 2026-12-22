package com.frauddetection.scoring.service;

import com.frauddetection.common.events.contract.TransactionEnrichedEvent;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.EngineIntelligenceEmissionProperties;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.context.ScoringContextFactory;
import com.frauddetection.scoring.domain.MlModelOutput;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.domain.FraudScoreResult;
import com.frauddetection.scoring.domain.OccurrenceScoringResultReuse;
import com.frauddetection.scoring.engine.ml.PythonMlSignalEngine;
import com.frauddetection.scoring.engine.rules.RuleBasedSignalEngine;
import com.frauddetection.scoring.features.FeatureSnapshotReaderFactory;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import com.frauddetection.scoring.observability.ScoringMetrics;
import com.frauddetection.scoring.orchestration.FraudScoringOrchestrator;
import com.frauddetection.scoring.orchestration.FraudSignalEngineRegistry;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceDiagnosticEnrichmentPipeline;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionService;
import com.frauddetection.scoring.orchestration.aggregation.FraudEngineAggregationPolicy;
import com.frauddetection.scoring.orchestration.aggregation.FraudEngineAggregationService;
import com.frauddetection.scoring.orchestration.aggregation.NoOpEngineIntelligenceEmissionMetrics;
import com.frauddetection.scoring.orchestration.aggregation.OrchestratedEngineIntelligenceDiagnosticEnrichmentPipeline;
import com.frauddetection.scoring.orchestration.aggregation.PublicEngineIntelligenceMapper;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;

import java.time.Clock;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;

import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceJoinedTestSupport.harness;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceJoinedTestSupport.highDiagnosticSummary;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.spy;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ProducerEngineIntelligenceEnabledInvocationCountTest {

    @Test
    void enabledFlagRunsBaselineAndDiagnosticPipelineOnce() {
        var harness = harness(true);
        harness.stubSuccessfulEnrichment(highDiagnosticSummary());

        harness.scoreAndCapture();

        verify(harness.baseline(), times(1)).score(harness.request());
        verify(harness.orchestrator(), times(1)).evaluate(any());
        verify(harness.aggregation(), times(1)).aggregate(any());
        verify(harness.mapper(), times(1)).map(any());
    }

    @Test
    void enabledDiagnosticsReuseExactRulesAndMlResultsAcrossAllScoringModes() {
        for (ScoringMode mode : ScoringMode.values()) {
            assertModePreservesBaselineAndReusesResults(mode, true, true);
        }
    }

    @Test
    void unavailableMlFallbackIsReusedAndDoesNotRunProvidersTwice() {
        TransactionScoredEvent event = assertModePreservesBaselineAndReusesResults(ScoringMode.ML, true, false);

        assertThat(event.scoringStrategy()).isEqualTo("RULE_BASED");
        assertThat(event.scoreDetails().get("mlDiagnostics"))
                .asInstanceOf(org.assertj.core.api.InstanceOfAssertFactories.MAP)
                .containsEntry("fallbackUsed", true);
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(event.mlPredictionEvidenceOmissionReason()).isEqualTo(MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE);
    }

    @Test
    void repeatedDiagnosticEvaluationReusesTheSameTerminalInvocationResults() {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        ScoringProperties properties = new ScoringProperties(0.75d, 0.90d, ScoringMode.RULE_BASED);
        ScoringMetrics metrics = new ScoringMetrics(new SimpleMeterRegistry());
        RuleBasedFraudScoringEngine rules = spy(new RuleBasedFraudScoringEngine(properties));
        AtomicInteger mlProviderCalls = new AtomicInteger();
        MlFraudScoringEngine ml = new MlFraudScoringEngine(request -> {
            mlProviderCalls.incrementAndGet();
            return modelOutput(false);
        }, metrics);
        FraudScoringRequest request = FraudScoringRequest.from(input);
        CompositeFraudScoringEngine baseline = new CompositeFraudScoringEngine(rules, ml, properties, metrics);
        baseline.score(request);

        var context = new ScoringContextFactory().from(request, ScoringMode.RULE_BASED, Instant.now());
        RuleBasedSignalEngine rulesAdapter = new RuleBasedSignalEngine(new FeatureSnapshotReaderFactory(), rules);
        PythonMlSignalEngine mlAdapter = new PythonMlSignalEngine(ml);
        try (FraudScoringOrchestrator orchestrator = new FraudScoringOrchestrator(
                new FraudSignalEngineRegistry(List.of(rulesAdapter, mlAdapter)))) {
            var first = orchestrator.evaluate(context);
            var second = orchestrator.evaluate(context);

            assertThat(first.engineResults()).hasSize(2);
            assertThat(second.engineResults()).hasSize(2);
        }

        verify(rules, times(1)).scoreValidated(any());
        assertThat(mlProviderCalls).hasValue(1);
    }

    @Test
    void disabledDiagnosticsDoNotInvokeDiagnosticOnlyMlProvider() {
        TransactionScoredEvent event = assertModePreservesBaselineAndReusesResults(ScoringMode.RULE_BASED, false, true);

        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.mlPredictionEvidence()).isNull();
    }

    @Test
    void occurrenceResultCannotBeReusedAcrossAnotherRun() {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        FraudScoringRequest initial = FraudScoringRequest.from(input);
        ScoringProperties properties = new ScoringProperties(0.75d, 0.90d, ScoringMode.RULE_BASED);
        RuleBasedFraudScoringEngine engine = new RuleBasedFraudScoringEngine(properties);
        FraudScoreResult result = initial.scoreRules(
                engine,
                ScoringMode.RULE_BASED,
                OccurrenceScoringResultReuse.Purpose.RULES_PRIMARY
        );

        var initialContext = new ScoringContextFactory().from(initial, ScoringMode.RULE_BASED, Instant.now());
        var initialReuse = initialContext.occurrenceResults().reusableRulesForDiagnostic(initialContext, engine);
        FraudScoringRequest rescore = FraudScoringRequest.from(input, initial.sourceLineage(), "rescore:run-2");
        var rescoreContext = new ScoringContextFactory().from(rescore, ScoringMode.RULE_BASED, Instant.now());

        assertThat(initialReuse).isPresent();
        assertThat(initialReuse.orElseThrow()).isSameAs(result);
        assertThat(initialContext.occurrenceResults().reusableRulesForDiagnostic(
                new ScoringContextFactory().from(initial, ScoringMode.COMPARE, Instant.now()), engine
        )).isEmpty();
        RuleBasedFraudScoringEngine differentEngine = new RuleBasedFraudScoringEngine(properties);
        assertThat(initialContext.occurrenceResults().reusableRulesForDiagnostic(initialContext, differentEngine)).isEmpty();
        assertThatThrownBy(() -> initial.scoreRules(
                engine,
                ScoringMode.RULE_BASED,
                OccurrenceScoringResultReuse.Purpose.RULES_SHADOW
        )).hasMessage("SCORING_RESULT_REUSE_RULES_PURPOSE_MISMATCH");
        assertThat(rescoreContext.occurrenceResults().reusableRulesForDiagnostic(rescoreContext, engine)).isEmpty();
        assertThatThrownBy(() -> FraudScoringRequest.from(input, initial.sourceLineage(), "rescore:bad id"))
                .hasMessage("SOURCE_OCCURRENCE_RUN_ID_INVALID");
    }

    private TransactionScoredEvent assertModePreservesBaselineAndReusesResults(
            ScoringMode mode,
            boolean diagnosticsEnabled,
            boolean mlAvailable
    ) {
        TransactionEnrichedEvent input = TransactionFixtures.enrichedTransaction().build();
        ScoringProperties properties = new ScoringProperties(0.75d, 0.90d, mode);
        ScoringMetrics expectedMetrics = new ScoringMetrics(new SimpleMeterRegistry());
        MlModelScoringClient expectedMlClient = request -> modelOutput(mlAvailable);
        FraudScoreResult expected = new CompositeFraudScoringEngine(
                new RuleBasedFraudScoringEngine(properties),
                new MlFraudScoringEngine(expectedMlClient, expectedMetrics),
                properties,
                expectedMetrics
        ).score(FraudScoringRequest.from(input));

        SimpleMeterRegistry meterRegistry = new SimpleMeterRegistry();
        ScoringMetrics metrics = new ScoringMetrics(meterRegistry);
        RuleBasedFraudScoringEngine rules = spy(new RuleBasedFraudScoringEngine(properties));
        AtomicInteger mlProviderCalls = new AtomicInteger();
        MlFraudScoringEngine ml = new MlFraudScoringEngine(request -> {
            mlProviderCalls.incrementAndGet();
            return modelOutput(mlAvailable);
        }, metrics);
        CompositeFraudScoringEngine baseline = new CompositeFraudScoringEngine(rules, ml, properties, metrics);
        RuleBasedSignalEngine rulesAdapter = new RuleBasedSignalEngine(new FeatureSnapshotReaderFactory(), rules);
        PythonMlSignalEngine mlAdapter = new PythonMlSignalEngine(ml);

        try (FraudScoringOrchestrator orchestrator = new FraudScoringOrchestrator(
                new FraudSignalEngineRegistry(List.of(rulesAdapter, mlAdapter)))) {
            EngineIntelligenceDiagnosticEnrichmentPipeline pipeline =
                    new OrchestratedEngineIntelligenceDiagnosticEnrichmentPipeline(
                            new ScoringContextFactory(),
                            properties,
                            orchestrator,
                            new FraudEngineAggregationService(FraudEngineAggregationPolicy.defaultInternalPolicy()),
                            new PublicEngineIntelligenceMapper(),
                            Clock.systemUTC()
                    );
            ObjectProvider<EngineIntelligenceDiagnosticEnrichmentPipeline> provider = mock(ObjectProvider.class);
            when(provider.getIfAvailable()).thenReturn(pipeline);
            EngineIntelligenceEmissionService emission = new EngineIntelligenceEmissionService(
                    new EngineIntelligenceEmissionProperties(diagnosticsEnabled),
                    provider,
                    new NoOpEngineIntelligenceEmissionMetrics()
            );
            TransactionScoredEventPublisher publisher = mock(TransactionScoredEventPublisher.class);
            TransactionFraudScoringService service = new TransactionFraudScoringService(
                    baseline,
                    new TransactionScoredEventMapper(),
                    publisher,
                    properties,
                    metrics,
                    emission,
                    new AnalystRecommendationService()
            );

            service.score(input);

            ArgumentCaptor<TransactionScoredEvent> published = ArgumentCaptor.forClass(TransactionScoredEvent.class);
            verify(publisher).publish(published.capture());
            TransactionScoredEvent event = published.getValue();
            verify(rules, times(1)).scoreValidated(any());
            assertThat(mlProviderCalls)
                    .hasValue(mode == ScoringMode.RULE_BASED && !diagnosticsEnabled ? 0 : 1);
            assertThat(event.fraudScore()).isEqualTo(expected.fraudScore());
            assertThat(event.riskLevel()).isEqualTo(expected.riskLevel());
            assertThat(event.scoringStrategy()).isEqualTo(expected.scoringStrategy());
            assertThat(event.modelName()).isEqualTo(expected.modelName());
            assertThat(event.modelVersion()).isEqualTo(expected.modelVersion());
            assertThat(event.reasonCodes()).isEqualTo(expected.reasonCodes());
            assertThat(event.scoreDetails()).isEqualTo(expected.scoreDetails());
            assertThat(event.featureSnapshot()).isEqualTo(expected.featureSnapshot());
            assertThat(event.alertRecommended()).isEqualTo(expected.alertRecommended());
            assertThat(event.scoringEvidence())
                    .usingRecursiveComparison()
                    .ignoringFields("observedAt")
                    .isEqualTo(expected.scoringEvidence());
            if (diagnosticsEnabled) {
                assertThat(event.engineIntelligence()).isNotNull();
            } else {
                assertThat(event.engineIntelligence()).isNull();
            }
            if (diagnosticsEnabled && mlAvailable) {
                assertThat(event.mlPredictionEvidence()).isNotNull();
                assertThat(event.mlPredictionEvidence().modelArtifactSha256()).isEqualTo("a".repeat(64));
                assertThat(event.mlPredictionEvidence().sourceExecutionTimestamp())
                        .isEqualTo(Instant.parse("2026-06-01T10:00:00Z"));
            }
            return event;
        }
    }

    private MlModelOutput modelOutput(boolean available) {
        if (!available) {
            return new MlModelOutput(
                    false,
                    0.0d,
                    RiskLevel.LOW,
                    null,
                    null,
                    null,
                    null,
                    Instant.parse("2026-06-01T10:00:00Z"),
                    List.of("ML_MODEL_UNAVAILABLE"),
                    Map.of("modelAvailable", false, "fallbackReason", "MODEL_UNAVAILABLE"),
                    Map.of("modelAvailable", false),
                    "MODEL_UNAVAILABLE"
            );
        }
        return new MlModelOutput(
                true,
                0.42d,
                RiskLevel.LOW,
                "python-logistic-fraud-model",
                "test-version",
                "2026-05-30.feature-contract.v1",
                "a".repeat(64),
                Instant.parse("2026-06-01T10:00:00Z"),
                List.of("COUNTRY_MISMATCH"),
                Map.of("modelAvailable", true),
                Map.of("modelAvailable", true),
                null
        );
    }
}
