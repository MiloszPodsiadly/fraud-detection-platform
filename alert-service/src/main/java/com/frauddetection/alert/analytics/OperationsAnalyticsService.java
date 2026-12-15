package com.frauddetection.alert.analytics;

import com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses;
import com.frauddetection.alert.domain.FraudCaseStatus;
import com.frauddetection.alert.persistence.OperationsAnalyticsReadStore;
import com.frauddetection.common.events.model.SupportedCurrencyContract;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import static com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses.CategoryCount;
import static com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses.CurrencyValueDistribution;
import static com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses.ScoreBin;
import static com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses.TimeBucket;
import static com.frauddetection.alert.api.analytics.OperationsAnalyticsResponses.Window;

@Service
public class OperationsAnalyticsService {

    private static final List<String> RISK_LEVELS = List.of("LOW", "MEDIUM", "HIGH", "CRITICAL");
    private static final List<String> RISK_LEVELS_WITH_UNKNOWN = List.of("LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN");
    private static final List<Double> SCORE_BOUNDARIES = List.of(0d, 0.2d, 0.4d, 0.6d, 0.8d, 1d);
    private static final List<String> REVIEW_RECOMMENDATION_STATES = List.of(
            "REVIEW_RECOMMENDED", "NO_REVIEW_RECOMMENDATION", "UNKNOWN_OR_EXCLUDED");
    private static final List<String> CHANNELS = List.of("ECOMMERCE", "POS", "OTHER", "UNKNOWN");
    private static final List<String> CURRENCIES = SupportedCurrencyContract.SUPPORTED_CURRENCIES.stream()
            .sorted().collect(Collectors.collectingAndThen(Collectors.toList(), values -> {
                values.add("UNKNOWN");
                return List.copyOf(values);
            }));
    private static final List<String> CASE_AGE_BANDS = List.of(
            "LESS_THAN_24_HOURS", "1_TO_7_DAYS", "7_TO_30_DAYS", "MORE_THAN_30_DAYS", "UNKNOWN");

    private final OperationsAnalyticsReadStore readStore;
    private final Clock clock;

    @Autowired
    public OperationsAnalyticsService(OperationsAnalyticsReadStore readStore) {
        this(readStore, Clock.systemUTC());
    }

    OperationsAnalyticsService(OperationsAnalyticsReadStore readStore, Clock clock) {
        this.readStore = readStore;
        this.clock = clock;
    }

    public OperationsAnalyticsResponses.TransactionAnalytics transactions(OperationsAnalyticsWindow window) {
        var result = readStore.transactionAnalytics(window.from(), window.to(), window.bucketSeconds());
        Map<Instant, Long> activityCounts = result.activity().stream()
                .collect(Collectors.toMap(OperationsAnalyticsReadStore.BucketCount::from,
                        OperationsAnalyticsReadStore.BucketCount::count, Long::sum));
        long unknownRiskCount = unknownCount(result.riskDistribution());
        List<CategoryCount> recommendationDistribution = categories(
                REVIEW_RECOMMENDATION_STATES, result.reviewRecommendationDistribution());
        long reviewRecommended = categoryCount(recommendationDistribution, "REVIEW_RECOMMENDED");
        long notReviewRecommended = categoryCount(recommendationDistribution, "NO_REVIEW_RECOMMENDATION");
        long recommendationEligible = reviewRecommended + notReviewRecommended;
        return new OperationsAnalyticsResponses.TransactionAnalytics(
                clock.instant(),
                responseWindow(window),
                "CURRENT_LATEST_SCORE_RECORDS_BY_SCORED_AT_NOT_ALL_SCORING_OCCURRENCES",
                "CURRENT_SCORE_PROJECTION_WITH_SCORED_AT_ONLY; RESCORING_HISTORY_AND_MISSING_TIMESTAMPS_NOT_INCLUDED; REVIEW_RATE_DENOMINATOR_REQUIRES_AVAILABLE_OR_DEGRADED_KNOWN_RECOMMENDATION",
                result.scoreRecordsInWindow(),
                result.validScoreCount(),
                result.invalidOrUnknownScoreCount(),
                unknownRiskCount,
                recommendationEligible,
                reviewRecommended,
                Math.max(0L, result.scoreRecordsInWindow() - recommendationEligible),
                buckets(window, activityCounts),
                categories(RISK_LEVELS_WITH_UNKNOWN, result.riskDistribution()),
                scoreBins(result.scoreHistogram()),
                categories(CHANNELS, result.channelDistribution()),
                currencyValues(result.currencyValueDistribution())
        );
    }

    public OperationsAnalyticsResponses.AlertAnalytics alerts(OperationsAnalyticsWindow window) {
        var result = readStore.alertAnalytics(window.from(), window.to(), window.bucketSeconds());
        Map<Instant, Long> activityCounts = result.activity().stream()
                .collect(Collectors.toMap(OperationsAnalyticsReadStore.BucketCount::from,
                        OperationsAnalyticsReadStore.BucketCount::count, Long::sum));
        long alertRecords = result.categories().stream().mapToLong(OperationsAnalyticsReadStore.CategoryCount::count).sum();
        return new OperationsAnalyticsResponses.AlertAnalytics(
                clock.instant(), responseWindow(window),
                "PERSISTED_ALERT_RECORDS_BY_ALERT_OCCURRENCE_TIMESTAMP",
                "PERSISTED_ALERTS_WITH_ALERT_TIMESTAMP_ONLY; MISSING_ALERT_TIMESTAMPS_EXCLUDED",
                alertRecords, buckets(window, activityCounts), categories(RISK_LEVELS_WITH_UNKNOWN, result.categories())
        );
    }

    public OperationsAnalyticsResponses.SuspiciousSignalAnalytics suspiciousSignals(OperationsAnalyticsWindow window) {
        var result = readStore.suspiciousSignalAnalytics(window.from(), window.to(), window.bucketSeconds());
        Map<Instant, Long> activityCounts = result.activity().stream()
                .collect(Collectors.toMap(OperationsAnalyticsReadStore.BucketCount::from,
                        OperationsAnalyticsReadStore.BucketCount::count, Long::sum));
        long signalRecords = result.categories().stream().mapToLong(OperationsAnalyticsReadStore.CategoryCount::count).sum();
        return new OperationsAnalyticsResponses.SuspiciousSignalAnalytics(
                clock.instant(), responseWindow(window),
                "PERSISTED_SUSPICIOUS_TRANSACTION_RECORDS_BY_DETECTION_TIMESTAMP",
                "PERSISTED_SIGNALS_WITH_DETECTION_TIMESTAMP_ONLY; MISSING_DETECTION_TIMESTAMPS_EXCLUDED",
                signalRecords, buckets(window, activityCounts), categories(RISK_LEVELS_WITH_UNKNOWN, result.categories())
        );
    }

    public OperationsAnalyticsResponses.FraudCaseLifecycleAnalytics fraudCaseLifecycle() {
        Instant asOf = clock.instant().truncatedTo(ChronoUnit.MILLIS);
        OperationsAnalyticsReadStore.FraudCaseAggregate aggregate = readStore.fraudCaseAnalytics(asOf);
        List<OperationsAnalyticsReadStore.CategoryCount> stored = aggregate.statusDistribution();
        Map<String, Long> grouped = new HashMap<>();
        stored.forEach(item -> grouped.merge(
                knownStatus(item.category()) ? item.category() : "UNKNOWN", item.count(), Long::sum));
        List<CategoryCount> statusCounts = new ArrayList<>();
        for (FraudCaseStatus status : FraudCaseStatus.values()) {
            statusCounts.add(new CategoryCount(status.name(), grouped.getOrDefault(status.name(), 0L)));
        }
        statusCounts.add(new CategoryCount("UNKNOWN", grouped.getOrDefault("UNKNOWN", 0L)));
        long total = statusCounts.stream().mapToLong(CategoryCount::count).sum();
        return new OperationsAnalyticsResponses.FraudCaseLifecycleAnalytics(
                asOf, "CURRENT_PERSISTED_CASES_BY_CURRENT_LIFECYCLE_STATUS",
                "CURRENT_STATUS_SNAPSHOT; NOT_STATUS_TRANSITION_HISTORY; AGE_USES_CREATED_AT_FOR_OPEN_IN_REVIEW_ESCALATED_AND_REOPENED_CASES",
                total, statusCounts, asOf, categories(CASE_AGE_BANDS, aggregate.caseAgeDistribution()));
    }

    private static Window responseWindow(OperationsAnalyticsWindow window) {
        return new Window(window.from(), window.to(), window.bucketSeconds(),
                OperationsAnalyticsWindow.INTERVAL_SEMANTICS, OperationsAnalyticsWindow.TIMEZONE,
                OperationsAnalyticsWindow.COMPLETENESS_SEMANTICS);
    }

    private static List<TimeBucket> buckets(OperationsAnalyticsWindow window, Map<Instant, Long> counts) {
        List<TimeBucket> result = new ArrayList<>();
        long step = window.bucketSeconds();
        for (Instant cursor = window.from(); cursor.isBefore(window.to()); cursor = cursor.plusSeconds(step)) {
            result.add(new TimeBucket(cursor, cursor.plusSeconds(step), Math.max(0L, counts.getOrDefault(cursor, 0L))));
        }
        return List.copyOf(result);
    }

    private static List<CategoryCount> categories(
            List<String> orderedCategories,
            List<OperationsAnalyticsReadStore.CategoryCount> stored
    ) {
        Map<String, Long> counts = new HashMap<>();
        stored.forEach(item -> counts.merge(
                orderedCategories.contains(item.category()) ? item.category() : "UNKNOWN", item.count(), Long::sum));
        return orderedCategories.stream()
                .map(category -> new CategoryCount(category, Math.max(0L, counts.getOrDefault(category, 0L)))
                ).toList();
    }

    private static long unknownCount(List<OperationsAnalyticsReadStore.CategoryCount> categories) {
        return categories.stream()
                .filter(item -> !RISK_LEVELS.contains(item.category()))
                .mapToLong(OperationsAnalyticsReadStore.CategoryCount::count)
                .sum();
    }

    private static long categoryCount(List<CategoryCount> categories, String category) {
        return categories.stream().filter(item -> item.category().equals(category))
                .mapToLong(CategoryCount::count).findFirst().orElse(0L);
    }

    private static List<CurrencyValueDistribution> currencyValues(
            List<OperationsAnalyticsReadStore.CurrencyValueCount> stored
    ) {
        Map<String, OperationsAnalyticsReadStore.CurrencyValueCount> values = stored.stream()
                .collect(Collectors.toMap(
                        item -> CURRENCIES.contains(item.currency()) ? item.currency() : "UNKNOWN",
                        item -> item,
                        (left, right) -> new OperationsAnalyticsReadStore.CurrencyValueCount(
                                left.currency(), left.records() + right.records(),
                                left.recordsWithKnownAmount() + right.recordsWithKnownAmount(),
                                left.recordsWithUnknownAmount() + right.recordsWithUnknownAmount(),
                                safeAmount(left.amountTotal()).add(safeAmount(right.amountTotal()))
                        )
                ));
        return CURRENCIES.stream().map(currency -> {
            OperationsAnalyticsReadStore.CurrencyValueCount value = values.get(currency);
            BigDecimal amount = value == null ? BigDecimal.ZERO : safeAmount(value.amountTotal());
            return new CurrencyValueDistribution(currency,
                    value == null ? 0 : Math.max(0L, value.records()),
                    value == null ? 0 : Math.max(0L, value.recordsWithKnownAmount()),
                    value == null ? 0 : Math.max(0L, value.recordsWithUnknownAmount()),
                    amount.toPlainString());
        }).toList();
    }

    private static BigDecimal safeAmount(BigDecimal amount) {
        return amount == null ? BigDecimal.ZERO : amount;
    }

    private static List<ScoreBin> scoreBins(List<OperationsAnalyticsReadStore.ScoreBinCount> stored) {
        Map<Integer, Long> counts = stored.stream()
                .collect(Collectors.toMap(OperationsAnalyticsReadStore.ScoreBinCount::bin,
                        OperationsAnalyticsReadStore.ScoreBinCount::count, Long::sum));
        List<ScoreBin> result = new ArrayList<>();
        for (int index = 0; index < SCORE_BOUNDARIES.size() - 1; index++) {
            double lower = SCORE_BOUNDARIES.get(index);
            double upper = SCORE_BOUNDARIES.get(index + 1);
            result.add(new ScoreBin(String.format(java.util.Locale.ROOT, "%.2f–%.2f", lower, upper),
                    lower, upper, index == SCORE_BOUNDARIES.size() - 2,
                    Math.max(0L, counts.getOrDefault(index, 0L))));
        }
        return List.copyOf(result);
    }

    private static boolean knownStatus(String status) {
        try {
            FraudCaseStatus.valueOf(status);
            return true;
        } catch (IllegalArgumentException | NullPointerException ignored) {
            return false;
        }
    }
}
