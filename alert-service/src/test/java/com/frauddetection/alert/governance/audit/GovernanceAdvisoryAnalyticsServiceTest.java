package com.frauddetection.alert.governance.audit;

import com.frauddetection.alert.observability.AlertServiceMetrics;
import com.fasterxml.jackson.annotation.JsonProperty;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.data.domain.Pageable;
import org.springframework.data.mongodb.repository.Meta;
import org.springframework.data.mongodb.repository.Query;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class GovernanceAdvisoryAnalyticsServiceTest {

    private static final Instant NOW = Instant.parse("2026-04-26T12:00:00Z");
    private static final Instant FROM = Instant.parse("2026-04-19T12:00:00Z");

    private final GovernanceAuditRepository auditRepository = mock(GovernanceAuditRepository.class);
    private final GovernanceAdvisoryClient advisoryClient = mock(GovernanceAdvisoryClient.class);
    private final GovernanceAdvisoryLifecycleService lifecycleService = mock(GovernanceAdvisoryLifecycleService.class);
    private final AlertServiceMetrics metrics = mock(AlertServiceMetrics.class);
    private final GovernanceAdvisoryAnalyticsService service = new GovernanceAdvisoryAnalyticsService(
            auditRepository,
            advisoryClient,
            lifecycleService,
            metrics,
            Clock.fixed(NOW, ZoneOffset.UTC),
            10000
    );

    @Test
    void shouldReturnZerosWhenAuditAndAdvisoryWindowAreEmpty() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("AVAILABLE");
        assertThat(response.reason()).isNull();
        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(0, 0, 0));
        assertThat(response.decisionDistribution()).containsEntry(GovernanceAuditDecision.ACKNOWLEDGED, 0);
        assertThat(response.lifecycleDistribution()).containsEntry(GovernanceAdvisoryLifecycleStatus.OPEN, 0);
        assertThat(response.reviewTimeliness().status()).isEqualTo("LOW_CONFIDENCE");
        assertThat(response.reviewTimeliness().timeToFirstReviewP50Minutes()).isZero();
        verify(metrics).recordGovernanceAnalyticsRequest(7);
        verify(metrics).recordGovernanceAnalyticsOutcome(eq("AVAILABLE"), any(Duration.class));
        verify(auditRepository, never()).save(any(GovernanceAuditEventDocument.class));
    }

    @Test
    void shouldComputeDecisionLifecycleAndTimelinessDistributions() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(
                audit("advisory-1", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:10:00Z"),
                audit("advisory-2", GovernanceAuditDecision.NEEDS_FOLLOW_UP, "2026-04-26T00:20:00Z"),
                audit("advisory-2", GovernanceAuditDecision.DISMISSED_AS_NOISE, "2026-04-26T00:30:00Z")
        ));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 3, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z"),
                        advisory("advisory-2", "2026-04-26T00:00:00Z"),
                        advisory("advisory-3", "2026-04-26T00:00:00Z")
                )));
        when(lifecycleService.lifecycleStatus("advisory-1")).thenReturn(GovernanceAdvisoryLifecycleStatus.ACKNOWLEDGED);
        when(lifecycleService.lifecycleStatus("advisory-2")).thenReturn(GovernanceAdvisoryLifecycleStatus.DISMISSED_AS_NOISE);
        when(lifecycleService.lifecycleStatus("advisory-3")).thenReturn(GovernanceAdvisoryLifecycleStatus.OPEN);

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(3, 2, 1));
        assertThat(response.decisionDistribution())
                .containsEntry(GovernanceAuditDecision.ACKNOWLEDGED, 1)
                .containsEntry(GovernanceAuditDecision.NEEDS_FOLLOW_UP, 0)
                .containsEntry(GovernanceAuditDecision.DISMISSED_AS_NOISE, 1);
        assertThat(response.lifecycleDistribution())
                .containsEntry(GovernanceAdvisoryLifecycleStatus.OPEN, 1)
                .containsEntry(GovernanceAdvisoryLifecycleStatus.ACKNOWLEDGED, 1)
                .containsEntry(GovernanceAdvisoryLifecycleStatus.DISMISSED_AS_NOISE, 1);
        assertThat(response.reviewTimeliness().status()).isEqualTo("LOW_CONFIDENCE");
        assertThat(response.reviewTimeliness().timeToFirstReviewP50Minutes()).isZero();
        assertThat(response.reviewTimeliness().timeToFirstReviewP95Minutes()).isZero();
    }

    @Test
    void shouldFilterAdvisoriesToBoundedWindow() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 3, 200, List.of(
                        advisory("old-advisory", "2026-04-01T00:00:00Z"),
                        advisory("current-advisory", "2026-04-25T00:00:00Z"),
                        advisory("at-exclusive-window-end", "2026-04-26T12:00:00Z")
                )));
        when(lifecycleService.lifecycleStatus("current-advisory")).thenReturn(GovernanceAdvisoryLifecycleStatus.OPEN);

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(1, 0, 1));
    }

    @Test
    void shouldUseUtcHalfOpenIntervalAcrossDaylightSavingTransition() {
        Instant dstTransitionWindowEnd = Instant.parse("2026-10-25T12:00:00Z");
        Instant dstTransitionWindowStart = dstTransitionWindowEnd.minus(Duration.ofDays(1));
        GovernanceAdvisoryAnalyticsService dstService = new GovernanceAdvisoryAnalyticsService(
                auditRepository,
                advisoryClient,
                lifecycleService,
                metrics,
                Clock.fixed(dstTransitionWindowEnd, ZoneOffset.UTC),
                10_000
        );
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(dstTransitionWindowStart), eq(dstTransitionWindowEnd), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 2, 200, List.of(
                        advisory("at-inclusive-start", "2026-10-24T14:00:00+02:00"),
                        advisory("at-exclusive-end", "2026-10-25T13:00:00+01:00")
                )));

        GovernanceAdvisoryAnalyticsResponse response = dstService.analytics(1);

        assertThat(response.window().from()).isEqualTo(dstTransitionWindowStart);
        assertThat(response.window().to()).isEqualTo(dstTransitionWindowEnd);
        assertThat(Duration.between(response.window().from(), response.window().to())).isEqualTo(Duration.ofDays(1));
        assertThat(response.totals().advisories()).isEqualTo(1);
        assertThat(response.reportingMetadata().displayTimezone()).isEqualTo("UTC");
    }

    @Test
    void shouldMarkAdvisoryAnalyticsPartialWhenSourceSampleReachesItsLimit() {
        List<GovernanceAdvisoryEvent> advisories = java.util.stream.IntStream.range(0, 100)
                .mapToObj(index -> advisory("advisory-" + index, "2026-04-25T00:00:00Z"))
                .toList();
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 100, 200, advisories));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("ADVISORY_RESULT_LIMIT_REACHED");
        assertThat(response.totals().advisories()).isEqualTo(100);
        assertThat(response.lifecycleDistribution().values().stream().mapToInt(Integer::intValue).sum())
                .isEqualTo(response.totals().advisories());
    }

    @Test
    void shouldPreservePartialStatusFromAdvisorySource() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("PARTIAL", "MEMORY_FALLBACK", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-25T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("MEMORY_FALLBACK");
        assertThat(response.totals().advisories()).isEqualTo(1);
    }

    @Test
    void shouldReturnPartialWhenAuditStorageIsUnavailable() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class)))
                .thenThrow(new DataAccessResourceFailureException("mongo down"));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-25T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("AUDIT_UNAVAILABLE");
        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(1, 0, 0, 0, 1));
        assertThat(response.lifecycleDistribution())
                .containsEntry(GovernanceAdvisoryLifecycleStatus.OPEN, 0)
                .containsEntry(GovernanceAdvisoryLifecycleStatus.UNKNOWN, 1);
    }

    @Test
    void shouldMapAuditQueryTimeoutToPartialWithoutLeakingDatabaseDetails() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM), eq(NOW), any(Pageable.class)))
                .thenThrow(new QueryTimeoutException("mongo query exceeded maxTimeMS"));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-25T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("AUDIT_UNAVAILABLE");
        assertThat(response.totals().unknown()).isEqualTo(1);
        assertThat(response.reason()).doesNotContain("mongo", "maxTimeMS");
    }

    @Test
    void shouldReturnPartialWhenAdvisoryProjectionIsUnavailable() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(
                audit("advisory-1", GovernanceAuditDecision.NEEDS_FOLLOW_UP, "2026-04-26T00:10:00Z")
        ));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenThrow(new GovernanceAdvisoryLookupUnavailableException());

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("ADVISORY_UNAVAILABLE");
        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(0, 0, 0));
        assertThat(response.lifecycleDistribution()).containsEntry(GovernanceAdvisoryLifecycleStatus.NEEDS_FOLLOW_UP, 0);
    }

    @Test
    void shouldSafelyFallbackForCorruptedAuditDecision() {
        GovernanceAuditEventDocument corrupted = audit("advisory-1", null, "2026-04-26T00:10:00Z");
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(corrupted));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.decisionDistribution().values()).allMatch(count -> count == 0);
        assertThat(response.lifecycleDistribution())
                .containsEntry(GovernanceAdvisoryLifecycleStatus.OPEN, 0)
                .containsEntry(GovernanceAdvisoryLifecycleStatus.UNKNOWN, 1);
    }

    @Test
    void shouldReturnUnavailableWhenAuditAndAdvisoryReadsFail() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class)))
                .thenThrow(new DataAccessResourceFailureException("mongo down"));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenThrow(new GovernanceAdvisoryLookupUnavailableException());

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.status()).isEqualTo("UNAVAILABLE");
        assertThat(response.reason()).isEqualTo("AUDIT_UNAVAILABLE");
        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(0, 0, 0));
    }

    @Test
    void shouldNotDependOnScoringPath() {
        assertThat(GovernanceAdvisoryAnalyticsService.class.getDeclaredFields())
                .extracting(field -> field.getType().getName())
                .noneMatch(typeName -> typeName.toLowerCase().contains("scoring"));
    }

    @Test
    void shouldIgnoreAuditOnlyAdvisoriesForConsistentPopulation() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(
                audit("advisory-1", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:10:00Z"),
                audit("audit-only", GovernanceAuditDecision.NEEDS_FOLLOW_UP, "2026-04-26T00:20:00Z")
        ));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z")
                )));
        when(lifecycleService.lifecycleStatus("advisory-1")).thenReturn(GovernanceAdvisoryLifecycleStatus.ACKNOWLEDGED);

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(1, 1, 0));
        assertThat(response.decisionDistribution())
                .containsEntry(GovernanceAuditDecision.ACKNOWLEDGED, 1)
                .containsEntry(GovernanceAuditDecision.NEEDS_FOLLOW_UP, 0);
        assertThat(response.lifecycleDistribution().values().stream().mapToInt(Integer::intValue).sum()).isEqualTo(1);
    }

    @Test
    void shouldReturnAvailableTimelinessOnlyWithEnoughValidSamples() {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(
                audit("advisory-1", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:10:00Z"),
                audit("advisory-2", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:20:00Z"),
                audit("advisory-3", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:30:00Z"),
                audit("advisory-4", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:40:00Z"),
                audit("advisory-5", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:50:00Z"),
                audit("negative-duration", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-25T23:50:00Z")
        ));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 6, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z"),
                        advisory("advisory-2", "2026-04-26T00:00:00Z"),
                        advisory("advisory-3", "2026-04-26T00:00:00Z"),
                        advisory("advisory-4", "2026-04-26T00:00:00Z"),
                        advisory("advisory-5", "2026-04-26T00:00:00Z"),
                        advisory("negative-duration", "2026-04-26T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(response.reviewTimeliness().status()).isEqualTo("AVAILABLE");
        assertThat(response.reviewTimeliness().timeToFirstReviewP50Minutes()).isEqualTo(30.0);
        assertThat(response.reviewTimeliness().timeToFirstReviewP95Minutes()).isEqualTo(50.0);
    }

    @Test
    void shouldReturnPartialWhenAuditScanLimitIsExceeded() {
        GovernanceAdvisoryAnalyticsService limitedService = new GovernanceAdvisoryAnalyticsService(
                auditRepository,
                advisoryClient,
                lifecycleService,
                metrics,
                Clock.fixed(NOW, ZoneOffset.UTC),
                1
        );
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of(
                audit("advisory-1", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:10:00Z"),
                audit("advisory-2", GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:20:00Z")
        ));
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z")
                )));

        GovernanceAdvisoryAnalyticsResponse response = limitedService.analytics(7);

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("AUDIT_LIMIT_EXCEEDED");
        assertThat(response.totals()).isEqualTo(new GovernanceAdvisoryAnalyticsResponse.Totals(1, 0, 0, 0, 1));
        assertThat(response.lifecycleDistribution()).containsEntry(GovernanceAdvisoryLifecycleStatus.UNKNOWN, 1);
    }

    @Test
    void shouldSerializeStrictAnalyticsContract() throws Exception {
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 1, 200, List.of(
                        advisory("advisory-1", "2026-04-26T00:00:00Z")
                )));
        when(lifecycleService.lifecycleStatus("advisory-1")).thenReturn(GovernanceAdvisoryLifecycleStatus.OPEN);

        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);

        assertThat(jsonPropertyNames(GovernanceAdvisoryAnalyticsResponse.class)).containsExactlyInAnyOrder(
                "status",
                "reason_code",
                "window",
                "totals",
                "decision_distribution",
                "lifecycle_distribution",
                "review_timeliness",
                "reporting_metadata"
        );
        assertThat(jsonPropertyNames(GovernanceAdvisoryAnalyticsResponse.Totals.class))
                .containsExactlyInAnyOrder("advisories", "reviewed", "open", "resolved", "unknown");
        assertThat(jsonPropertyNames(GovernanceAdvisoryAnalyticsResponse.ReviewTimeliness.class))
                .containsExactlyInAnyOrder(
                "status",
                "time_to_first_review_p50_minutes",
                "time_to_first_review_p95_minutes"
        );
        assertThat(jsonPropertyNames(GovernanceAdvisoryAnalyticsResponse.ReportingMetadata.class))
                .containsExactlyInAnyOrder(
                        "generated_at",
                        "advisory_sample_count",
                        "audit_sample_count",
                        "review_timeliness_sample_count",
                        "interval_semantics",
                        "display_timezone",
                        "source_freshness",
                        "freshness_reason_code"
                );
        assertThat(response.reportingMetadata()).isNotNull();
        assertThat(response.reportingMetadata().generatedAt()).isEqualTo(NOW);
        assertThat(response.reportingMetadata().advisorySampleCount()).isEqualTo(1);
        assertThat(response.reportingMetadata().intervalSemantics()).isEqualTo("UTC_HALF_OPEN");
        assertThat(response.reportingMetadata().displayTimezone()).isEqualTo("UTC");
        assertThat(response.reportingMetadata().sourceFreshness()).isEqualTo("UNKNOWN");
        assertThat(response.reportingMetadata().freshnessReasonCode()).isEqualTo("SOURCE_WATERMARK_NOT_REPORTED");
        assertThat(response.lifecycleDistribution().values().stream().mapToInt(Integer::intValue).sum())
                .isEqualTo(response.totals().advisories());
        assertThat(response.totals().advisories()).isGreaterThanOrEqualTo(0);
        assertThat(response.totals().reviewed()).isGreaterThanOrEqualTo(0);
        assertThat(response.totals().open()).isGreaterThanOrEqualTo(0);
    }

    @Test
    void shouldNotExposeAutomationDependencies() {
        assertThat(Arrays.stream(GovernanceAdvisoryAnalyticsService.class.getDeclaredFields())
                .map(field -> field.getType().getName().toLowerCase())
                .toList())
                .noneMatch(typeName -> typeName.contains("retrain"))
                .noneMatch(typeName -> typeName.contains("scoring"))
                .noneMatch(typeName -> typeName.contains("frauddecision"));
    }

    @Test
    void shouldUseBoundedAuditPageAndRemainReadOnly() {
        GovernanceAdvisoryAnalyticsService limitedService = new GovernanceAdvisoryAnalyticsService(
                auditRepository,
                advisoryClient,
                lifecycleService,
                metrics,
                Clock.fixed(NOW, ZoneOffset.UTC),
                25
        );
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));

        limitedService.analytics(7);

        verify(auditRepository).findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM),
                eq(NOW),
                org.mockito.ArgumentMatchers.argThat(pageable -> pageable.getPageSize() == 26)
        );
        verify(auditRepository, never()).save(any(GovernanceAuditEventDocument.class));
    }

    @Test
    void shouldClampConfiguredAuditLimitToTheHardMaximum() throws Exception {
        GovernanceAdvisoryAnalyticsService oversizedConfiguration = new GovernanceAdvisoryAnalyticsService(
                auditRepository,
                advisoryClient,
                lifecycleService,
                metrics,
                Clock.fixed(NOW, ZoneOffset.UTC),
                50_000
        );
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(List.of());
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));

        oversizedConfiguration.analytics(7);

        verify(auditRepository).findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM),
                eq(NOW),
                org.mockito.ArgumentMatchers.argThat(pageable -> pageable.getPageSize() == 10_001)
        );
        var analyticsQuery = GovernanceAuditRepository.class.getMethod(
                "findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc",
                Instant.class,
                Instant.class,
                Pageable.class
        );
        assertThat(analyticsQuery.getAnnotation(Meta.class).maxExecutionTimeMs()).isEqualTo(5_000);
        assertThat(analyticsQuery.getAnnotation(Query.class).fields())
                .contains("advisory_event_id", "created_at", "decision")
                .doesNotContain("note", "actor_id", "actor_display_name");
    }

    @Test
    void shouldRejectAnAnalyticsReadWhenTheConcurrencyBudgetIsFull() throws Exception {
        CountDownLatch auditReadStarted = new CountDownLatch(1);
        CountDownLatch releaseAuditRead = new CountDownLatch(1);
        GovernanceAdvisoryAnalyticsService singlePermitService = new GovernanceAdvisoryAnalyticsService(
                auditRepository,
                advisoryClient,
                lifecycleService,
                metrics,
                Clock.fixed(NOW, ZoneOffset.UTC),
                10_000,
                1
        );
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(
                eq(FROM), eq(NOW), any(Pageable.class))).thenAnswer(invocation -> {
            auditReadStarted.countDown();
            if (!releaseAuditRead.await(5, TimeUnit.SECONDS)) {
                throw new IllegalStateException("Test did not release the bounded audit read");
            }
            return List.of();
        });
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 0, 200, List.of()));

        ExecutorService executor = Executors.newSingleThreadExecutor();
        try {
            Future<GovernanceAdvisoryAnalyticsResponse> activeRead = executor.submit(
                    () -> singlePermitService.analytics(7)
            );
            assertThat(auditReadStarted.await(5, TimeUnit.SECONDS)).isTrue();

            GovernanceAdvisoryAnalyticsResponse rejectedRead = singlePermitService.analytics(7);

            assertThat(rejectedRead.status()).isEqualTo("UNAVAILABLE");
            assertThat(rejectedRead.reason()).isEqualTo("ANALYTICS_CONCURRENCY_LIMIT");
            assertThat(rejectedRead.reportingMetadata().generatedAt()).isEqualTo(NOW);

            releaseAuditRead.countDown();
            assertThat(activeRead.get(5, TimeUnit.SECONDS).status()).isEqualTo("AVAILABLE");
        } finally {
            releaseAuditRead.countDown();
            executor.shutdownNow();
        }
    }

    @Test
    void shouldStayWithinPerformanceEnvelopeForBoundedDataset() {
        List<GovernanceAuditEventDocument> audits = java.util.stream.IntStream.range(0, 100)
                .mapToObj(index -> audit("advisory-" + index, GovernanceAuditDecision.ACKNOWLEDGED, "2026-04-26T00:10:00Z"))
                .toList();
        List<GovernanceAdvisoryEvent> advisories = java.util.stream.IntStream.range(0, 100)
                .mapToObj(index -> advisory("advisory-" + index, "2026-04-26T00:00:00Z"))
                .toList();
        when(auditRepository.findByCreatedAtGreaterThanEqualAndCreatedAtLessThanOrderByCreatedAtAsc(eq(FROM), eq(NOW), any(Pageable.class))).thenReturn(audits);
        when(advisoryClient.listAdvisories(new GovernanceAdvisoryQuery(null, null, 100)))
                .thenReturn(new GovernanceAdvisoryListResponse("AVAILABLE", 100, 200, advisories));
        for (GovernanceAdvisoryEvent advisory : advisories) {
            when(lifecycleService.lifecycleStatus(advisory.eventId())).thenReturn(GovernanceAdvisoryLifecycleStatus.ACKNOWLEDGED);
        }

        long started = System.nanoTime();
        GovernanceAdvisoryAnalyticsResponse response = service.analytics(7);
        long elapsedMillis = Duration.ofNanos(System.nanoTime() - started).toMillis();

        assertThat(response.status()).isEqualTo("PARTIAL");
        assertThat(response.reason()).isEqualTo("ADVISORY_RESULT_LIMIT_REACHED");
        assertThat(response.totals().advisories()).isEqualTo(100);
        assertThat(elapsedMillis).isLessThan(200);
    }

    private GovernanceAuditEventDocument audit(String advisoryEventId, GovernanceAuditDecision decision, String createdAt) {
        GovernanceAuditEventDocument document = new GovernanceAuditEventDocument();
        document.setAuditId(advisoryEventId + "-" + createdAt);
        document.setAdvisoryEventId(advisoryEventId);
        document.setDecision(decision);
        document.setCreatedAt(Instant.parse(createdAt));
        return document;
    }

    private GovernanceAdvisoryEvent advisory(String eventId, String createdAt) {
        return new GovernanceAdvisoryEvent(
                eventId,
                "GOVERNANCE_DRIFT_ADVISORY",
                "HIGH",
                "DRIFT",
                "HIGH",
                "SUFFICIENT_DATA",
                "python-logistic-fraud-model",
                "2026-04-21.trained.v1",
                Map.of("current_model_version", "2026-04-21.trained.v1"),
                List.of("KEEP_SCORING_UNCHANGED"),
                "score p95 increased compared to reference profile",
                createdAt,
                null
        );
    }

    private List<String> jsonPropertyNames(Class<? extends Record> recordType) {
        return Arrays.stream(recordType.getRecordComponents())
                .map(component -> component.getAccessor().getAnnotation(JsonProperty.class))
                .map(JsonProperty::value)
                .toList();
    }
}
