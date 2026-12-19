package com.frauddetection.alert.engineintelligence;

import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.frauddetection.alert.persistence.AlertDocument;
import com.frauddetection.alert.persistence.FraudCaseDocument;
import com.frauddetection.alert.persistence.ScoredTransactionDocument;
import com.frauddetection.common.events.contract.TransactionScoredEvent;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.MlModelIdentity;
import com.frauddetection.common.events.intelligence.MlPredictionEvidence;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.kafka.JacksonKafkaSerializer;
import com.frauddetection.common.testsupport.container.FraudPlatformContainers;
import org.apache.kafka.clients.admin.AdminClient;
import org.apache.kafka.clients.consumer.ConsumerConfig;
import org.apache.kafka.clients.consumer.ConsumerRecord;
import org.apache.kafka.clients.consumer.ConsumerRecords;
import org.apache.kafka.clients.consumer.KafkaConsumer;
import org.apache.kafka.clients.producer.KafkaProducer;
import org.apache.kafka.clients.producer.ProducerConfig;
import org.apache.kafka.clients.producer.ProducerRecord;
import org.apache.kafka.clients.producer.RecordMetadata;
import org.apache.kafka.common.TopicPartition;
import org.apache.kafka.common.header.internals.RecordHeaders;
import org.apache.kafka.common.serialization.ByteArrayDeserializer;
import org.apache.kafka.common.serialization.ByteArraySerializer;
import org.apache.kafka.common.serialization.StringDeserializer;
import org.apache.kafka.common.serialization.StringSerializer;
import org.junit.jupiter.api.Test;
import org.bson.Document;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.kafka.config.KafkaListenerEndpointRegistry;
import org.springframework.kafka.listener.MessageListenerContainer;
import org.springframework.kafka.support.KafkaHeaders;
import org.springframework.test.annotation.DirtiesContext;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.locks.LockSupport;
import java.util.function.BooleanSupplier;

import static org.assertj.core.api.Assertions.assertThat;

@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@DirtiesContext
class EngineIntelligencePendingProjectionReliabilityIntegrationTest {

    private static final String SUFFIX = UUID.randomUUID().toString();
    private static final String SOURCE_TOPIC = "transactions.scored.ei-pending." + SUFFIX;
    private static final String EI_DLT = "engine-intelligence.dead-letter.ei-pending." + SUFFIX;
    private static final String EI_REDRIVE = "engine-intelligence.redrive.ei-pending." + SUFFIX;
    private static final String EI_QUARANTINE = "engine-intelligence.quarantine.ei-pending." + SUFFIX;
    private static final String EI_SOURCE_GROUP = "engine-intelligence.ei-pending." + SUFFIX;
    private static final Duration WAIT = Duration.ofSeconds(30);

    @Autowired private MongoTemplate mongoTemplate;
    @Autowired private KafkaListenerEndpointRegistry listenerRegistry;
    @Autowired private EngineIntelligenceProjectionService projectionService;
    @Autowired private EngineIntelligencePendingProjectionProperties pendingProperties;
    @Autowired private AlertServiceMetrics metrics;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        FraudPlatformContainers.startAll();
        registry.add("spring.kafka.bootstrap-servers", () -> FraudPlatformContainers.kafka().getBootstrapServers());
        registry.add("spring.kafka.consumer.group-id", () -> "authoritative-scoring.ei-pending." + SUFFIX);
        registry.add("spring.mongodb.uri", () -> FraudPlatformContainers.mongodb().getReplicaSetUrl("ei_pending_test"));
        registry.add("spring.data.redis.host", () -> FraudPlatformContainers.redis().getHost());
        registry.add("spring.data.redis.port", () -> FraudPlatformContainers.redis().getMappedPort(6379));
        registry.add("spring.data.redis.username", FraudPlatformContainers::redisAlertUsername);
        registry.add("spring.data.redis.password", FraudPlatformContainers::redisAlertPassword);
        registry.add("app.kafka.topics.transaction-scored", () -> SOURCE_TOPIC);
        registry.add("app.kafka.topics.fraud-alerts", () -> "fraud.alerts.ei-pending." + SUFFIX);
        registry.add("app.kafka.topics.fraud-decisions", () -> "fraud.decisions.ei-pending." + SUFFIX);
        registry.add("app.kafka.topics.transactions-dead-letter", () -> "transactions.dead-letter.ei-pending." + SUFFIX);
        registry.add("app.kafka.consumer.engine-intelligence-group-id", () -> EI_SOURCE_GROUP);
        registry.add("app.kafka.consumer.ml-prediction-evidence-group-id", () -> "ml-evidence.ei-pending." + SUFFIX);
        registry.add("app.kafka.consumer.retry-attempts", () -> 3);
        registry.add("app.kafka.consumer.retry-backoff-millis", () -> 25);
        registry.add("app.kafka.engine-intelligence-recovery.dead-letter-topic", () -> EI_DLT);
        registry.add("app.kafka.engine-intelligence-recovery.redrive-topic", () -> EI_REDRIVE);
        registry.add("app.kafka.engine-intelligence-recovery.quarantine-topic", () -> EI_QUARANTINE);
        registry.add("app.kafka.engine-intelligence-recovery.redrive-group-id", () -> "ei-redrive." + SUFFIX);
        registry.add("app.kafka.engine-intelligence-recovery.source-consumer-group", () -> EI_SOURCE_GROUP);
        registry.add("app.kafka.engine-intelligence-recovery.redrive-enabled", () -> true);
        registry.add("app.engine-intelligence.pending-projection.enabled", () -> false);
        registry.add("app.engine-intelligence.pending-projection.batch-size", () -> 10);
        registry.add("app.engine-intelligence.pending-projection.max-attempts", () -> 10);
        registry.add("app.engine-intelligence.pending-projection.retry-delay", () -> "PT0.05S");
        registry.add("app.engine-intelligence.pending-projection.lease-duration", () -> "PT5S");
        registry.add("app.engine-intelligence.pending-projection.max-age", () -> "PT5M");
        registry.add("app.outbox.publisher.enabled", () -> false);
    }

    @Test
    void dedicatedRedriveSurvivesWorkerRestartAndCannotRepeatBaselineEffects() throws Exception {
        TransactionScoredEvent event = canonicalSixEvent(
                "engine-intelligence-recovery-event",
                "engine-intelligence-recovery-transaction",
                "engine-intelligence-recovery-correlation",
                Instant.parse("2026-10-04T19:00:00Z")
        );
        send(event);
        ConsumerRecord<String, byte[]> sourceRecord = awaitRecord(SOURCE_TOPIC, event.transactionId());
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.transactionId())),
                ScoredTransactionDocument.class
        ), "baseline occurrence was not persisted");
        newWorker().recoverPendingProjections();
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.transactionId())),
                EngineIntelligenceProjection.class
        ), "initial EI projection was not persisted");

        mongoTemplate.remove(
                Query.query(Criteria.where("_id").is(event.transactionId())),
                EngineIntelligenceProjection.class
        );
        FraudCaseDocument fraudCaseBefore = baselineFraudCase(event);
        mongoTemplate.insert(fraudCaseBefore);
        Map<String, List<String>> baselineBefore = baselineSnapshot();

        publishDeadLetter(event.transactionId(), sourceRecord.value(), 1, 42L);
        ConsumerRecord<String, byte[]> deadLetter = awaitRecord(EI_DLT, event.transactionId());
        copyToRedrive(deadLetter);
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.eventId())),
                EngineIntelligencePendingProjection.class
        ), "redrive was not durably admitted");

        EngineIntelligencePendingProjection admitted = mongoTemplate.findById(
                event.eventId(),
                EngineIntelligencePendingProjection.class
        );
        assertThat(admitted.getRecoveryProvenance()).isEqualTo(new EngineIntelligenceRecoveryProvenance(
                EngineIntelligenceRecoveryProvenance.CONTRACT_VERSION,
                EI_DLT,
                SOURCE_TOPIC,
                1,
                42L,
                EI_SOURCE_GROUP
        ));

        newWorker().recoverPendingProjections();
        EngineIntelligencePendingProjection recovered = mongoTemplate.findById(
                event.eventId(),
                EngineIntelligencePendingProjection.class
        );
        assertThat(recovered)
                .as(
                        "redrive must complete, status=%s reason=%s",
                        recovered == null ? null : recovered.getStatus(),
                        recovered == null ? null : recovered.getLastReason()
                )
                .isNull();
        assertThat(mongoTemplate.findById(event.transactionId(), EngineIntelligenceProjection.class))
                .satisfies(projection -> {
                    assertThat(projection.getSourceEventId()).isEqualTo(event.eventId());
                    assertThat(projection.getEngines()).extracting(EngineIntelligenceEngineProjection::engineId)
                            .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                                    "merchant.primary", "graph.primary");
                });
        assertThat(baselineSnapshot()).isEqualTo(baselineBefore);
        assertThat(mongoTemplate.findById(fraudCaseBefore.getCaseId(), FraudCaseDocument.class))
                .extracting(FraudCaseDocument::getUpdatedAt)
                .isEqualTo(fraudCaseBefore.getUpdatedAt());

        copyToRedrive(deadLetter);
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.eventId())),
                EngineIntelligencePendingProjection.class
        ), "duplicate redrive was not durably admitted");
        newWorker().recoverPendingProjections();

        assertThat(baselineSnapshot()).isEqualTo(baselineBefore);
        assertThat(countRecords(EI_DLT, event.transactionId())).isEqualTo(1L);
    }

    @Test
    void redriveWithoutOriginalProvenanceIsQuarantined() throws Exception {
        TransactionScoredEvent event = event(
                "engine-intelligence-invalid-recovery-event",
                "engine-intelligence-invalid-recovery-transaction",
                "engine-intelligence-invalid-recovery-correlation",
                Instant.parse("2026-10-04T19:05:00Z")
        );

        sendBytes(EI_REDRIVE, event.transactionId(), serialize(event), new RecordHeaders());

        assertThat(awaitRecord(EI_QUARANTINE, event.transactionId()).value()).isNotEmpty();
        assertThat(mongoTemplate.findById(event.eventId(), EngineIntelligencePendingProjection.class)).isNull();
    }

    @Test
    void canonicalSixEngineEventFlowsThroughScoringProjectionAndExactMlReadersIdempotently() throws Exception {
        TransactionScoredEvent event = canonicalSixEvent(
                "engine-intelligence-canonical-six-event",
                "engine-intelligence-canonical-six-transaction",
                "engine-intelligence-canonical-six-correlation",
                Instant.parse("2026-10-04T19:07:00Z")
        );

        RecordMetadata firstDelivery = send(event);
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.transactionId())),
                ScoredTransactionDocument.class
        ), "authoritative scored reader did not accept the canonical six-slot event");
        awaitCommittedOffset(
                EI_SOURCE_GROUP,
                new TopicPartition(firstDelivery.topic(), firstDelivery.partition()),
                firstDelivery.offset() + 1L
        );
        // The independent EI group may observe the event before baseline persistence and durably defer it.
        // Recover after the authoritative occurrence is visible so the assertion covers both valid arrival orders.
        newWorker().recoverPendingProjections();
        await(() -> mongoTemplate.exists(
                Query.query(new Criteria().andOperator(
                        Criteria.where("_id").is(event.transactionId()),
                            Criteria.where("engineCount").is(6)
                )),
                EngineIntelligenceProjection.class
        ), "EI projection reader did not persist the canonical six-slot summary");
        await(() -> mongoTemplate.exists(
                Query.query(Criteria.where("_id").is(event.eventId())),
                MlPredictionEvidenceProjection.class
        ), "exact ML evidence reader did not accept the same scored event");
        assertThat(mongoTemplate.findById(event.eventId(), EngineIntelligencePendingProjection.class)).isNull();
        assertThat(countRecords(EI_DLT, event.transactionId())).isZero();

        awaitCommittedOffset(
                "authoritative-scoring.ei-pending." + SUFFIX,
                new TopicPartition(firstDelivery.topic(), firstDelivery.partition()),
                firstDelivery.offset() + 1L
        );
        awaitCommittedOffset(EI_SOURCE_GROUP,
                new TopicPartition(firstDelivery.topic(), firstDelivery.partition()), firstDelivery.offset() + 1L);
        awaitCommittedOffset("ml-evidence.ei-pending." + SUFFIX,
                new TopicPartition(firstDelivery.topic(), firstDelivery.partition()), firstDelivery.offset() + 1L);

        EngineIntelligenceProjection projection = mongoTemplate.findById(
                event.transactionId(),
                EngineIntelligenceProjection.class
        );
        assertThat(projection.getSourceEventId()).isEqualTo(event.eventId());
        assertThat(projection.getSourceEventFingerprint())
                .isEqualTo(com.frauddetection.alert.persistence.ScoringOccurrenceFingerprint.from(event));
        assertThat(mongoTemplate.getCollection("engine_intelligence_projections")
                .find(new Document("_id", event.transactionId())).first()).doesNotContainKey("contractVersion");
        assertThat(mongoTemplate.findById(event.eventId(), MlPredictionEvidenceProjection.class).hasEvidence())
                .isTrue();

        Map<String, Long> baselineCountsBeforeDuplicate = baselineCollectionCounts();
        Document mlEvidenceBeforeDuplicate = mongoTemplate.getCollection("ml_prediction_evidence_projections")
                .find(new Document("_id", event.eventId()))
                .first();
        RecordMetadata duplicateDelivery = send(event);
        awaitCommittedOffset(
                "authoritative-scoring.ei-pending." + SUFFIX,
                new TopicPartition(duplicateDelivery.topic(), duplicateDelivery.partition()),
                duplicateDelivery.offset() + 1L
        );
        awaitCommittedOffset(EI_SOURCE_GROUP,
                new TopicPartition(duplicateDelivery.topic(), duplicateDelivery.partition()), duplicateDelivery.offset() + 1L);
        awaitCommittedOffset("ml-evidence.ei-pending." + SUFFIX,
                new TopicPartition(duplicateDelivery.topic(), duplicateDelivery.partition()), duplicateDelivery.offset() + 1L);

        assertThat(baselineCollectionCounts()).isEqualTo(baselineCountsBeforeDuplicate);
        assertThat(mongoTemplate.findById(event.transactionId(), ScoredTransactionDocument.class))
                .satisfies(stored -> {
                    assertThat(stored.getSourceEventId()).isEqualTo(event.eventId());
                    assertThat(stored.getSourceEventFingerprint())
                            .isEqualTo(com.frauddetection.alert.persistence.ScoringOccurrenceFingerprint.from(event));
                });
        AlertDocument storedAlert = mongoTemplate.findOne(
                Query.query(Criteria.where("transactionId").is(event.transactionId())),
                AlertDocument.class
        );
        assertThat(storedAlert).isNotNull();
        assertThat(storedAlert.getSourceEventId()).isEqualTo(event.eventId());
        assertThat(mongoTemplate.getCollection("ml_prediction_evidence_projections")
                .find(new Document("_id", event.eventId())).first()).isEqualTo(mlEvidenceBeforeDuplicate);
        assertThat(mongoTemplate.count(
                Query.query(Criteria.where("_id").is(event.transactionId())),
                EngineIntelligenceProjection.class
        )).isEqualTo(1L);
        assertThat(mongoTemplate.count(
                Query.query(Criteria.where("_id").is(event.eventId())),
                MlPredictionEvidenceProjection.class
        )).isEqualTo(1L);
        assertThat(countRecords(EI_DLT, event.transactionId())).isZero();
    }

    @Test
    void durableDeferralSurvivesWorkerRestartUntilBaselineBecomesAuthoritative() throws Exception {
        Instant occurrenceCreatedAt = Instant.parse("2026-10-04T19:10:00.000000100Z");
        TransactionScoredEvent event = canonicalSixEvent(
                "engine-intelligence-pending-precision-event",
                "engine-intelligence-pending-precision-transaction",
                "engine-intelligence-pending-precision-correlation",
                occurrenceCreatedAt
        );
        EngineIntelligenceSummary canonicalSummary = event.engineIntelligence();
        MlPredictionEvidence exactMlEvidence = event.mlPredictionEvidence();
        mongoTemplate.remove(Query.query(Criteria.where("_id").is(event.eventId())),
                EngineIntelligencePendingProjection.class);
        mongoTemplate.remove(Query.query(Criteria.where("_id").is(event.transactionId())),
                EngineIntelligenceProjection.class);
        mongoTemplate.remove(Query.query(Criteria.where("_id").is(event.transactionId())),
                ScoredTransactionDocument.class);

        MessageListenerContainer baseline = listener("authoritativeTransactionScoredListener");
        baseline.pause();
        await(baseline::isContainerPaused, "baseline consumer did not pause");

        try {
            RecordMetadata sourceRecord = send(event);
            await(() -> mongoTemplate.exists(
                    Query.query(Criteria.where("_id").is(event.eventId())),
                    EngineIntelligencePendingProjection.class
            ), "EI consumer did not durably hand off the pending projection");
            await(() -> mongoTemplate.exists(
                    Query.query(Criteria.where("_id").is(event.eventId())),
                    MlPredictionEvidenceProjection.class
            ), "ML evidence consumer did not persist the exact evidence");
            awaitCommittedOffset(
                    "engine-intelligence.ei-pending." + SUFFIX,
                    new TopicPartition(sourceRecord.topic(), sourceRecord.partition()),
                    sourceRecord.offset() + 1L
            );
            LockSupport.parkNanos(Duration.ofMillis(150).toNanos());
            assertThat(countRecords(EI_DLT, event.transactionId())).isZero();

            newWorker().recoverPendingProjections();
            EngineIntelligencePendingProjection deferred = mongoTemplate.findById(
                    event.eventId(),
                    EngineIntelligencePendingProjection.class
            );
            assertThat(deferred).isNotNull();
            assertThat(deferred.getStatus()).isEqualTo(EngineIntelligencePendingProjectionStatus.PENDING);
            assertThat(deferred.getSourceEventCreatedAt()).isEqualTo(occurrenceCreatedAt);
            assertThat(deferred.getSourceEventCreatedAtText()).isEqualTo(occurrenceCreatedAt.toString());
            assertThat(deferred.getSourceEventCreatedAtEpochSecond())
                    .isEqualTo(occurrenceCreatedAt.getEpochSecond());
            assertThat(deferred.getSourceEventCreatedAtNano()).isEqualTo(occurrenceCreatedAt.getNano());
            assertThat(deferred.getEngineIntelligence()).isEqualTo(canonicalSummary);

            MlPredictionEvidenceProjection evidenceProjection = mongoTemplate.findById(
                    event.eventId(),
                    MlPredictionEvidenceProjection.class
            );
            assertThat(evidenceProjection).isNotNull();
            assertThat(evidenceProjection.hasEvidence()).isTrue();
            assertThat(evidenceProjection.getMlScore()).isEqualTo(exactMlEvidence.mlScore());
            assertThat(evidenceProjection.getMlRiskLevel()).isEqualTo(exactMlEvidence.mlRiskLevel());
            assertThat(evidenceProjection.getModelName()).isEqualTo(exactMlEvidence.modelName());
            assertThat(evidenceProjection.getModelVersion()).isEqualTo(exactMlEvidence.modelVersion());
            assertThat(evidenceProjection.getFeatureContractVersion()).isEqualTo(exactMlEvidence.featureContractVersion());
            assertThat(evidenceProjection.getModelArtifactSha256()).isEqualTo(exactMlEvidence.modelArtifactSha256());
            assertThat(evidenceProjection.getSourceExecutionTimestamp())
                    .isEqualTo(exactMlEvidence.sourceExecutionTimestamp());

            baseline.resume();
            await(() -> mongoTemplate.exists(
                    Query.query(Criteria.where("_id").is(event.transactionId())),
                    ScoredTransactionDocument.class
            ), "baseline occurrence did not become authoritative");
            LockSupport.parkNanos(Duration.ofMillis(75).toNanos());

            newWorker().recoverPendingProjections();
            await(() -> mongoTemplate.exists(
                    Query.query(new Criteria().andOperator(
                            Criteria.where("_id").is(event.transactionId()),
                            Criteria.where("sourceEventId").is(event.eventId())
                    )),
                    EngineIntelligenceProjection.class
            ), "restarted EI worker did not project the authoritative occurrence");

            EngineIntelligenceProjection committed = mongoTemplate.findById(
                    event.transactionId(),
                    EngineIntelligenceProjection.class
            );
            assertThat(committed.getEngines()).extracting(EngineIntelligenceEngineProjection::engineId)
                    .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                            "merchant.primary", "graph.primary");

            assertThat(mongoTemplate.findById(event.eventId(), EngineIntelligencePendingProjection.class)).isNull();
            assertThat(mongoTemplate.count(
                    Query.query(Criteria.where("transactionId").is(event.transactionId())),
                    AlertDocument.class
            )).isEqualTo(1L);
            assertThat(mongoTemplate.count(
                    Query.query(Criteria.where("_id").is(event.transactionId())),
                    ScoredTransactionDocument.class
            )).isEqualTo(1L);
            assertThat(countRecords(EI_DLT, event.transactionId())).isZero();
        } finally {
            baseline.resume();
        }
    }

    private EngineIntelligencePendingProjectionWorker newWorker() {
        return new EngineIntelligencePendingProjectionWorker(
                mongoTemplate,
                projectionService,
                pendingProperties,
                metrics,
                Clock.systemUTC()
        );
    }

    private MessageListenerContainer listener(String id) {
        MessageListenerContainer container = listenerRegistry.getListenerContainer(id);
        assertThat(container).as("Kafka listener " + id).isNotNull();
        return container;
    }

    private RecordMetadata send(TransactionScoredEvent event) throws Exception {
        return sendBytes(SOURCE_TOPIC, event.transactionId(), serialize(event), new RecordHeaders());
    }

    private RecordMetadata sendBytes(
            String topic,
            String key,
            byte[] value,
            RecordHeaders headers
    ) throws Exception {
        Map<String, Object> properties = Map.of(
                ProducerConfig.BOOTSTRAP_SERVERS_CONFIG, FraudPlatformContainers.kafka().getBootstrapServers(),
                ProducerConfig.ACKS_CONFIG, "all"
        );
        try (KafkaProducer<String, byte[]> producer = new KafkaProducer<>(
                properties,
                new StringSerializer(),
                new ByteArraySerializer()
        )) {
            return producer.send(new ProducerRecord<>(topic, null, key, value, headers))
                    .get(10, TimeUnit.SECONDS);
        }
    }

    private byte[] serialize(TransactionScoredEvent event) {
        return new JacksonKafkaSerializer<TransactionScoredEvent>().serialize(SOURCE_TOPIC, event);
    }

    private void publishDeadLetter(String transactionId, byte[] sourcePayload, int sourcePartition, long sourceOffset)
            throws Exception {
        RecordHeaders headers = new RecordHeaders();
        headers.add(KafkaHeaders.DLT_ORIGINAL_TOPIC, SOURCE_TOPIC.getBytes(StandardCharsets.UTF_8));
        headers.add(
                KafkaHeaders.DLT_ORIGINAL_PARTITION,
                ByteBuffer.allocate(Integer.BYTES).putInt(sourcePartition).array()
        );
        headers.add(
                KafkaHeaders.DLT_ORIGINAL_OFFSET,
                ByteBuffer.allocate(Long.BYTES).putLong(sourceOffset).array()
        );
        headers.add(
                KafkaHeaders.DLT_ORIGINAL_CONSUMER_GROUP,
                EI_SOURCE_GROUP.getBytes(StandardCharsets.UTF_8)
        );
        sendBytes(EI_DLT, transactionId, sourcePayload, headers);
    }

    private void copyToRedrive(ConsumerRecord<String, byte[]> deadLetter) throws Exception {
        sendBytes(
                EI_REDRIVE,
                deadLetter.key(),
                deadLetter.value(),
                new RecordHeaders(deadLetter.headers())
        );
    }

    private ConsumerRecord<String, byte[]> awaitRecord(String topic, String key) {
        Map<String, Object> properties = Map.of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, FraudPlatformContainers.kafka().getBootstrapServers(),
                ConsumerConfig.GROUP_ID_CONFIG, "ei-inspection." + UUID.randomUUID(),
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest"
        );
        try (KafkaConsumer<String, byte[]> consumer = new KafkaConsumer<>(
                properties,
                new StringDeserializer(),
                new ByteArrayDeserializer()
        )) {
            List<TopicPartition> partitions = consumer.partitionsFor(topic).stream()
                    .map(info -> new TopicPartition(topic, info.partition()))
                    .toList();
            consumer.assign(partitions);
            consumer.seekToBeginning(partitions);
            long deadline = System.nanoTime() + WAIT.toNanos();
            while (System.nanoTime() < deadline) {
                for (ConsumerRecord<String, byte[]> record : consumer.poll(Duration.ofMillis(250))) {
                    if (key.equals(record.key())) {
                        return record;
                    }
                }
            }
        }
        throw new AssertionError("Kafka record was not available on " + topic);
    }

    private long countRecords(String topic, String key) {
        long count = 0L;
        Map<String, Object> properties = Map.of(
                ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG, FraudPlatformContainers.kafka().getBootstrapServers(),
                ConsumerConfig.GROUP_ID_CONFIG, "ei-retention-inspection." + UUID.randomUUID(),
                ConsumerConfig.AUTO_OFFSET_RESET_CONFIG, "earliest"
        );
        try (KafkaConsumer<String, byte[]> consumer = new KafkaConsumer<>(
                properties,
                new StringDeserializer(),
                new ByteArrayDeserializer()
        )) {
            List<TopicPartition> partitions = consumer.partitionsFor(topic).stream()
                    .map(info -> new TopicPartition(topic, info.partition()))
                    .toList();
            consumer.assign(partitions);
            consumer.seekToBeginning(partitions);
            for (ConsumerRecord<String, byte[]> record : consumer.poll(Duration.ofSeconds(1))) {
                if (key.equals(record.key())) {
                    count++;
                }
            }
        }
        return count;
    }

    private Map<String, List<String>> baselineSnapshot() {
        return Map.of(
                "scored_transactions", documents("scored_transactions"),
                "alerts", documents("alerts"),
                "fraud_cases", documents("fraud_cases"),
                "suspicious_transactions", documents("suspicious_transactions"),
                "fraud_alert_outbox_records", documents("fraud_alert_outbox_records"),
                "ml_prediction_evidence_projections", documents("ml_prediction_evidence_projections"),
                "fraud_feedback_records", documents("fraud_feedback_records"),
                "engine_intelligence_feedback", documents("engine_intelligence_feedback")
        );
    }

    private Map<String, Long> baselineCollectionCounts() {
        return Map.of(
                "scored_transactions", mongoTemplate.getCollection("scored_transactions").countDocuments(),
                "alerts", mongoTemplate.getCollection("alerts").countDocuments(),
                "fraud_cases", mongoTemplate.getCollection("fraud_cases").countDocuments(),
                "suspicious_transactions", mongoTemplate.getCollection("suspicious_transactions").countDocuments(),
                "fraud_alert_outbox_records", mongoTemplate.getCollection("fraud_alert_outbox_records").countDocuments(),
                "ml_prediction_evidence_projections",
                mongoTemplate.getCollection("ml_prediction_evidence_projections").countDocuments(),
                "fraud_feedback_records", mongoTemplate.getCollection("fraud_feedback_records").countDocuments(),
                "engine_intelligence_feedback", mongoTemplate.getCollection("engine_intelligence_feedback").countDocuments()
        );
    }

    private List<String> documents(String collection) {
        List<Document> documents = mongoTemplate.getCollection(collection)
                .find()
                .into(new ArrayList<>());
        return documents.stream()
                .map(Document::toJson)
                .sorted()
                .toList();
    }

    private TransactionScoredEvent event(
            String eventId,
            String transactionId,
            String correlationId,
            Instant createdAt
    ) {
        return event(
                eventId,
                transactionId,
                correlationId,
                createdAt,
                EngineIntelligenceProjectionTestFixtures.minimalSummary(),
                null
        );
    }

    private TransactionScoredEvent canonicalSixEvent(
            String eventId,
            String transactionId,
            String correlationId,
            Instant createdAt
    ) throws Exception {
        EngineIntelligenceSummary summary = canonicalSixSummary();
        MlPredictionEvidence evidence = new MlPredictionEvidence(
                0.70d,
                RiskLevel.HIGH,
                new MlModelIdentity(
                        "python-logistic-fraud-model",
                        "2026-06-18",
                        "feature-contract-2026-06"
                ),
                "c".repeat(64),
                summary.generatedAt()
        );
        return event(eventId, transactionId, correlationId, createdAt, summary, evidence);
    }

    private TransactionScoredEvent event(
            String eventId,
            String transactionId,
            String correlationId,
            Instant createdAt,
            EngineIntelligenceSummary summary,
            MlPredictionEvidence evidence
    ) {
        TransactionScoredEvent source = EngineIntelligenceProjectionTestFixtures.event(
                summary
        );
        return new TransactionScoredEvent(
                eventId,
                transactionId,
                correlationId,
                source.customerId(),
                source.accountId(),
                createdAt,
                source.transactionTimestamp(),
                source.transactionAmount(),
                source.merchantInfo(),
                source.deviceInfo(),
                source.locationInfo(),
                source.customerContext(),
                source.fraudScore(),
                source.riskLevel(),
                source.scoringStrategy(),
                source.modelName(),
                source.modelVersion(),
                source.inferenceTimestamp(),
                source.reasonCodes(),
                source.scoreDetails(),
                source.featureSnapshot(),
                source.alertRecommended(),
                source.scoringEvidence(),
                summary,
                evidence,
                evidence == null ? source.mlPredictionEvidenceOmissionReason() : null,
                source.analystRecommendation()
        );
    }

    private EngineIntelligenceSummary canonicalSixSummary() throws Exception {
        Path current = Path.of(".").toAbsolutePath().normalize();
        Path fixture = null;
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            Path possible = candidate.resolve(Path.of(
                    "common-events", "src", "test", "resources", "fixtures", "engine-intelligence",
                    "engine_intelligence_canonical_six_engine_golden.json"
            ));
            if (Files.isRegularFile(possible)) {
                fixture = possible;
                break;
            }
        }
        if (fixture == null) {
            throw new IllegalStateException("ENGINE_INTELLIGENCE_CANONICAL_FIXTURE_MISSING");
        }
        return tools.jackson.databind.json.JsonMapper.builder().findAndAddModules().build()
                .readValue(Files.readString(fixture), EngineIntelligenceSummary.class);
    }

    private FraudCaseDocument baselineFraudCase(TransactionScoredEvent event) {
        FraudCaseDocument document = new FraudCaseDocument();
        document.setCaseId("engine-intelligence-baseline-case");
        document.setCaseKey("engine-intelligence-baseline-case-key");
        document.setCustomerId(event.customerId());
        document.setTransactionIds(List.of(event.transactionId()));
        document.setCreatedAt(event.createdAt());
        document.setUpdatedAt(event.createdAt());
        return document;
    }

    private void awaitCommittedOffset(String groupId, TopicPartition partition, long expectedOffset) {
        await(() -> {
            try (AdminClient admin = AdminClient.create(Map.of(
                    ConsumerConfig.BOOTSTRAP_SERVERS_CONFIG,
                    FraudPlatformContainers.kafka().getBootstrapServers()
            ))) {
                var committed = admin.listConsumerGroupOffsets(groupId)
                        .partitionsToOffsetAndMetadata()
                        .get(5, TimeUnit.SECONDS)
                        .get(partition);
                return committed != null && committed.offset() >= expectedOffset;
            } catch (Exception exception) {
                return false;
            }
        }, "EI source offset was not committed after durable inbox handoff");
    }

    private void await(BooleanSupplier condition, String failureMessage) {
        long deadline = System.nanoTime() + WAIT.toNanos();
        while (System.nanoTime() < deadline) {
            if (condition.getAsBoolean()) {
                return;
            }
            LockSupport.parkNanos(Duration.ofMillis(50).toNanos());
        }
        throw new AssertionError(failureMessage);
    }
}
