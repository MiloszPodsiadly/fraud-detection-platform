package com.frauddetection.alert.persistence;

import com.frauddetection.common.events.model.SupportedCurrencyContract;
import com.mongodb.client.AggregateIterable;
import org.bson.Document;
import org.bson.types.Decimal128;
import org.springframework.data.mongodb.core.MongoTemplate;
import org.springframework.stereotype.Repository;

import java.time.Instant;
import java.math.BigDecimal;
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
    private static final List<String> REVIEW_STATUSES = List.of("AVAILABLE", "DEGRADED");
    private static final List<String> REVIEW_RECOMMENDATIONS = List.of(
            "RECOMMEND_REVIEW", "RECOMMEND_CASE_CREATION", "RECOMMEND_STEP_UP_REVIEW",
            "RECOMMEND_MONITOR", "RECOMMEND_NO_ACTION");
    private static final List<String> REVIEW_REQUIRED_RECOMMENDATIONS = List.of(
            "RECOMMEND_REVIEW", "RECOMMEND_CASE_CREATION", "RECOMMEND_STEP_UP_REVIEW");
    private static final List<String> ACTIVE_CASE_STATUSES = List.of("OPEN", "IN_REVIEW", "ESCALATED", "REOPENED");
    private static final Decimal128 ZERO_AMOUNT = new Decimal128(BigDecimal.ZERO);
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
                        .append("scoreSummary", scoreSummaryFacet())
                        .append("reviewRecommendations", reviewRecommendationFacet())
                        .append("channels", channelFacet())
                        .append("currencies", currencyValueFacet()))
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
                scoreBinCounts(result, "scores"),
                categoryCounts(result, "reviewRecommendations"),
                categoryCounts(result, "channels"),
                currencyValueCounts(result, "currencies")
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
    public FraudCaseAggregate fraudCaseAnalytics(Instant asOf) {
        Document result = aggregate("fraud_cases", List.of(
                new Document("$facet", new Document("statuses", fraudCaseStatusFacet())
                        .append("aging", fraudCaseAgingFacet(Date.from(asOf))))
        ), FRAUD_CASE_STATUS_INDEX);
        return new FraudCaseAggregate(categoryCounts(result, "statuses"), categoryCounts(result, "aging"));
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

    private static List<Document> reviewRecommendationFacet() {
        Object eligible = new Document("$and", List.of(
                new Document("$in", List.of("$analystRecommendation.status", REVIEW_STATUSES)),
                new Document("$in", List.of("$analystRecommendation.recommendation", REVIEW_RECOMMENDATIONS))
        ));
        Object requiresReview = new Document("$in", List.of(
                "$analystRecommendation.recommendation", REVIEW_REQUIRED_RECOMMENDATIONS));
        Object category = new Document("$cond", List.of(eligible,
                new Document("$cond", List.of(requiresReview, "REVIEW_RECOMMENDED", "NO_REVIEW_RECOMMENDATION")),
                "UNKNOWN_OR_EXCLUDED"));
        return List.of(
                new Document("$project", new Document("category", category)),
                new Document("$group", new Document("_id", "$category").append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> channelFacet() {
        Object channel = "$merchantInfo.channel";
        Object isString = new Document("$eq", List.of(new Document("$type", channel), "string"));
        Object category = new Document("$cond", List.of(
                new Document("$eq", List.of(channel, "ECOMMERCE")), "ECOMMERCE",
                new Document("$cond", List.of(
                        new Document("$eq", List.of(channel, "POS")), "POS",
                        new Document("$cond", List.of(isString,
                                new Document("$cond", List.of(new Document("$ne", List.of(channel, "")), "OTHER", "UNKNOWN")),
                                "UNKNOWN"))
                ))
        ));
        return List.of(
                new Document("$project", new Document("category", category)),
                new Document("$group", new Document("_id", "$category").append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> currencyValueFacet() {
        List<String> supportedCurrencies = SupportedCurrencyContract.SUPPORTED_CURRENCIES.stream().sorted().toList();
        Object currencyKnown = new Document("$in", List.of("$transactionAmount.currency", supportedCurrencies));
        Object amount = "$transactionAmount.amount";
        Object validAmount = new Document("$and", List.of(
                currencyKnown,
                new Document("$eq", List.of(new Document("$type", amount), "decimal")),
                new Document("$gt", List.of(amount, ZERO_AMOUNT))
        ));
        Object currency = new Document("$cond", List.of(currencyKnown, "$transactionAmount.currency", "UNKNOWN"));
        return List.of(
                new Document("$project", new Document("currency", currency)
                        .append("knownAmount", new Document("$cond", List.of(validAmount, 1, 0)))
                        .append("unknownAmount", new Document("$cond", List.of(validAmount, 0, 1)))
                        .append("amountValue", new Document("$cond", List.of(validAmount, amount, ZERO_AMOUNT)))),
                new Document("$group", new Document("_id", "$currency")
                        .append("records", new Document("$sum", 1))
                        .append("recordsWithKnownAmount", new Document("$sum", "$knownAmount"))
                        .append("recordsWithUnknownAmount", new Document("$sum", "$unknownAmount"))
                        .append("amountTotal", new Document("$sum", "$amountValue"))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> fraudCaseStatusFacet() {
        return List.of(
                new Document("$group", new Document("_id", new Document("$ifNull", List.of("$status", "UNKNOWN")))
                        .append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
    }

    private static List<Document> fraudCaseAgingFacet(Date asOf) {
        Object validCreatedAt = new Document("$and", List.of(
                new Document("$eq", List.of(new Document("$type", "$createdAt"), "date")),
                new Document("$lte", List.of("$createdAt", asOf))
        ));
        Object ageMillis = new Document("$cond", List.of(validCreatedAt,
                new Document("$subtract", List.of(asOf, "$createdAt")), -1L));
        Object ageBand = new Document("$switch", new Document("branches", List.of(
                new Document("case", new Document("$eq", List.of("$ageMillis", -1L))).append("then", "UNKNOWN"),
                new Document("case", new Document("$lt", List.of("$ageMillis", 86_400_000L))).append("then", "LESS_THAN_24_HOURS"),
                new Document("case", new Document("$lt", List.of("$ageMillis", 604_800_000L))).append("then", "1_TO_7_DAYS"),
                new Document("case", new Document("$lt", List.of("$ageMillis", 2_592_000_000L))).append("then", "7_TO_30_DAYS")
        )).append("default", "MORE_THAN_30_DAYS"));
        return List.of(
                new Document("$match", new Document("status", new Document("$in", ACTIVE_CASE_STATUSES))),
                new Document("$project", new Document("ageMillis", ageMillis)),
                new Document("$project", new Document("ageBand", ageBand)),
                new Document("$group", new Document("_id", "$ageBand").append("count", new Document("$sum", 1))),
                new Document("$sort", new Document("_id", 1))
        );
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

    private static List<CurrencyValueCount> currencyValueCounts(Document facet, String field) {
        return documents(facet.get(field)).stream()
                .map(item -> new CurrencyValueCount(
                        category(item.get("_id")),
                        count(item, "records"),
                        count(item, "recordsWithKnownAmount"),
                        count(item, "recordsWithUnknownAmount"),
                        decimal(item.get("amountTotal"))))
                .toList();
    }

    private static BigDecimal decimal(Object value) {
        if (value instanceof Decimal128 decimal) {
            return decimal.bigDecimalValue();
        }
        if (value instanceof BigDecimal decimal) {
            return decimal;
        }
        throw new IllegalStateException("Operations analytics returned a non-decimal currency total");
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
