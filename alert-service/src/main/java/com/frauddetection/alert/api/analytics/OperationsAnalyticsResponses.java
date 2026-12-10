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
            List<TimeBucket> activity,
            List<CategoryCount> riskDistribution,
            List<ScoreBin> scoreHistogram
    ) {
        public TransactionAnalytics {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
            scoreHistogram = List.copyOf(scoreHistogram);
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
            List<CategoryCount> statusDistribution
    ) {
        public FraudCaseLifecycleAnalytics {
            statusDistribution = List.copyOf(statusDistribution);
        }
    }
}
