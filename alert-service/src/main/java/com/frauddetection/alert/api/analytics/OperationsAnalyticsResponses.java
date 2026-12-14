package com.frauddetection.alert.api.analytics;

import java.time.Instant;
import java.util.List;

/** Typed, bounded read responses for the Operations Overview. */
public final class OperationsAnalyticsResponses {

    private OperationsAnalyticsResponses() {
    }

    public record Window(
            Instant from,
            Instant to,
            int bucketSeconds,
            String intervalSemantics,
            String timezone,
            String completenessSemantics
    ) {
    }

    public record AnalyticsError(String code, String message) {
    }

    public record TimeBucket(Instant from, Instant to, long count) {
    }

    public record CategoryCount(String category, long count) {
    }

    public record CurrencyValueDistribution(
            String currency,
            long records,
            long recordsWithKnownAmount,
            long recordsWithUnknownAmount,
            String totalAmount
    ) {
    }

    public record ScoreBin(
            String label,
            double lowerInclusive,
            double upperExclusive,
            boolean includesOne,
            long count
    ) {
    }

    public record TransactionAnalytics(
            Instant generatedAt,
            Window window,
            String populationSemantics,
            String coverageSemantics,
            long scoreRecordsInWindow,
            long validScoreRecords,
            long unknownOrInvalidScoreRecords,
            long unknownRiskRecords,
            long reviewRecommendationEligibleRecords,
            long reviewRecommendedRecords,
            long reviewRecommendationUnknownOrExcludedRecords,
            List<TimeBucket> activity,
            List<CategoryCount> riskDistribution,
            List<ScoreBin> scoreHistogram,
            List<CategoryCount> channelDistribution,
            List<CurrencyValueDistribution> currencyValueDistribution
    ) {
        public TransactionAnalytics {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
            scoreHistogram = List.copyOf(scoreHistogram);
            channelDistribution = List.copyOf(channelDistribution);
            currencyValueDistribution = List.copyOf(currencyValueDistribution);
        }
    }

    public record AlertAnalytics(
            Instant generatedAt,
            Window window,
            String populationSemantics,
            String coverageSemantics,
            long alertRecords,
            List<TimeBucket> activity,
            List<CategoryCount> riskDistribution
    ) {
        public AlertAnalytics {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
        }
    }

    public record SuspiciousSignalAnalytics(
            Instant generatedAt,
            Window window,
            String populationSemantics,
            String coverageSemantics,
            long signalRecords,
            List<TimeBucket> activity,
            List<CategoryCount> riskDistribution
    ) {
        public SuspiciousSignalAnalytics {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
        }
    }

    public record FraudCaseLifecycleAnalytics(
            Instant generatedAt,
            String populationSemantics,
            String coverageSemantics,
            long currentCases,
            List<CategoryCount> statusDistribution,
            Instant caseAgingAsOf,
            List<CategoryCount> caseAgingDistribution
    ) {
        public FraudCaseLifecycleAnalytics {
            statusDistribution = List.copyOf(statusDistribution);
            caseAgingDistribution = List.copyOf(caseAgingDistribution);
        }
    }
}
