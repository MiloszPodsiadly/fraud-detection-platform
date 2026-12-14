package com.frauddetection.alert.analytics;

import com.frauddetection.alert.domain.FraudCaseStatus;
import com.frauddetection.alert.persistence.OperationsAnalyticsReadStore;
import org.junit.jupiter.api.Test;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.math.BigDecimal;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class OperationsAnalyticsServiceTest {

    private static final Instant FROM = Instant.parse("2026-01-01T00:00:00Z");
    private static final Instant TO = FROM.plusSeconds(600);
    private static final Instant NOW = Instant.parse("2026-01-02T00:00:00Z");

    @Test
    void transactionAnalyticsFillsEmptyBucketsAndKeepsUnknownPopulationVisible() {
        OperationsAnalyticsReadStore store = mock(OperationsAnalyticsReadStore.class);
        when(store.transactionAnalytics(FROM, TO, 300)).thenReturn(new OperationsAnalyticsReadStore.TransactionAggregate(
                4,
                3,
                1,
                List.of(new OperationsAnalyticsReadStore.BucketCount(FROM, 2)),
                List.of(
                        new OperationsAnalyticsReadStore.CategoryCount("LOW", 1),
                        new OperationsAnalyticsReadStore.CategoryCount("MEDIUM", 1),
                        new OperationsAnalyticsReadStore.CategoryCount("UNRECOGNIZED", 2)
                ),
                List.of(
                        new OperationsAnalyticsReadStore.ScoreBinCount(0, 1),
                        new OperationsAnalyticsReadStore.ScoreBinCount(4, 2)
                ),
                List.of(
                        new OperationsAnalyticsReadStore.CategoryCount("REVIEW_RECOMMENDED", 1),
                        new OperationsAnalyticsReadStore.CategoryCount("NO_REVIEW_RECOMMENDATION", 1),
                        new OperationsAnalyticsReadStore.CategoryCount("UNKNOWN_OR_EXCLUDED", 2)
                ),
                List.of(
                        new OperationsAnalyticsReadStore.CategoryCount("ECOMMERCE", 2),
                        new OperationsAnalyticsReadStore.CategoryCount("UNKNOWN", 2)
                ),
                List.of(
                        new OperationsAnalyticsReadStore.CurrencyValueCount("PLN", 2, 1, 1, new BigDecimal("12.30")),
                        new OperationsAnalyticsReadStore.CurrencyValueCount("UNKNOWN", 2, 0, 2, BigDecimal.ZERO)
                )
        ));

        var result = service(store).transactions(new OperationsAnalyticsWindow(FROM, TO, 300));

        assertThat(result.generatedAt()).isEqualTo(NOW);
        assertThat(result.window().intervalSemantics()).isEqualTo("UTC_HALF_OPEN");
        assertThat(result.window().timezone()).isEqualTo("UTC");
        assertThat(result.window().completenessSemantics()).isEqualTo("COMPLETE_CLOSED_BUCKETS_ONLY");
        assertThat(result.populationSemantics()).contains("NOT_ALL_SCORING_OCCURRENCES");
        assertThat(result.coverageSemantics()).contains("MISSING_TIMESTAMPS_NOT_INCLUDED");
        assertThat(result.scoreRecordsInWindow()).isEqualTo(4);
        assertThat(result.validScoreRecords()).isEqualTo(3);
        assertThat(result.unknownOrInvalidScoreRecords()).isEqualTo(1);
        assertThat(result.unknownRiskRecords()).isEqualTo(2);
        assertThat(result.activity()).extracting(bucket -> bucket.count()).containsExactly(2L, 0L);
        assertThat(result.riskDistribution()).extracting(category -> category.category())
                .containsExactly("LOW", "MEDIUM", "HIGH", "CRITICAL", "UNKNOWN");
        assertThat(result.riskDistribution()).extracting(category -> category.count())
                .containsExactly(1L, 1L, 0L, 0L, 2L);
        assertThat(result.scoreHistogram()).hasSize(5);
        assertThat(result.scoreHistogram()).extracting(bin -> bin.count()).containsExactly(1L, 0L, 0L, 0L, 2L);
        assertThat(result.scoreHistogram().getFirst().lowerInclusive()).isZero();
        assertThat(result.scoreHistogram().getLast().upperExclusive()).isEqualTo(1d);
        assertThat(result.scoreHistogram().getLast().includesOne()).isTrue();
        assertThat(result.reviewRecommendationEligibleRecords()).isEqualTo(2);
        assertThat(result.reviewRecommendedRecords()).isEqualTo(1);
        assertThat(result.reviewRecommendationUnknownOrExcludedRecords()).isEqualTo(2);
        assertThat(result.channelDistribution()).extracting(item -> item.count())
                .containsExactly(2L, 0L, 0L, 2L);
        assertThat(result.currencyValueDistribution()).filteredOn(item -> item.currency().equals("PLN"))
                .singleElement().satisfies(item -> {
                    assertThat(item.records()).isEqualTo(2);
                    assertThat(item.recordsWithKnownAmount()).isEqualTo(1);
                    assertThat(item.recordsWithUnknownAmount()).isEqualTo(1);
                    assertThat(item.totalAmount()).isEqualTo("12.30");
                });
        verify(store).transactionAnalytics(FROM, TO, 300);
    }

    @Test
    void alertsAndSuspiciousSignalsUseSeparateTimestampedSources() {
        OperationsAnalyticsReadStore store = mock(OperationsAnalyticsReadStore.class);
        when(store.alertAnalytics(FROM, TO, 300)).thenReturn(new OperationsAnalyticsReadStore.TimeSeriesAggregate(
                List.of(new OperationsAnalyticsReadStore.BucketCount(FROM, 3)),
                List.of(new OperationsAnalyticsReadStore.CategoryCount("HIGH", 3))
        ));
        when(store.suspiciousSignalAnalytics(FROM, TO, 300)).thenReturn(new OperationsAnalyticsReadStore.TimeSeriesAggregate(
                List.of(new OperationsAnalyticsReadStore.BucketCount(FROM.plusSeconds(300), 2)),
                List.of(new OperationsAnalyticsReadStore.CategoryCount("CRITICAL", 2))
        ));

        var service = service(store);
        var alerts = service.alerts(new OperationsAnalyticsWindow(FROM, TO, 300));
        var signals = service.suspiciousSignals(new OperationsAnalyticsWindow(FROM, TO, 300));

        assertThat(alerts.alertRecords()).isEqualTo(3);
        assertThat(alerts.activity()).extracting(bucket -> bucket.count()).containsExactly(3L, 0L);
        assertThat(alerts.populationSemantics()).contains("ALERT_OCCURRENCE_TIMESTAMP");
        assertThat(alerts.coverageSemantics()).contains("MISSING_ALERT_TIMESTAMPS_EXCLUDED");
        assertThat(signals.signalRecords()).isEqualTo(2);
        assertThat(signals.activity()).extracting(bucket -> bucket.count()).containsExactly(0L, 2L);
        assertThat(signals.populationSemantics()).contains("DETECTION_TIMESTAMP");
        assertThat(signals.coverageSemantics()).contains("MISSING_DETECTION_TIMESTAMPS_EXCLUDED");
    }

    @Test
    void lifecycleCountsDescribeCurrentCasesAndNormalizeUnexpectedStatuses() {
        OperationsAnalyticsReadStore store = mock(OperationsAnalyticsReadStore.class);
        when(store.fraudCaseAnalytics(NOW)).thenReturn(new OperationsAnalyticsReadStore.FraudCaseAggregate(
                List.of(
                        new OperationsAnalyticsReadStore.CategoryCount(FraudCaseStatus.OPEN.name(), 4),
                        new OperationsAnalyticsReadStore.CategoryCount("UNEXPECTED", 2)
                ),
                List.of(
                        new OperationsAnalyticsReadStore.CategoryCount("1_TO_7_DAYS", 4),
                        new OperationsAnalyticsReadStore.CategoryCount("UNKNOWN", 2)
                )
        ));

        var result = service(store).fraudCaseLifecycle();

        assertThat(result.generatedAt()).isEqualTo(NOW);
        assertThat(result.populationSemantics()).isEqualTo("CURRENT_PERSISTED_CASES_BY_CURRENT_LIFECYCLE_STATUS");
        assertThat(result.coverageSemantics()).contains("NOT_STATUS_TRANSITION_HISTORY", "AGE_USES_CREATED_AT");
        assertThat(result.currentCases()).isEqualTo(6);
        assertThat(result.caseAgingAsOf()).isEqualTo(NOW);
        assertThat(result.statusDistribution()).hasSize(FraudCaseStatus.values().length + 1);
        assertThat(result.statusDistribution()).filteredOn(item -> item.category().equals("OPEN"))
                .singleElement().extracting(item -> item.count()).isEqualTo(4L);
        assertThat(result.statusDistribution()).filteredOn(item -> item.category().equals("UNKNOWN"))
                .singleElement().extracting(item -> item.count()).isEqualTo(2L);
        assertThat(result.caseAgingDistribution()).extracting(item -> item.count())
                .containsExactly(0L, 4L, 0L, 0L, 2L);
    }

    private static OperationsAnalyticsService service(OperationsAnalyticsReadStore store) {
        return new OperationsAnalyticsService(store, Clock.fixed(NOW, ZoneOffset.UTC));
    }
}
