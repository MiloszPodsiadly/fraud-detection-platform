package com.frauddetection.alert.persistence;

import java.time.Instant;
import java.util.List;

public interface OperationsAnalyticsReadStore {

    TransactionAggregate transactionAnalytics(Instant from, Instant to, int bucketSeconds);

    TimeSeriesAggregate alertAnalytics(Instant from, Instant to, int bucketSeconds);

    TimeSeriesAggregate suspiciousSignalAnalytics(Instant from, Instant to, int bucketSeconds);

    List<CategoryCount> fraudCaseStatusDistribution();

    record BucketCount(Instant from, long count) {
    }

    record CategoryCount(String category, long count) {
    }

    record ScoreBinCount(int bin, long count) {
    }

    record TimeSeriesAggregate(List<BucketCount> activity, List<CategoryCount> categories) {
        public TimeSeriesAggregate {
            activity = List.copyOf(activity);
            categories = List.copyOf(categories);
        }
    }

    record TransactionAggregate(
            long scoreRecordsInWindow,
            long validScoreCount,
            long invalidOrUnknownScoreCount,
            List<BucketCount> activity,
            List<CategoryCount> riskDistribution,
            List<ScoreBinCount> scoreHistogram
    ) {
        public TransactionAggregate {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
            scoreHistogram = List.copyOf(scoreHistogram);
        }
    }
}
