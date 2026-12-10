package com.frauddetection.alert.persistence;

import com.frauddetection.alert.analytics.OperationsAnalyticsService;
import com.frauddetection.alert.analytics.OperationsAnalyticsWindow;
import com.mongodb.ExplainVerbosity;
import com.mongodb.client.MongoClient;
import com.mongodb.client.MongoClients;
import com.mongodb.client.model.IndexOptions;
import org.bson.Document;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.testcontainers.containers.MongoDBContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.time.Instant;
import java.util.Date;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

@Testcontainers
class OperationsAnalyticsReadStoreMongoIntegrationTest {

    private static final String DATABASE = "operations_analytics_read_test";
    private static final Instant FROM = Instant.parse("2026-01-01T00:00:00Z");
    private static final Instant TO = FROM.plusSeconds(600);

    @Container
    static final MongoDBContainer MONGO = com.frauddetection.common.testsupport.container.MongoTestSupport
            .newMongoDBContainer();

    private MongoClient mongoClient;
    private MongoTemplate mongoTemplate;
    private OperationsAnalyticsService service;

    @BeforeEach
    void setUp() {
        mongoClient = MongoClients.create(MONGO.getReplicaSetUrl());
        mongoTemplate = new MongoTemplate(mongoClient, DATABASE);
        for (String collection : List.of("scored_transactions", "alerts", "suspicious_transactions", "fraud_cases")) {
            mongoTemplate.dropCollection(collection);
        }
        createIndex("scored_transactions", new Document("scoredAt", -1).append("_id", -1),
                "scored_transactions_scored_at_id_idx");
        createIndex("alerts", new Document("alertTimestamp", -1).append("_id", -1),
                "alerts_timestamp_id_idx");
        createIndex("suspicious_transactions", new Document("detectedAt", -1).append("_id", -1),
                "idx_suspicious_tx_cursor_detected_at_id_desc");
        createIndex("fraud_cases", new Document("status", 1).append("createdAt", -1).append("_id", 1),
                "fraud_case_wq_status_created_id_idx");
        service = new OperationsAnalyticsService(new MongoOperationsAnalyticsReadStore(mongoTemplate));
    }

    @AfterEach
    void tearDown() {
        if (mongoClient != null) {
            mongoClient.close();
        }
    }

    @Test
    void aggregatesUseBoundedUtcWindowsPreserveIndependentPopulationsAndCoverScoreEdges() {
        mongoTemplate.getCollection("scored_transactions").insertMany(List.of(
                scored("score-zero", FROM, 0d, "LOW"),
                scored("score-boundary-one", FROM.plusSeconds(299), 0.2d, "MEDIUM"),
                scored("score-boundary-two", FROM.plusSeconds(300), 0.4d, "HIGH"),
                scored("score-one", TO.minusSeconds(1), 1d, "CRITICAL"),
                scored("score-invalid-range", FROM.plusSeconds(120), 1.2d, "FUTURE_RISK"),
                scored("score-invalid-type", FROM.plusSeconds(180), "not-a-number", null),
                scored("score-at-exclusive-end", TO, 0d, "LOW")
        ));
        mongoTemplate.getCollection("alerts").insertMany(List.of(
                timed("alert-in-range", "alertTimestamp", FROM, "HIGH"),
                timed("alert-at-exclusive-end", "alertTimestamp", TO, "CRITICAL")
        ));
        mongoTemplate.getCollection("suspicious_transactions").insertMany(List.of(
                timed("signal-second-bucket", "detectedAt", FROM.plusSeconds(300), "CRITICAL"),
                timed("signal-at-exclusive-end", "detectedAt", TO, "HIGH")
        ));
        mongoTemplate.getCollection("fraud_cases").insertMany(List.of(
                new Document("_id", "case-open").append("status", "OPEN"),
                new Document("_id", "case-resolved").append("status", "RESOLVED"),
                new Document("_id", "case-unknown").append("status", "FUTURE_STATUS"),
                new Document("_id", "case-without-status")
        ));

        var window = new OperationsAnalyticsWindow(FROM, TO, 300);
        var transactions = service.transactions(window);
        var alerts = service.alerts(window);
        var signals = service.suspiciousSignals(window);
        var lifecycle = service.fraudCaseLifecycle();

        assertThat(transactions.scoreRecordsInWindow()).isEqualTo(6);
        assertThat(transactions.validScoreRecords()).isEqualTo(4);
        assertThat(transactions.unknownOrInvalidScoreRecords()).isEqualTo(2);
        assertThat(transactions.unknownRiskRecords()).isEqualTo(2);
        assertThat(transactions.activity()).extracting(bucket -> bucket.count()).containsExactly(4L, 2L);
        assertThat(transactions.riskDistribution()).extracting(item -> item.count())
                .containsExactly(1L, 1L, 1L, 1L, 2L);
        assertThat(transactions.scoreHistogram()).extracting(bin -> bin.count())
                .containsExactly(1L, 1L, 1L, 0L, 1L);
        assertThat(transactions.scoreHistogram().getFirst().lowerInclusive()).isZero();
        assertThat(transactions.scoreHistogram().getLast().includesOne()).isTrue();
        assertThat(alerts.alertRecords()).isEqualTo(1);
        assertThat(alerts.activity()).extracting(bucket -> bucket.count()).containsExactly(1L, 0L);
        assertThat(signals.signalRecords()).isEqualTo(1);
        assertThat(signals.activity()).extracting(bucket -> bucket.count()).containsExactly(0L, 1L);
        assertThat(lifecycle.currentCases()).isEqualTo(4);
        assertThat(lifecycle.statusDistribution()).filteredOn(item -> item.category().equals("UNKNOWN"))
                .singleElement().extracting(item -> item.count()).isEqualTo(2L);

        assertTimestampIndex("scored_transactions", "scoredAt", "scored_transactions_scored_at_id_idx");
        assertTimestampIndex("alerts", "alertTimestamp", "alerts_timestamp_id_idx");
        assertTimestampIndex("suspicious_transactions", "detectedAt", "idx_suspicious_tx_cursor_detected_at_id_desc");
    }

    @Test
    void emptyCompleteWindowReturnsZeroBucketsAndZeroDistributions() {
        var result = service.transactions(new OperationsAnalyticsWindow(FROM, TO, 300));

        assertThat(result.scoreRecordsInWindow()).isZero();
        assertThat(result.validScoreRecords()).isZero();
        assertThat(result.unknownOrInvalidScoreRecords()).isZero();
        assertThat(result.activity()).extracting(bucket -> bucket.count()).containsExactly(0L, 0L);
        assertThat(result.riskDistribution()).allSatisfy(item -> assertThat(item.count()).isZero());
        assertThat(result.scoreHistogram()).allSatisfy(item -> assertThat(item.count()).isZero());
    }

    private void createIndex(String collection, Document keys, String name) {
        mongoTemplate.getCollection(collection).createIndex(keys, new IndexOptions().name(name));
    }

    private void assertTimestampIndex(String collection, String timestampField, String indexName) {
        Document filter = new Document(timestampField,
                new Document("$gte", Date.from(FROM)).append("$lt", Date.from(TO)));
        Document hint = switch (collection) {
            case "scored_transactions" -> new Document("scoredAt", -1).append("_id", -1);
            case "alerts" -> new Document("alertTimestamp", -1).append("_id", -1);
            case "suspicious_transactions" -> new Document("detectedAt", -1).append("_id", -1);
            default -> throw new IllegalArgumentException("Unsupported analytics collection");
        };
        Document explain = mongoTemplate.getCollection(collection)
                .aggregate(List.of(new Document("$match", filter), new Document("$limit", 1)))
                .hint(hint)
                .explain(ExplainVerbosity.EXECUTION_STATS);

        assertThat(explain.toJson()).contains(indexName).doesNotContain("COLLSCAN");
    }

    private static Document scored(String id, Instant timestamp, Object score, String risk) {
        Document document = new Document("_id", id)
                .append("transactionId", id)
                .append("scoredAt", Date.from(timestamp))
                .append("fraudScore", score);
        if (risk != null) {
            document.append("riskLevel", risk);
        }
        return document;
    }

    private static Document timed(String id, String timestampField, Instant timestamp, String risk) {
        return new Document("_id", id)
                .append(timestampField, Date.from(timestamp))
                .append("riskLevel", risk);
    }
}
