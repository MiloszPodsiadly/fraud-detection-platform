package com.frauddetection.scoring.service;

import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.engine.FraudEngineIdentityContract;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlPredictionEvidenceOmissionReason;
import com.frauddetection.common.events.kafka.JacksonKafkaDeserializer;
import com.frauddetection.common.events.kafka.JacksonKafkaSerializer;
import com.frauddetection.common.testsupport.fixture.TransactionFixtures;
import com.frauddetection.scoring.config.KafkaTopicProperties;
import com.frauddetection.scoring.domain.FraudScoringRequest;
import com.frauddetection.scoring.mapper.TransactionScoredEventMapper;
import com.frauddetection.scoring.messaging.KafkaTransactionScoredEventPublisher;
import com.frauddetection.scoring.orchestration.aggregation.EngineIntelligenceEnrichmentResult;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.kafka.core.KafkaTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.ObjectMapper;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;

import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.availableMlSummary;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.harness;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.harnessWithEnrichment;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.mlPredictionEvidence;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.scoreResult;
import static com.frauddetection.scoring.service.TransactionFraudScoringServiceEngineIntelligenceTestSupport.summary;
import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class ProducerEngineIntelligenceKafkaTransportTest {

    private static final String TOPIC = "transactions.scored";

    private final ObjectMapper objectMapper = tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build();
    private final JacksonKafkaSerializer<TransactionScoredEvent> serializer = new JacksonKafkaSerializer<>();
    private final JacksonKafkaDeserializer<TransactionScoredEvent> deserializer =
            new JacksonKafkaDeserializer<>(TransactionScoredEvent.class);

    @Test
    void shippingEmissionPathsRoundTripAsNestedV2WithoutChangingCanonicalScoring() throws Exception {
        TransactionScoredEvent disabled = publishAndRoundTrip(harness(Optional.empty()).scoreAndCapture());

        var currentSummary = summary();
        TransactionScoredEvent enabled = publishAndRoundTrip(harness(Optional.of(currentSummary)).scoreAndCapture());
        TransactionScoredEvent diagnosticFailure = publishAndRoundTrip(
                harness(true, Optional.empty()).scoreAndCapture()
        );
        var evidenceSummary = availableMlSummary();
        var evidence = mlPredictionEvidence();
        TransactionScoredEvent withMlEvidence = publishAndRoundTrip(harnessWithEnrichment(
                EngineIntelligenceEnrichmentResult.withEvidence(evidenceSummary, evidence)
        ).scoreAndCapture());

        assertThat(disabled.eventContractVersion()).isEqualTo(TransactionScoredEvent.CURRENT_CONTRACT_VERSION);
        assertThat(disabled.engineIntelligence()).isNull();
        assertThat(disabled.analystRecommendation().status().name()).isEqualTo("ABSENT");

        assertThat(enabled.eventContractVersion()).isEqualTo(TransactionScoredEvent.CURRENT_CONTRACT_VERSION);
        assertThat(enabled.engineIntelligence()).isEqualTo(currentSummary);
        assertThat(enabled.engineIntelligence().contractVersion())
                .isEqualTo(FraudEngineIdentityContract.ENGINE_INTELLIGENCE_CONTRACT_VERSION);
        assertThat(enabled.engineIntelligence().comparison()).isEqualTo(currentSummary.comparison());
        assertThat(enabled.mlPredictionEvidence()).isNull();
        assertThat(enabled.analystRecommendation().status().name()).isEqualTo("DEGRADED");
        assertThat(enabled.analystRecommendation().recommendation().name()).isEqualTo("RECOMMEND_REVIEW");

        assertThat(diagnosticFailure.engineIntelligence()).isNull();
        assertThat(diagnosticFailure.mlPredictionEvidence()).isNull();
        assertThat(diagnosticFailure.mlPredictionEvidenceOmissionReason())
                .isEqualTo(MlPredictionEvidenceOmissionReason.DIAGNOSTIC_ENRICHMENT_UNAVAILABLE);
        assertThat(diagnosticFailure.analystRecommendation().status().name()).isEqualTo("UNAVAILABLE");

        assertCanonicalScoringFieldsRemain(disabled, enabled);
        assertCanonicalScoringFieldsRemain(disabled, diagnosticFailure);
        assertCanonicalScoringFieldsRemain(disabled, withMlEvidence);
        assertThat(withMlEvidence.engineIntelligence()).isEqualTo(evidenceSummary);
        assertThat(withMlEvidence.mlPredictionEvidence()).isEqualTo(evidence);
        assertThat(withMlEvidence.mlPredictionEvidenceOmissionReason()).isNull();
    }

    @Test
    void sharedExpandedFixturesPassThroughTheRealKafkaPublisherAndWireSerializer() throws Exception {
        Path corpusPath = repositoryRoot().resolve(
                "common-events/src/test/resources/fixtures/engine-intelligence/engine_intelligence_contract_corpus.json"
        );
        JsonNode corpus = objectMapper.readTree(Files.readString(corpusPath));
        List<JsonNode> cases = new ArrayList<>();
        corpus.path("expandedSummaryCases").forEach(cases::add);
        assertThat(cases).hasSize(5);

        for (JsonNode fixtureCase : cases) {
            Path fixturePath = corpusPath.getParent().resolve(fixtureCase.path("fixture").asString());
            EngineIntelligenceSummary summary = objectMapper.readValue(
                    Files.readString(fixturePath), EngineIntelligenceSummary.class
            );
            List<String> expectedEngineIds = new ArrayList<>();
            fixtureCase.path("expectedEngineIds").forEach(engineId -> expectedEngineIds.add(engineId.asString()));
            var input = TransactionFixtures.enrichedTransaction().build();
            var event = new TransactionScoredEventMapper().toEvent(
                    FraudScoringRequest.from(input),
                    scoreResult(),
                    Optional.of(summary),
                    Optional.empty(),
                    Optional.of(MlPredictionEvidenceOmissionReason.EVIDENCE_SOURCE_INTEGRITY_FAILURE),
                    null
            );

            byte[] nestedBytes = new JacksonKafkaSerializer<EngineIntelligenceSummary>().serialize(TOPIC, summary);
            assertThat(nestedBytes.length)
                    .as("bounded nested bytes for %s", fixtureCase.path("caseId").asString())
                    .isBetween(1, FraudEngineIdentityContract.MAX_ENGINE_INTELLIGENCE_SERIALIZED_BYTES);

            TransactionScoredEvent decoded = publishAndRoundTrip(event);
            assertThat(decoded.eventContractVersion()).isEqualTo(TransactionScoredEvent.CURRENT_CONTRACT_VERSION);
            assertThat(decoded.eventId()).isEqualTo(event.eventId());
            assertThat(decoded.transactionId()).isEqualTo(event.transactionId());
            assertThat(decoded.engineIntelligence()).isEqualTo(summary);
            assertThat(decoded.engineIntelligence().contractVersion())
                    .isEqualTo(FraudEngineIdentityContract.EXPANDED_ENGINE_INTELLIGENCE_CONTRACT_VERSION);
            assertThat(decoded.engineIntelligence().engines())
                    .extracting(engine -> engine.engineId())
                    .containsExactlyElementsOf(expectedEngineIds);
            assertThat(decoded.fraudScore()).isEqualTo(event.fraudScore());
            assertThat(decoded.riskLevel()).isEqualTo(event.riskLevel());
            assertThat(decoded.alertRecommended()).isEqualTo(event.alertRecommended());
            assertThat(decoded.reasonCodes()).isEqualTo(event.reasonCodes());
        }
    }

    private void assertCanonicalScoringFieldsRemain(TransactionScoredEvent baseline, TransactionScoredEvent observed) {
        assertThat(observed)
                .usingRecursiveComparison()
                .ignoringFields(
                        "eventId",
                        "createdAt",
                        "engineIntelligence",
                        "mlPredictionEvidence",
                        "mlPredictionEvidenceOmissionReason",
                        "analystRecommendation"
                )
                .isEqualTo(baseline);
        assertThat(observed.fraudScore()).isEqualTo(baseline.fraudScore());
        assertThat(observed.riskLevel()).isEqualTo(baseline.riskLevel());
        assertThat(observed.alertRecommended()).isEqualTo(baseline.alertRecommended());
        assertThat(observed.reasonCodes()).isEqualTo(baseline.reasonCodes());
        assertThat(observed.scoringEvidence()).isEqualTo(baseline.scoringEvidence());
    }

    private TransactionScoredEvent publishAndRoundTrip(TransactionScoredEvent event) {
        @SuppressWarnings("unchecked")
        KafkaTemplate<String, TransactionScoredEvent> kafkaTemplate = mock(KafkaTemplate.class);
        when(kafkaTemplate.send(any(ProducerRecord.class))).thenReturn(CompletableFuture.completedFuture(null));
        KafkaTransactionScoredEventPublisher publisher = new KafkaTransactionScoredEventPublisher(
                kafkaTemplate,
                new KafkaTopicProperties("transactions.enriched", TOPIC, "transactions.dead-letter")
        );

        publisher.publish(event);

        ArgumentCaptor<ProducerRecord<String, TransactionScoredEvent>> recordCaptor =
                ArgumentCaptor.forClass(ProducerRecord.class);
        verify(kafkaTemplate).send(recordCaptor.capture());
        ProducerRecord<String, TransactionScoredEvent> record = recordCaptor.getValue();
        assertThat(record.topic()).isEqualTo(TOPIC);
        assertThat(record.key()).isEqualTo(event.transactionId());

        byte[] wirePayload = serializer.serialize(record.topic(), record.value());
        TransactionScoredEvent decoded = deserializer.deserialize(record.topic(), wirePayload);
        assertThat(decoded.eventId()).isEqualTo(event.eventId());
        assertThat(decoded.transactionId()).isEqualTo(event.transactionId());
        return decoded;
    }

    private Path repositoryRoot() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            if (Files.exists(candidate.resolve("common-events/src/test/resources/fixtures/engine-intelligence"))) {
                return candidate;
            }
        }
        throw new IllegalStateException("ENGINE_INTELLIGENCE_SHARED_FIXTURE_ROOT_NOT_FOUND");
    }
}
