package com.frauddetection.scoring.service;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.kafka.JacksonKafkaSerializer;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.ScoringMode;
import com.frauddetection.scoring.config.ScoringProperties;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.config.KafkaTopicProperties;
import com.frauddetection.scoring.messaging.KafkaTransactionScoredEventPublisher;
import com.frauddetection.scoring.messaging.TransactionScoredEventPublisher;
import com.frauddetection.scoring.observability.ScoringMetrics;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionService;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionOmissionReason;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEmissionResult;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEnrichmentResult;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.springframework.kafka.core.KafkaTemplate;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;

import java.util.Optional;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;

import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.analystRecommendationService;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.availableMlSummary;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.degradedMlSummary;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.harness;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.harnessWithEnrichment;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.json;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.mlPredictionEvidence;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.scoreResult;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.summary;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class TransactionFraudScoringServiceEngineIntelligenceEmissionTest {

    @Test
    void defaultConfigPublishesEventWithoutEngineIntelligence() throws Exception {
        TransactionScoredEvent event = harness(Optional.empty()).scoreAndCapture();
        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(event.analystRecommendation().status().name()).isEqualTo("ABSENT");
        assertThat(json(event)).doesNotContain("\"engineIntelligence\"", "\"mlPredictionEvidence\"");
    }

    @Test
    void explicitFalsePublishesEventWithoutEngineIntelligence() throws Exception {
        TransactionScoredEvent event = harness(Optional.empty()).scoreAndCapture();
        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(event.analystRecommendation().status().name()).isEqualTo("ABSENT");
        assertThat(json(event)).doesNotContain("\"engineIntelligence\"", "\"mlPredictionEvidence\"");
    }

    @Test
    void explicitTruePublishesEventWithBoundedEngineIntelligence() throws Exception {
        TransactionScoredEvent event = harness(Optional.of(summary())).scoreAndCapture();
        assertThat(event.engineIntelligence()).isEqualTo(summary());
        assertThat(json(event)).contains("\"engineIntelligence\"");
    }

    @Test
    void enabledAvailableMlEmissionPublishesExactEvidenceFromSameEnrichment() throws Exception {
        var summary = availableMlSummary();
        var evidence = mlPredictionEvidence();
        TransactionScoredEvent event = harnessWithEnrichment(
                EngineIntelligenceEnrichmentResult.withEvidence(summary, evidence)
        ).scoreAndCapture();

        assertThat(event.engineIntelligence()).isEqualTo(summary);
        assertThat(event.mlPredictionEvidence()).isEqualTo(evidence);
        assertThat(json(event)).contains("\"mlPredictionEvidence\"", "\"mlScore\":0.8123");
    }

    @Test
    void missingMlSourceTimestampOmitsEvidenceWithoutChangingBaselineScore() {
        TransactionScoredEvent event = harnessWithEnrichment(
                EngineIntelligenceEnrichmentResult.withoutEvidence(
                        degradedMlSummary(),
                        MlPredictionEvidenceOmissionReason.SOURCE_TIMESTAMP_MISSING
                )
        ).scoreAndCapture();

        assertThat(event.fraudScore()).isEqualTo(scoreResult().fraudScore());
        assertThat(event.riskLevel()).isEqualTo(scoreResult().riskLevel());
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(json(event)).doesNotContain("\"mlPredictionEvidence\"");
    }

    @Test
    void enabledEmissionSummaryIsPassedToMapperAndPublisher() throws Exception {
        var input = TransactionFixtures.enrichedTransaction().build();
        var request = FraudScoringRequest.from(input);
        var scoreResult = scoreResult();
        var summary = summary();
        var recommendation = analystRecommendationService().recommend(scoreResult, Optional.of(summary));
        FraudScoringEngine scoringEngine = mock(FraudScoringEngine.class);
        EngineIntelligenceEmissionService emissionService = mock(EngineIntelligenceEmissionService.class);
        TransactionScoredEventMapper mapper = new TransactionScoredEventMapper();
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, TransactionScoredEvent> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(any(ProducerRecord.class))).thenReturn(CompletableFuture.completedFuture(null));
        TransactionScoredEventPublisher publisher = new KafkaTransactionScoredEventPublisher(
                kafkaTemplate,
                new KafkaTopicProperties("transactions.enriched", "transactions.scored", "transactions.dead-letter")
        );
        ScoringMetrics metrics = mock(ScoringMetrics.class);
        when(scoringEngine.score(request)).thenReturn(scoreResult);
        when(emissionService.emitIfEnabled(request)).thenReturn(EngineIntelligenceEmissionResult.emitted(
                EngineIntelligenceEnrichmentResult.withoutEvidence(
                        summary,
                        MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE
                )
        ));
        var service = new TransactionFraudScoringService(
                scoringEngine,
                mapper,
                publisher,
                new ScoringProperties(0.75d, 0.90d, ScoringMode.RULE_BASED),
                metrics,
                emissionService,
                analystRecommendationService()
        );

        service.score(input);

        verify(scoringEngine).score(request);
        verify(emissionService).emitIfEnabled(request);
        ArgumentCaptor<ProducerRecord<String, TransactionScoredEvent>> recordCaptor =
                ArgumentCaptor.forClass(ProducerRecord.class);
        verify(kafkaTemplate).send(recordCaptor.capture());
        ProducerRecord<String, TransactionScoredEvent> record = recordCaptor.getValue();
        assertThat(record.topic()).isEqualTo("transactions.scored");
        assertThat(record.key()).isEqualTo(input.transactionId());

        byte[] wirePayload = new JacksonKafkaSerializer<TransactionScoredEvent>()
                .serialize(record.topic(), record.value());
        ObjectMapper objectMapper = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();
        JsonNode publishedEvent = objectMapper.readTree(wirePayload);
        JsonNode intelligence = publishedEvent.path("engineIntelligence");
        assertThat(publishedEvent.path("eventContractVersion").asInt())
                .isEqualTo(TransactionScoredEvent.CURRENT_CONTRACT_VERSION);
        assertThat(publishedEvent.path("eventId").isTextual()).isTrue();
        assertThat(publishedEvent.path("transactionId").asText()).isEqualTo(input.transactionId());
        assertThat(publishedEvent.path("correlationId").asText()).isEqualTo(input.correlationId());
        assertThat(publishedEvent.path("createdAt").isTextual()).isTrue();
        assertThat(intelligence.isMissingNode()).isFalse();
        assertThat(intelligence.has("contractVersion")).isFalse();
        assertThat(intelligence.has("schemaVersion")).isFalse();
        assertThat(intelligence.has("engineResults")).isFalse();
        assertThat(intelligence.has("selectedEngineIds")).isFalse();
        List<String> intelligenceFields = new ArrayList<>();
        var intelligenceProperties = intelligence.properties().iterator();
        while (intelligenceProperties.hasNext()) {
            intelligenceFields.add(intelligenceProperties.next().getKey());
        }
        assertThat(intelligenceFields).containsExactly(
                "generatedAt", "engines", "comparison", "diagnosticSignals", "warnings");

        JsonNode engines = intelligence.path("engines");
        assertThat(engines).hasSize(6);
        assertThat(engineIds(engines)).containsExactly(
                "rules.primary", "ml.python.primary", "velocity.primary",
                "device.primary", "merchant.primary", "graph.primary");
        assertThat(engines.get(0).path("engineType").asText()).isEqualTo("RULES");
        assertThat(engines.get(0).path("status").asText()).isEqualTo("AVAILABLE");
        assertThat(engines.get(0).path("riskLevel").asText()).isEqualTo("HIGH");
        assertThat(engines.get(0).path("scoreBucket").asText()).isEqualTo("HIGH");
        assertThat(engines.get(0).path("reasonCodes").toString()).isEqualTo("[\"HIGH_VELOCITY\"]");
        assertThat(engines.get(1).path("engineType").asText()).isEqualTo("ML_MODEL");
        assertThat(engines.get(1).path("status").asText()).isEqualTo("TIMEOUT");
        assertThat(engines.get(1).has("riskLevel")).isFalse();
        assertThat(engines.get(1).path("scoreBucket").asText()).isEqualTo("UNAVAILABLE");
        assertThat(engines.get(1).path("reasonCodes").toString()).isEqualTo("[\"ML_MODEL_TIMEOUT\"]");
        for (int index = 2; index < 6; index++) {
            assertThat(engines.get(index).path("status").asText())
                    .as("unregistered optional slot %s is descriptive only", engines.get(index).path("engineId").asText())
                    .isEqualTo(FraudEngineStatus.SKIPPED.name());
            assertThat(engines.get(index).path("scoreBucket").asText()).isEqualTo("UNAVAILABLE");
            assertThat(engines.get(index).path("reasonCodes")).isEmpty();
            assertThat(engines.get(index).has("riskLevel")).isFalse();
            assertThat(engines.get(index).has("modelIdentity")).isFalse();
        }

        JsonNode comparison = intelligence.path("comparison");
        assertThat(comparison.path("comparisonType").asText()).isEqualTo("RULES_VS_ML");
        assertThat(comparison.path("comparedEngineIds").toString())
                .isEqualTo("[\"rules.primary\",\"ml.python.primary\"]");
        assertThat(comparison.path("agreementStatus").asText()).isEqualTo("PARTIAL");
        assertThat(comparison.path("riskMismatchStatus").asText()).isEqualTo("NOT_COMPARABLE");
        assertThat(comparison.path("scoreDeltaBucket").asText()).isEqualTo("UNAVAILABLE");
        assertThat(intelligence.path("diagnosticSignals")).isEmpty();
        assertThat(intelligence.path("warnings")).isEmpty();
        assertThat(publishedEvent.has("mlPredictionEvidence")).isFalse();
        assertThat(publishedEvent.path("mlPredictionEvidenceOmissionReason").asText())
                .isEqualTo(MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE.name());

        TransactionScoredEvent published = new com.frauddetection.common.events.kafka.JacksonKafkaDeserializer<>(
                TransactionScoredEvent.class).deserialize(record.topic(), wirePayload);
        assertThat(published.engineIntelligence()).isEqualTo(summary);
        assertThat(published.engineIntelligence().comparison()).isEqualTo(summary.comparison());
        assertThat(published.analystRecommendation()).isEqualTo(recommendation);
        assertThat(new String(wirePayload, java.nio.charset.StandardCharsets.UTF_8))
                .doesNotContain(
                        "FraudEngineAggregationResult",
                        "NormalizedFraudEngineResult",
                        "rawScore",
                        "raw evidence title",
                        "raw evidence description",
                        "raw contribution value",
                        "featureVector",
                        "endpoint",
                        "token",
                        "secret",
                        "stackTrace",
                        "finalDecision",
                        "recommendedAction",
                        "\"approve\"",
                        "\"decline\"",
                        "\"block\""
                );
    }

    private List<String> engineIds(JsonNode engines) {
        List<String> ids = new ArrayList<>();
        engines.forEach(engine -> ids.add(engine.path("engineId").asText()));
        return ids;
    }

    @Test
    void enabledEmissionFailurePublishesBaseEvent() throws Exception {
        TransactionScoredEvent event = harness(true, Optional.empty()).scoreAndCapture();
        assertThat(event.engineIntelligence()).isNull();
        assertThat(event.mlPredictionEvidence()).isNull();
        assertThat(event.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_ENRICHMENT_UNAVAILABLE);
        assertThat(event.analystRecommendation().status().name()).isEqualTo("UNAVAILABLE");
        assertThat(json(event)).doesNotContain("\"engineIntelligence\"", "\"mlPredictionEvidence\"", "raw-secret");
    }

    @Test
    void pipelineUnavailablePublishesDiagnosticUnavailableAndUnavailableRecommendation() {
        TransactionScoredEvent event = eventForOmission(EngineIntelligenceEmissionOmissionReason.PIPELINE_UNAVAILABLE);

        assertThat(event.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_ENRICHMENT_UNAVAILABLE);
        assertThat(event.analystRecommendation().status().name()).isEqualTo("UNAVAILABLE");
    }

    @Test
    void emptyPipelineResultPublishesIntegrityFailureAndUnavailableRecommendation() {
        TransactionScoredEvent event = eventForOmission(EngineIntelligenceEmissionOmissionReason.EMPTY_RESULT);

        assertThat(event.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.EVIDENCE_SOURCE_INTEGRITY_FAILURE);
        assertThat(event.analystRecommendation().status().name()).isEqualTo("UNAVAILABLE");
    }

    @Test
    void enabledEmissionDoesNotChangeBaseScoringFields() {
        TransactionScoredEvent disabled = harness(Optional.empty()).scoreAndCapture();
        TransactionScoredEvent enabled = harness(Optional.of(summary())).scoreAndCapture();

        assertThat(enabled)
                .usingRecursiveComparison()
                .ignoringFields(
                        "eventId",
                        "createdAt",
                        "engineIntelligence",
                        "mlPredictionEvidenceOmissionReason",
                        "analystRecommendation"
                )
                .isEqualTo(disabled);
        assertThat(enabled.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.ML_ENGINE_UNAVAILABLE);
        assertThat(disabled.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_EMISSION_DISABLED);
    }

    private TransactionScoredEvent eventForOmission(EngineIntelligenceEmissionOmissionReason reason) {
        EngineIntelligenceEmissionService emissionService = mock(EngineIntelligenceEmissionService.class);
        when(emissionService.emitIfEnabled(any())).thenReturn(EngineIntelligenceEmissionResult.omitted(reason));
        return harness(emissionService).scoreAndCapture();
    }
}
