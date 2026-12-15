package com.frauddetection.alert.persistence;

import java.time.Instant;
import java.math.BigDecimal;
import java.util.List;

public interface OperationsAnalyticsReadStore {

    TransactionAggregate transactionAnalytics(Instant from, Instant to, int bucketSeconds);

    TimeSeriesAggregate alertAnalytics(Instant from, Instant to, int bucketSeconds);

    TimeSeriesAggregate suspiciousSignalAnalytics(Instant from, Instant to, int bucketSeconds);

    FraudCaseAggregate fraudCaseAnalytics(Instant asOf);

    record BucketCount(Instant from, long count) {
    }

    record CategoryCount(String category, long count) {
    }

    record ScoreBinCount(int bin, long count) {
    }

    record CurrencyValueCount(
            String currency,
            long records,
            long recordsWithKnownAmount,
            long recordsWithUnknownAmount,
            BigDecimal amountTotal
    ) {
    }

    record FraudCaseAggregate(List<CategoryCount> statusDistribution, List<CategoryCount> caseAgeDistribution) {
        public FraudCaseAggregate {
            statusDistribution = List.copyOf(statusDistribution);
            caseAgeDistribution = List.copyOf(caseAgeDistribution);
        }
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
            List<ScoreBinCount> scoreHistogram,
            List<CategoryCount> reviewRecommendationDistribution,
            List<CategoryCount> channelDistribution,
            List<CurrencyValueCount> currencyValueDistribution
    ) {
        public TransactionAggregate {
            activity = List.copyOf(activity);
            riskDistribution = List.copyOf(riskDistribution);
            scoreHistogram = List.copyOf(scoreHistogram);
            reviewRecommendationDistribution = List.copyOf(reviewRecommendationDistribution);
            channelDistribution = List.copyOf(channelDistribution);
            currencyValueDistribution = List.copyOf(currencyValueDistribution);
        }
    }
}
