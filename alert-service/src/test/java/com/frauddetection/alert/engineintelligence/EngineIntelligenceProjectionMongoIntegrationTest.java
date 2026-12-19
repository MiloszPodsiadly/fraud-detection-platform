package com.frauddetection.alert.engineintelligence;

import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.frauddetection.alert.controller.ScoredTransactionController;
import com.frauddetection.alert.domain.ScoredTransaction;
import com.frauddetection.alert.domain.ScoringOccurrenceOwnership;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadController;
import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceProjectionReadUnavailableException;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadService;
import com.frauddetection.alert.engineintelligence.api.EngineIntelligenceReadModelMapper;
import com.frauddetection.alert.mapper.AlertResponseMapper;
import com.frauddetection.alert.mapper.EngineIntelligenceResponseMapper;
import com.frauddetection.alert.mapper.ScoredTransactionResponseMapper;
import com.frauddetection.alert.persistence.ScoredTransactionRepository;
import com.frauddetection.alert.service.ScoredTransactionSearchPolicy;
import com.frauddetection.alert.service.TransactionMonitoringUseCase;
import com.frauddetection.common.events.engine.FraudEngineStatus;
import com.frauddetection.common.events.engine.FraudEngineType;
import com.frauddetection.common.events.enums.RiskLevel;
import com.frauddetection.common.events.intelligence.EngineIntelligenceAgreementStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparison;
import com.frauddetection.common.events.intelligence.EngineIntelligenceComparisonType;
import com.frauddetection.common.events.intelligence.EngineIntelligenceDiagnosticSignal;
import com.frauddetection.common.events.intelligence.EngineIntelligenceEngineResult;
import com.frauddetection.common.events.intelligence.EngineIntelligenceRiskMismatchStatus;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceScoreDeltaBucket;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSignalCategory;
import com.frauddetection.common.events.intelligence.EngineIntelligenceSummary;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningCode;
import com.frauddetection.common.events.intelligence.EngineIntelligenceWarningSummary;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.query.Criteria;
import org.springframework.data.mongodb.core.query.Query;
import org.springframework.data.mongodb.core.query.Update;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.SimpleMongoClientDatabaseFactory;
import org.springframework.data.mongodb.core.convert.MappingMongoConverter;
import org.springframework.data.mongodb.core.convert.MongoCustomConversions;
import org.springframework.data.mongodb.core.convert.NoOpDbRefResolver;
import org.springframework.data.mongodb.core.mapping.MongoMappingContext;
import org.springframework.data.mongodb.repository.support.MongoRepositoryFactory;
import org.testcontainers.containers.MongoDBContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.bson.Document;
import tools.jackson.databind.JsonNode;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Optional;
import tools.jackson.databind.json.JsonMapper;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@Testcontainers
class EngineIntelligenceProjectionMongoIntegrationTest {

    private static final Instant T1 = Instant.parse("2026-06-02T08:00:00Z");
    private static final Instant T2 = Instant.parse("2026-06-02T08:05:00Z");

    @Container
    static final MongoDBContainer MONGO = com.frauddetection.common.testsupport.container.MongoTestSupport.newMongoDBContainer();

    private MongoClient mongoClient;
    private MongoTemplate mongoTemplate;
    private EngineIntelligenceProjectionRepository repository;

    @BeforeEach
    void setUp() {
        mongoClient = MongoClients.create(MONGO.getReplicaSetUrl());
        MongoCustomConversions conversions = new EngineIntelligenceMongoConversionsConfiguration()
                .engineIntelligenceMongoCustomConversions();
        MongoMappingContext mappingContext = new MongoMappingContext();
        mappingContext.setSimpleTypeHolder(conversions.getSimpleTypeHolder());
        MappingMongoConverter mappingConverter = new MappingMongoConverter(NoOpDbRefResolver.INSTANCE, mappingContext);
        mappingConverter.setCustomConversions(conversions);
        mappingConverter.afterPropertiesSet();
        mongoTemplate = new MongoTemplate(
                new SimpleMongoClientDatabaseFactory(mongoClient, "fdp95_engine_intelligence_projection"),
                mappingConverter
        );
        mongoTemplate.dropCollection(EngineIntelligenceProjection.class);
        mongoTemplate.dropCollection(EngineIntelligencePendingProjection.class);
        repository = new MongoRepositoryFactory(mongoTemplate)
                .getRepository(EngineIntelligenceProjectionRepository.class);
    }

    @AfterEach
    void tearDown() {
        mongoClient.close();
    }

    @Test
    void sameTransactionProjectionReplacesDocumentInsteadOfAppending() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.fullSummary()
        );

        serviceAt(T1).project(event);
        serviceAt(T2).project(event);

        EngineIntelligenceProjection projection = repository.findById("txn-fdp95-001").orElseThrow();
        assertThat(repository.count()).isEqualTo(1L);
        assertThat(projection.getCreatedAt()).isEqualTo(T1);
        assertThat(projection.getUpdatedAt()).isEqualTo(T2);
        assertThat(projection.getEngineCount()).isEqualTo(6);
        assertThat(projection.getDiagnosticSignalCount()).isEqualTo(2);
        assertThat(projection.getWarningCount()).isEqualTo(2);
        assertThat(projection.getEngines()).hasSize(6);
        assertThat(projection.getDiagnosticSignals()).hasSize(2);
        assertThat(projection.getWarnings()).hasSize(2);
        assertThat(projection.getComparisonType().name()).isEqualTo("RULES_VS_ML");
        assertThat(projection.getComparedEngineIds()).containsExactly("rules.primary", "ml.python.primary");

        var readModel = new EngineIntelligenceReadModelMapper().map(projection);
        assertThat(readModel.comparison().comparisonType().name()).isEqualTo("RULES_VS_ML");
        assertThat(readModel.comparison().comparedEngineIds())
                .containsExactly("rules.primary", "ml.python.primary");
    }

    @Test
    void oldEventWithoutEngineIntelligenceCreatesNoMongoProjection() {
        serviceAt(T1).project(EngineIntelligenceProjectionTestFixtures.oldEvent());

        assertThat(repository.count()).isZero();
        assertThat(repository.findById("txn-fdp95-001")).isEmpty();
    }

    @Test
    void mongoRoundTripPreservesVersionlessCanonicalInventoryAndExactOccurrence() throws Exception {
        var summary = JsonMapper.builder().findAndAddModules().build().readValue(
                Files.readString(canonicalFixture()),
                com.frauddetection.common.events.intelligence.EngineIntelligenceSummary.class
        );
        var event = EngineIntelligenceProjectionTestFixtures.event(summary);

        serviceAt(T1).project(event);

        EngineIntelligenceProjection projection = repository.findById(event.transactionId()).orElseThrow();
        assertThat(projection.getSourceEventId()).isEqualTo(event.eventId());
        assertThat(projection.getSourceEventFingerprint())
                .isEqualTo(com.frauddetection.alert.persistence.ScoringOccurrenceFingerprint.from(event));
        assertThat(projection.getEngines()).extracting(EngineIntelligenceEngineProjection::engineId)
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
        assertThat(storedProjection()).doesNotContainKey("contractVersion");

        var readModel = new EngineIntelligenceReadModelMapper().map(projection);
        assertThat(readModel.engines()).extracting(engine -> engine.engineId())
                .containsExactly("rules.primary", "ml.python.primary", "velocity.primary", "device.primary",
                        "merchant.primary", "graph.primary");
    }

    @Test
    void generatedAtRetainsNanosecondsAcrossInsertReplacementReloadAndRestBoundaries() throws Exception {
        Instant firstGeneratedAt = Instant.parse("2026-12-19T15:52:52.123456789Z");
        Instant replacementGeneratedAt = Instant.parse("2026-12-19T15:52:53.987654321Z");
        ScoringOccurrenceOwnership firstOwnership = new ScoringOccurrenceOwnership(
                "evt-fdp95-first",
                firstGeneratedAt.minusSeconds(1),
                "a".repeat(64)
        );
        ScoringOccurrenceOwnership replacementOwnership = new ScoringOccurrenceOwnership(
                "evt-fdp95-replacement",
                replacementGeneratedAt.minusSeconds(1),
                "b".repeat(64)
        );
        EngineIntelligenceProjection firstCandidate = projectionAt(firstOwnership, firstGeneratedAt);
        EngineIntelligenceProjection replacementCandidate = projectionAt(replacementOwnership, replacementGeneratedAt);
        EngineIntelligenceProjectionWriteFence writeFence = new EngineIntelligenceProjectionWriteFence(mongoTemplate);

        assertThat(firstCandidate.getEngineCount()).isEqualTo(6);
        assertThat(writeFence.write(firstCandidate).status())
                .isEqualTo(EngineIntelligenceProjectionWriteResult.Status.ACCEPTED);

        // Verify the round-trip from persisted state rather than from the candidate instance.
        EngineIntelligenceProjection inserted = repository.findById("txn-fdp95-001").orElseThrow();
        assertThat(inserted.getGeneratedAt()).isEqualTo(firstGeneratedAt);
        Document insertedRaw = storedProjection();
        assertThat(insertedRaw.get("generatedAt"))
                .isInstanceOf(String.class)
                .isEqualTo(firstGeneratedAt.toString());
        assertThat(inserted.getEngines()).hasSize(6);
        assertRestBoundaryFixtures(
                restBoundaryJsonFor(firstOwnership),
                firstGeneratedAt,
                "dedicated_read_model_persisted_insert_response.json",
                "embedded_transaction_engine_intelligence_persisted_insert.json"
        );

        assertThat(writeFence.write(replacementCandidate).status())
                .isEqualTo(EngineIntelligenceProjectionWriteResult.Status.ACCEPTED);
        EngineIntelligenceProjection replaced = repository.findById("txn-fdp95-001").orElseThrow();
        assertThat(replaced.getGeneratedAt()).isEqualTo(replacementGeneratedAt);
        assertThat(replaced.scoringOccurrenceOwnership()).isEqualTo(replacementOwnership);
        Document replacedRaw = storedProjection();
        assertThat(replacedRaw.get("generatedAt"))
                .isInstanceOf(String.class)
                .isEqualTo(replacementGeneratedAt.toString());
        assertThat(replacedRaw.get("sourceEventId")).isEqualTo("evt-fdp95-replacement");
        assertThat(((List<?>) replacedRaw.get("engines"))).hasSize(6);

        assertThat(writeFence.write(replacementCandidate).status())
                .isEqualTo(EngineIntelligenceProjectionWriteResult.Status.ACCEPTED);
        assertThat(writeFence.write(firstCandidate).status())
                .isEqualTo(EngineIntelligenceProjectionWriteResult.Status.STALE);
        EngineIntelligenceProjection afterReplays = repository.findById("txn-fdp95-001").orElseThrow();
        assertThat(afterReplays.getGeneratedAt()).isEqualTo(replacementGeneratedAt);
        assertThat(afterReplays.scoringOccurrenceOwnership()).isEqualTo(replacementOwnership);
        assertRestBoundaryFixtures(
                restBoundaryJsonFor(replacementOwnership),
                replacementGeneratedAt,
                "dedicated_read_model_persisted_nanosecond_response.json",
                "embedded_transaction_engine_intelligence_persisted_nanosecond.json"
        );
    }

    @Test
    void pendingSummaryIsPersistedAsAnExactVersionlessDocumentAndRoundTrips() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.fullSummary()
        );
        new EngineIntelligencePendingProjectionService(mongoTemplate, new EngineIntelligenceProjectionPolicy())
                .defer(event);

        Document pending = mongoTemplate.getCollection("engine_intelligence_pending_projections")
                .find(new Document("_id", event.eventId())).first();
        Document summary = pending.get("engineIntelligence", Document.class);
        assertThat(summary.keySet()).containsExactlyInAnyOrder(
                "generatedAt", "engines", "comparison", "diagnosticSignals", "warnings"
        );
        assertThat(summary).doesNotContainKeys("contractVersion", "engineIntelligenceContractVersion", "_class");

        EngineIntelligencePendingProjection restored = mongoTemplate.findById(
                event.eventId(), EngineIntelligencePendingProjection.class
        );
        assertThat(restored.getEngineIntelligence()).isEqualTo(event.engineIntelligence());
    }

    @Test
    void rejectsMalformedEmbeddedSummaryReadFromMongo() {
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.fullSummary()
        );
        new EngineIntelligencePendingProjectionService(mongoTemplate, new EngineIntelligenceProjectionPolicy())
                .defer(event);
        mongoTemplate.getCollection("engine_intelligence_pending_projections").updateOne(
                new Document("_id", event.eventId()),
                new Document("$set", new Document("engineIntelligence.privateEvidence", "unexpected"))
        );

        Document persisted = mongoTemplate.getCollection("engine_intelligence_pending_projections")
                .find(new Document("_id", event.eventId())).first();
        assertThat(persisted.get("engineIntelligence", Document.class)).containsKey("privateEvidence");
        assertThatThrownBy(() -> mongoTemplate.findById(event.eventId(), EngineIntelligencePendingProjection.class))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_UNKNOWN_FIELD");
    }

    @Test
    void rejectsFlattenedProjectionWithNullLegacyVersionSelectorReadFromMongo() {
        projectAndCorruptIdentity(update().set("contractVersion", null));

        Document persisted = storedProjection();
        assertThat(persisted).containsKey("contractVersion");
        assertThat(persisted.get("contractVersion")).isNull();
        assertThatThrownBy(() -> repository.findById("txn-fdp95-001"))
                .hasRootCauseMessage("ENGINE_INTELLIGENCE_MONGO_LEGACY_VERSION_FIELD_UNSUPPORTED");
    }

    @Test
    void mongoDocumentWithoutComparisonIdentityFailsClosedOnRead() {
        projectAndCorruptIdentity(update().unset("comparisonType").unset("comparedEngineIds"));

        Document beforeRead = storedProjection();
        assertThat(beforeRead).doesNotContainKeys("comparisonType", "comparedEngineIds");

        assertProjectionReadUnavailable();

        Document afterRead = storedProjection();
        assertThat(afterRead).doesNotContainKeys("comparisonType", "comparedEngineIds");
        EngineIntelligenceProjection persisted = repository.findById("txn-fdp95-001").orElseThrow();
        assertThat(persisted.getComparisonType()).isNull();
        assertThat(persisted.getComparedEngineIds()).isNull();
    }

    @Test
    void mongoDocumentMissingOnlyComparisonTypeFailsClosedOnRead() {
        projectAndCorruptIdentity(update().unset("comparisonType"));

        assertProjectionReadUnavailable();
    }

    @Test
    void mongoDocumentMissingOnlyComparedEngineIdsFailsClosedOnRead() {
        projectAndCorruptIdentity(update().unset("comparedEngineIds"));

        assertProjectionReadUnavailable();
    }

    @Test
    void mongoDocumentWithReversedComparedEngineIdsFailsClosedOnRead() {
        projectAndCorruptIdentity(update().set("comparedEngineIds", List.of("ml.python.primary", "rules.primary")));

        assertProjectionReadUnavailable();
    }

    @Test
    void mongoDocumentWithUnsupportedComparedEngineIdsFailsClosedOnRead() {
        projectAndCorruptIdentity(update().set("comparedEngineIds", List.of("rules.primary", "unknown.primary")));

        assertProjectionReadUnavailable();
    }

    @Test
    void mongoDocumentWithUnsupportedComparisonTypeFailsClosedOnRead() {
        projectAndCorruptIdentity(update().set("comparisonType", "RULES_VS_RULES"));
        ScoredTransactionRepository scoredTransactionRepository = mock(ScoredTransactionRepository.class);
        var event = EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        );
        when(scoredTransactionRepository.findById("txn-fdp95-001")).thenReturn(Optional.of(
                new com.frauddetection.alert.mapper.ScoredTransactionDocumentMapper().toDocument(event)
        ));
        EngineIntelligenceReadService readService = new EngineIntelligenceReadService(
                scoredTransactionRepository,
                repository,
                new EngineIntelligenceReadModelMapper()
        );

        assertThatThrownBy(() -> readService.read("txn-fdp95-001"))
                .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class);
        assertThat(storedProjection().getString("comparisonType")).isEqualTo("RULES_VS_RULES");
    }

    @Test
    void mongoDocumentWithAvailableEngineAndUnavailableBucketFailsClosedOnRead() {
        serviceAt(T1).project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        ));
        mongoTemplate.updateFirst(
                transactionQuery(),
                update().set("engines.0.scoreBucket", "UNAVAILABLE"),
                EngineIntelligenceProjection.class
        );

        assertProjectionReadUnavailable();
    }

    private EngineIntelligenceProjectionService serviceAt(Instant instant) {
        return new EngineIntelligenceProjectionService(
                new EngineIntelligenceProjectionWriteFence(mongoTemplate),
                new EngineIntelligenceProjectionMapper(
                        new EngineIntelligenceProjectionPolicy(),
                        Clock.fixed(instant, ZoneOffset.UTC)
                ),
                new AlertServiceMetrics(new SimpleMeterRegistry()),
                mock(com.frauddetection.alert.persistence.ScoredTransactionRepository.class),
                Clock.fixed(instant, ZoneOffset.UTC)
        );
    }

    private EngineIntelligenceProjection projectionAt(
            com.frauddetection.alert.domain.ScoringOccurrenceOwnership ownership,
            Instant generatedAt
    ) {
        EngineIntelligenceProjectionMapper mapper = new EngineIntelligenceProjectionMapper(
                new EngineIntelligenceProjectionPolicy(),
                Clock.fixed(generatedAt, ZoneOffset.UTC)
        );
        EngineIntelligenceProjection result = mapper.map(
                "txn-fdp95-001",
                ownership,
                fullSummaryAt(generatedAt),
                null
        ).projection().orElseThrow();
        assertThat(result.getEngineCount()).isEqualTo(6);
        return result;
    }

    private RestBoundaryJson restBoundaryJsonFor(ScoringOccurrenceOwnership ownership) throws Exception {
        ScoredTransactionRepository scoredTransactionRepository = mock(ScoredTransactionRepository.class);
        when(scoredTransactionRepository.findById("txn-fdp95-001"))
                .thenReturn(Optional.of(scoredDocument(ownership)));
        EngineIntelligenceReadService readService = new EngineIntelligenceReadService(
                scoredTransactionRepository,
                repository,
                new EngineIntelligenceReadModelMapper()
        );
        JsonMapper jsonMapper = JsonMapper.builder().findAndAddModules().build();
        String dedicatedJson = jsonMapper.writeValueAsString(
                new EngineIntelligenceReadController(readService).read("txn-fdp95-001")
        );

        ScoredTransaction scoredTransaction = new ScoredTransaction(
                "txn-fdp95-001", "cust-fdp95-001", "corr-fdp95-001", null,
                ownership.sourceEventCreatedAt(), null, null, 0.82d, RiskLevel.HIGH, true,
                List.of("HIGH_VELOCITY"), null, ownership, null
        );
        TransactionMonitoringUseCase monitoringUseCase = mock(TransactionMonitoringUseCase.class);
        when(monitoringUseCase.getScoredTransaction("txn-fdp95-001")).thenReturn(scoredTransaction);
        ScoredTransactionController scoredTransactionController = new ScoredTransactionController(
                monitoringUseCase,
                new ScoredTransactionResponseMapper(new AlertResponseMapper()),
                readService,
                new EngineIntelligenceResponseMapper(),
                new ScoredTransactionSearchPolicy(),
                new AlertServiceMetrics(new SimpleMeterRegistry())
        );
        String embeddedJson = jsonMapper.writeValueAsString(
                scoredTransactionController.getScoredTransaction("txn-fdp95-001")
        );
        return new RestBoundaryJson(dedicatedJson, embeddedJson);
    }

    private void assertRestBoundaryFixtures(
            RestBoundaryJson responses,
            Instant expectedGeneratedAt,
            String dedicatedFixture,
            String embeddedFixture
    ) throws Exception {
        JsonMapper jsonMapper = JsonMapper.builder().findAndAddModules().build();
        JsonNode dedicated = jsonMapper.readTree(responses.dedicatedJson());
        assertThat(dedicated.path("generatedAt").textValue()).isEqualTo(expectedGeneratedAt.toString());
        assertThat(dedicated.path("engines").size()).isEqualTo(6);
        assertJsonMatchesSharedFixture(dedicatedFixture, responses.dedicatedJson());

        JsonNode embedded = jsonMapper.readTree(responses.embeddedJson()).path("engineIntelligence");
        assertThat(embedded.path("generatedAt").textValue()).isEqualTo(expectedGeneratedAt.toString());
        assertThat(embedded.path("engines").size()).isEqualTo(6);
        JsonNode expectedEmbedded = jsonMapper.readTree(Files.readString(sharedFixture(embeddedFixture)));
        assertThat(embedded).isEqualTo(expectedEmbedded);
    }

    private record RestBoundaryJson(String dedicatedJson, String embeddedJson) {
    }

    private EngineIntelligenceSummary fullSummaryAt(Instant generatedAt) {
        EngineIntelligenceEngineResult rules = new EngineIntelligenceEngineResult(
                "rules.primary", FraudEngineType.RULES, FraudEngineStatus.AVAILABLE,
                RiskLevel.HIGH, EngineIntelligenceScoreBucket.HIGH, List.of("HIGH_VELOCITY")
        );
        EngineIntelligenceEngineResult ml = new EngineIntelligenceEngineResult(
                "ml.python.primary", FraudEngineType.ML_MODEL, FraudEngineStatus.TIMEOUT,
                null, EngineIntelligenceScoreBucket.UNAVAILABLE, List.of("ML_MODEL_TIMEOUT")
        );
        List<EngineIntelligenceEngineResult> engines = List.of(
                rules,
                ml,
                skippedEngine("velocity.primary", FraudEngineType.VELOCITY),
                skippedEngine("device.primary", FraudEngineType.DEVICE_RISK),
                skippedEngine("merchant.primary", FraudEngineType.MERCHANT_RISK),
                skippedEngine("graph.primary", FraudEngineType.GRAPH_RISK)
        );
        EngineIntelligenceComparison comparison = new EngineIntelligenceComparison(
                EngineIntelligenceComparisonType.RULES_VS_ML,
                List.of("rules.primary", "ml.python.primary"),
                EngineIntelligenceAgreementStatus.PARTIAL,
                EngineIntelligenceRiskMismatchStatus.NOT_COMPARABLE,
                EngineIntelligenceScoreDeltaBucket.UNAVAILABLE
        );
        return new EngineIntelligenceSummary(
                generatedAt,
                engines,
                comparison,
                List.of(
                        new EngineIntelligenceDiagnosticSignal(
                                "rules.primary", FraudEngineType.RULES, FraudEngineStatus.AVAILABLE,
                                EngineIntelligenceSignalCategory.FRAUD_SIGNAL, RiskLevel.HIGH,
                                EngineIntelligenceScoreBucket.HIGH, "HIGH_VELOCITY"
                        ),
                        new EngineIntelligenceDiagnosticSignal(
                                "ml.python.primary", FraudEngineType.ML_MODEL, FraudEngineStatus.TIMEOUT,
                                EngineIntelligenceSignalCategory.OPERATIONAL_SIGNAL, null,
                                EngineIntelligenceScoreBucket.UNAVAILABLE, "ML_MODEL_TIMEOUT"
                        )
                ),
                List.of(
                        new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.EVIDENCE_UNSAFE_DROPPED, 1),
                        new EngineIntelligenceWarningSummary(EngineIntelligenceWarningCode.REASON_CODE_LIMIT_APPLIED, 1)
                )
        );
    }

    private EngineIntelligenceEngineResult skippedEngine(String engineId, FraudEngineType engineType) {
        return new EngineIntelligenceEngineResult(
                engineId, engineType, FraudEngineStatus.SKIPPED, null,
                EngineIntelligenceScoreBucket.UNAVAILABLE, List.of()
        );
    }

    private com.frauddetection.alert.persistence.ScoredTransactionDocument scoredDocument(
            ScoringOccurrenceOwnership ownership
    ) {
        var document = new com.frauddetection.alert.persistence.ScoredTransactionDocument();
        document.setTransactionId("txn-fdp95-001");
        document.setSourceEventId(ownership.sourceEventId());
        document.setSourceEventCreatedAt(ownership.sourceEventCreatedAt().toString());
        document.setSourceEventCreatedAtEpochSecond(ownership.sourceEventCreatedAt().getEpochSecond());
        document.setSourceEventCreatedAtNano(ownership.sourceEventCreatedAt().getNano());
        document.setSourceEventFingerprint(ownership.sourceEventFingerprint());
        return document;
    }

    private void projectAndCorruptIdentity(Update update) {
        serviceAt(T1).project(EngineIntelligenceProjectionTestFixtures.event(
                EngineIntelligenceProjectionTestFixtures.minimalSummary()
        ));
        mongoTemplate.updateFirst(transactionQuery(), update, EngineIntelligenceProjection.class);
    }

    private void assertProjectionReadUnavailable() {
        EngineIntelligenceProjection projection = repository.findById("txn-fdp95-001").orElseThrow();

        assertThatThrownBy(() -> new EngineIntelligenceReadModelMapper().map(projection))
                .isInstanceOf(EngineIntelligenceProjectionReadUnavailableException.class);
    }

    private Query transactionQuery() {
        return Query.query(Criteria.where("_id").is("txn-fdp95-001"));
    }

    private Document storedProjection() {
        return mongoTemplate.getCollection("engine_intelligence_projections")
                .find(new Document("_id", "txn-fdp95-001"))
                .first();
    }

    private Path canonicalFixture() {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            Path fixture = candidate.resolve(Path.of(
                    "common-events", "src", "test", "resources", "fixtures", "engine-intelligence",
                    "engine_intelligence_canonical_six_engine_golden.json"
            ));
            if (Files.isRegularFile(fixture)) {
                return fixture;
            }
        }
        throw new IllegalStateException("ENGINE_INTELLIGENCE_CANONICAL_FIXTURE_MISSING");
    }

    private Path sharedFixture(String filename) {
        Path current = Path.of(".").toAbsolutePath().normalize();
        for (Path candidate = current; candidate != null; candidate = candidate.getParent()) {
            Path fixture = candidate.resolve(Path.of(
                    "common-events", "src", "test", "resources", "fixtures", "engine-intelligence", filename
            ));
            if (Files.isRegularFile(fixture)) {
                return fixture;
            }
        }
        throw new IllegalStateException("ENGINE_INTELLIGENCE_SHARED_FIXTURE_MISSING");
    }

    private void assertJsonMatchesSharedFixture(String fixtureName, String response) throws Exception {
        JsonMapper jsonMapper = JsonMapper.builder().findAndAddModules().build();
        JsonNode actual = jsonMapper.readTree(response);
        JsonNode expected = jsonMapper.readTree(Files.readString(sharedFixture(fixtureName)));
        assertThat(actual).isEqualTo(expected);
    }

    private Update update() {
        return new Update();
    }
}
