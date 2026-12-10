package com.frauddetection.alert.persistence;

import com.mongodb.client.AggregateIterable;
import org.bson.Document;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Date;
import java.util.List;
import java.util.concurrent.TimeUnit;

@Repository
public class MongoOperationsAnalyticsReadStore implements OperationsAnalyticsReadStore {

    private static final long QUERY_DEADLINE_MILLIS = 3_000;
    private static final Document SCORED_AT_INDEX = new Document("scoredAt", -1).append("_id", -1);
    private static final Document ALERT_TIMESTAMP_INDEX = new Document("alertTimestamp", -1).append("_id", -1);
    private static final Document SUSPICIOUS_DETECTED_AT_INDEX = new Document("detectedAt", -1).append("_id", -1);
    private static final Document FRAUD_CASE_STATUS_INDEX = new Document("status", 1)
            .append("createdAt", -1).append("_id", 1);
    private final MongoTemplate mongoTemplate;

    public MongoOperationsAnalyticsReadStore(MongoTemplate mongoTemplate) {
        this.mongoTemplate = mongoTemplate;
    }

    @Override
    public TransactionAggregate transactionAnalytics(Instant from, Instant to, int bucketSeconds) {
        Document result = aggregate("scored_transactions", List.of(
                new Document("$match", timestampMatch("scoredAt", from, to)),
                new Document("$facet", new Document("activity", activityFacet("scoredAt", bucketSeconds))
                        .append("risks", categoryFacet("riskLevel"))
                        .append("scores", scoreFacet())
                        .append("scoreSummary", scoreSummaryFacet()))
        ), SCORED_AT_INDEX);

        Document scoreSummary = firstDocument(result, "scoreSummary");
        long scoreRecordsInWindow = count(scoreSummary, "recordCount");
        long validScoreCount = count(scoreSummary, "validScoreCount");
        long invalidOrUnknownScoreCount = count(scoreSummary, "invalidOrUnknownScoreCount");
        return new TransactionAggregate(
                scoreRecordsInWindow,
                validScoreCount,
                invalidOrUnknownScoreCount,
                bucketCounts(result, "activity"),
                categoryCounts(result, "risks"),
                scoreBinCounts(result, "scores")
        );
    }

    @Override
    public TimeSeriesAggregate alertAnalytics(Instant from, Instant to, int bucketSeconds) {
        Document result = aggregate("alerts", List.of(
                new Document("$match", timestampMatch("alertTimestamp", from, to)),
                new Document("$facet", new Document("activity", activityFacet("alertTimestamp", bucketSeconds))
                        .append("categories", categoryFacet("riskLevel")))
        ), ALERT_TIMESTAMP_INDEX);
        return new TimeSeriesAggregate(bucketCounts(result, "activity"), categoryCounts(result, "categories"));
    }

    @Override
    public TimeSeriesAggregate suspiciousSignalAnalytics(Instant from, Instant to, int bucketSeconds) {
        Document result = aggregate("suspicious_transactions", List.of(
                new Document("$match", timestampMatch("detectedAt", from, to)),
                new Document("$facet", new Document("activity", activityFacet("detectedAt", bucketSeconds))
                        .append("categories", categoryFacet("riskLevel")))
        ), SUSPICIOUS_DETECTED_AT_INDEX);
        return new TimeSeriesAggregate(bucketCounts(result, "activity"), categoryCounts(result, "categories"));
    }

    @Override
    public List<CategoryCount> fraudCaseStatusDistribution() {
        List<Document> result = aggregateDocuments("fraud_cases", List.of(
                new Document("$project", new Document("_id", 0).append("status", 1)),
                new Document("$group", new Document("_id", new Document("$ifNull", List.of("$status", "UNKNOWN")))
                        .append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        ), FRAUD_CASE_STATUS_INDEX);
        return result.stream()
                .map(item -> new CategoryCount(category(item.get("_id")), count(item, "count")))
                .toList();
    }

    private Document aggregate(String collection, List<Document> pipeline) {
        return aggregate(collection, pipeline, null);
    }

    private Document aggregate(String collection, List<Document> pipeline, Document indexHint) {
        AggregateIterable<Document> results = mongoTemplate.getCollection(collection)
                .aggregate(pipeline, Document.class)
                .maxTime(QUERY_DEADLINE_MILLIS, TimeUnit.MILLISECONDS);
        if (indexHint != null) {
            results = results.hint(indexHint);
        }
        Document result = results.first();
        return result == null ? new Document() : result;
    }

    private List<Document> aggregateDocuments(String collection, List<Document> pipeline, Document indexHint) {
        AggregateIterable<Document> results = mongoTemplate.getCollection(collection)
                .aggregate(pipeline, Document.class)
                .maxTime(QUERY_DEADLINE_MILLIS, TimeUnit.MILLISECONDS)
                .hint(indexHint);
        return results.into(new ArrayList<>());
    }

    private static Document timestampMatch(String field, Instant from, Instant to) {
        return new Document(field, new Document("$gte", Date.from(from)).append("$lt", Date.from(to)));
    }

    private static List<Document> activityFacet(String field, int bucketSeconds) {
        String unit = bucketSeconds == 300 ? "minute" : bucketSeconds == 86_400 ? "day" : "hour";
        int binSize = bucketSeconds == 300 ? 5 : bucketSeconds == 21_600 ? 6 : 1;
        Document dateTrunc = new Document("date", "$" + field)
                .append("unit", unit)
                .append("binSize", binSize)
                .append("timezone", "UTC");
        return List.of(
                new Document("$group", new Document("_id", new Document("$dateTrunc", dateTrunc))
                        .append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> categoryFacet(String field) {
        return List.of(
                new Document("$group", new Document("_id", new Document("$ifNull", List.of("$" + field, "UNKNOWN")))
                        .append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> scoreFacet() {
        Object validScore = validScoreExpression();
        Object bin = new Document("$cond", List.of(
                new Document("$eq", List.of("$fraudScore", 1d)),
                4,
                new Document("$floor", new Document("$multiply", List.of("$fraudScore", 5)))
        ));
        return List.of(
                new Document("$match", new Document("$expr", validScore)),
                new Document("$group", new Document("_id", bin).append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> scoreSummaryFacet() {
        Object validScore = validScoreExpression();
        return List.of(new Document("$group", new Document("_id", null)
                .append("recordCount", new Document("$sum", 1))
                .append("validScoreCount", sumWhen(validScore))
                .append("invalidOrUnknownScoreCount", sumWhen(new Document("$not", List.of(validScore))))));
    }

    private static Object validScoreExpression() {
        return new Document("$and", List.of(
                new Document("$isNumber", "$fraudScore"),
                new Document("$gte", List.of("$fraudScore", 0d)),
                new Document("$lte", List.of("$fraudScore", 1d))
        ));
    }

    private static Document sumWhen(Object expression) {
        return new Document("$sum", new Document("$cond", List.of(expression, 1, 0)));
    }

    private static Document firstDocument(Document facet, String field) {
        List<Document> results = documents(facet.get(field));
        return results.isEmpty() ? new Document() : results.getFirst();
    }

    private static List<BucketCount> bucketCounts(Document facet, String field) {
        List<BucketCount> results = new ArrayList<>();
        for (Document item : documents(facet.get(field))) {
            Instant bucket = instant(item.get("_id"));
            if (bucket != null) {
                results.add(new BucketCount(bucket, count(item, "count")));
            }
        }
        return List.copyOf(results);
    }

    private static List<CategoryCount> categoryCounts(Document facet, String field) {
        return documents(facet.get(field)).stream()
                .map(item -> new CategoryCount(category(item.get("_id")), count(item, "count")))
                .toList();
    }

    private static List<ScoreBinCount> scoreBinCounts(Document facet, String field) {
        return documents(facet.get(field)).stream()
                .map(item -> new ScoreBinCount(((Number) item.get("_id")).intValue(), count(item, "count")))
                .toList();
    }

    private static List<Document> documents(Object value) {
        if (!(value instanceof List<?> values)) {
            return List.of();
        }
        return values.stream().filter(Document.class::isInstance).map(Document.class::cast).toList();
    }

    private static Instant instant(Object value) {
        if (value instanceof Date date) {
            return date.toInstant();
        }
        if (value instanceof Instant instant) {
            return instant;
        }
        return null;
    }

    private static long count(Document document, String field) {
        Object value = document.get(field);
        return value instanceof Number number ? Math.max(0L, number.longValue()) : 0L;
    }

    private static String category(Object value) {
        return value instanceof String text && !text.isBlank() ? text : "UNKNOWN";
    }
}
