package com.frauddetection.alert.governance.audit;

import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.mongodb.ExplainVerbosity;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.mongodb.client.model.InsertManyOptions;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.domain.PageRequest;
import org.springframework.data.domain.Sort;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.data.mongodb.core.index.Index;
import org.springframework.data.mongodb.repository.support.MongoRepositoryFactory;
import org.testcontainers.containers.MongoDBContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

@Testcontainers
class GovernanceAdvisoryAnalyticsScaleMongoIntegrationTest {

    private static final String DATABASE = "governance_analytics_scale_test";
    private static final String COLLECTION = "ml_governance_audit_events";
    private static final int SYNTHETIC_AUDIT_RECORDS = 300_000;
    private static final int INSERT_BATCH_SIZE = 5_000;
    private static final Instant NOW = Instant.parse("2026-12-05T12:00:00Z");
    private static final Instant FROM = NOW.minus(Duration.ofDays(30));

    @Container
    static final MongoDBContainer MONGO = com.frauddetection.common.testsupport.container.MongoTestSupport.newMongoDBContainer();

    private MongoClient mongoClient;
    private MongoTemplate mongoTemplate;

    @BeforeEach
    void setUp() {
        mongoClient = MongoClients.create(MONGO.getReplicaSetUrl());
        mongoTemplate = new MongoTemplate(mongoClient, DATABASE);
        mongoTemplate.dropCollection(COLLECTION);
        mongoTemplate.indexOps(COLLECTION).ensureIndex(
                new Index().on("created_at", Sort.Direction.ASC).named("created_at_idx")
        );
    }

    @AfterEach
    void tearDown() {
        if (mongoClient != null) {
            mongoClient.close();
        }
    }

    @Test
    void analyticsBoundsTheReadAndUsesTheCreatedAtIndexAcrossThreeHundredThousandRecords() throws Exception {
        long insertStarted = System.nanoTime();
        insertSyntheticAuditRecords();
        long insertMillis = Duration.ofNanos(System.nanoTime() - insertStarted).toMillis();
        assertThat(mongoTemplate.getCollection(COLLECTION).countDocuments()).isEqualTo(SYNTHETIC_AUDIT_RECORDS);

        GovernanceAuditRepository repository = new MongoRepositoryFactory(mongoTemplate)
                .getRepository(GovernanceAuditRepository.class);
        List<GovernanceAuditEventDocument> selected = repository
                .findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                        FROM,
                        NOW,
                        PageRequest.of(0, 10_001)
                );
        assertThat(selected).hasSize(10_001);
        assertThat(selected.getFirst().getNote()).isNull();
        assertThat(selected.getFirst().getActorId()).isNull();

        Document filter = new Document("created_at", new Document("$gte", Date.from(FROM)).append("$lt", Date.from(NOW)));
        Document explain = mongoTemplate.getCollection(COLLECTION)
                .find(filter)
                .projection(new Document("_id", 0)
                        .append("advisory_event_id", 1)
                        .append("created_at", 1)
                        .append("decision", 1))
                .sort(new Document("created_at", 1))
                .limit(10_001)
                .explain(ExplainVerbosity.EXECUTION_STATS);
        Document winningPlan = explain.get("queryPlanner", Document.class).get("winningPlan", Document.class);
        Document executionStats = explain.get("executionStats", Document.class);
        long docsExamined = ((Number) executionStats.get("totalDocsExamined")).longValue();
        long keysExamined = ((Number) executionStats.get("totalKeysExamined")).longValue();
        int rowsReturned = ((Number) executionStats.get("nReturned")).intValue();
        assertThat(winningPlan.toJson()).contains("IXSCAN", "created_at_idx").doesNotContain("COLLSCAN");
        assertThat(rowsReturned).isEqualTo(10_001);
        assertThat(docsExamined).isLessThanOrEqualTo(10_001);
        assertThat(keysExamined).isLessThanOrEqualTo(10_001);

        GovernanceAdvisoryClient advisoryClient = mock(GovernanceAdvisoryClient.class);
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));
        GovernanceAdvisoryAnalyticsService service = new GovernanceAdvisoryAnalyticsService(
                repository,
                advisoryClient,
                mock(GovernanceAdvisoryLifecycleService.class),
                mock(AlertServiceMetrics.class),
                Clock.fixed(NOW, ZoneOffset.UTC),
                10_000
        );

        long queryStarted = System.nanoTime();
        GovernanceAdvisoryAnalyticsResponse response = service.analytics(30);
        long queryMillis = Duration.ofNanos(System.nanoTime() - queryStarted).toMillis();
        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("AUDIT_LIMIT_EXCEEDED");
        assertThat(response.totals().advisories()).isZero();
        assertThat(response.reportingMetadata().auditSampleCount()).isZero();
        assertThat(queryMillis).isLessThan(5_000);

        List<Long> concurrentQueryMillis = measureConcurrentAnalyticsReads(service, 4);
        assertThat(concurrentQueryMillis).hasSize(4).allMatch(elapsedMillis -> elapsedMillis < 5_000);

        System.out.printf(
                "GOVERNANCE_ANALYTICS_SCALE records=%d selected=%d keysExamined=%d docsExamined=%d insertMs=%d queryMs=%d serverQueryMs=%s concurrentReaders=%d concurrentMaxMs=%d%n",
                SYNTHETIC_AUDIT_RECORDS,
                rowsReturned,
                keysExamined,
                docsExamined,
                insertMillis,
                queryMillis,
                executionStats.get("executionTimeMillis"),
                concurrentQueryMillis.size(),
                concurrentQueryMillis.stream().mapToLong(Long::longValue).max().orElse(0)
        );
    }

    private List<Long> measureConcurrentAnalyticsReads(GovernanceAdvisoryAnalyticsService service, int readers)
            throws Exception {
        CountDownLatch ready = new CountDownLatch(readers);
        CountDownLatch start = new CountDownLatch(1);
        try (ExecutorService executor = Executors.newFixedThreadPool(readers)) {
            List<Future<Long>> results = new ArrayList<>(readers);
            for (int reader = 0; reader < readers; reader++) {
                results.add(executor.submit(() -> {
                    ready.countDown();
                    if (!start.await(5, TimeUnit.SECONDS)) {
                        throw new IllegalStateException("Concurrent analytics read did not receive its start signal");
                    }
                    long started = System.nanoTime();
                    GovernanceAdvisoryAnalyticsResponse concurrentResponse = service.analytics(30);
                    assertThat(concurrentResponse.status()).isEqualTo("PARTIAL");
                    assertThat(concurrentResponse.reason()).isEqualTo("AUDIT_LIMIT_EXCEEDED");
                    return Duration.ofNanos(System.nanoTime() - started).toMillis();
                }));
            }
            assertThat(ready.await(5, TimeUnit.SECONDS)).isTrue();
            start.countDown();
            List<Long> elapsedMillis = new ArrayList<>(readers);
            for (Future<Long> result : results) {
                elapsedMillis.add(result.get(10, TimeUnit.SECONDS));
            }
            return List.copyOf(elapsedMillis);
        }
    }

    private void insertSyntheticAuditRecords() {
        List<Document> batch = new ArrayList<>(INSERT_BATCH_SIZE);
        long rangeMillis = Duration.between(FROM, NOW).toMillis();
        for (int index = 0; index < SYNTHETIC_AUDIT_RECORDS; index++) {
            long offsetMillis = Math.max(1, rangeMillis * (index + 1L) / (SYNTHETIC_AUDIT_RECORDS + 1L));
            batch.add(new Document("_id", "analytics-audit-%06d".formatted(index))
                    .append("advisory_event_id", "synthetic-advisory-%05d".formatted(index % 10_000))
                    .append("decision", "ACKNOWLEDGED")
                    .append("created_at", Date.from(FROM.plusMillis(offsetMillis)))
                    .append("note", "synthetic test note excluded from the analytics projection")
                    .append("actor_id", "synthetic-test-actor"));
            if (batch.size() == INSERT_BATCH_SIZE) {
                mongoTemplate.getCollection(COLLECTION).insertMany(batch, new InsertManyOptions().ordered(false));
                batch.clear();
            }
        }
        if (!batch.isEmpty()) {
            mongoTemplate.getCollection(COLLECTION).insertMany(batch, new InsertManyOptions().ordered(false));
        }
    }
}
