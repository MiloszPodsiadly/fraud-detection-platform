package com.frauddetection.alert.governance.audit;

import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.annotation.JsonInclude;

import java.time.Instant;
import java.util.EnumMap;
import java.util.Map;

public record GovernanceAdvisoryAnalyticsResponse(
        @JsonProperty("status")
        String status,

        @JsonInclude(JsonInclude.Include.NON_NULL)
        @JsonProperty("reason_code")
        String reason,

        @JsonProperty("window")
        Window window,

        @JsonProperty("totals")
        Totals totals,

        @JsonProperty("decision_distribution")
        Map<GovernanceAuditDecision, Integer> decisionDistribution,

        @JsonProperty("lifecycle_distribution")
        Map<GovernanceAdvisoryLifecycleStatus, Integer> lifecycleDistribution,

        @JsonProperty("review_timeliness")
        ReviewTimeliness reviewTimeliness,

        @JsonInclude(JsonInclude.Include.NON_NULL)
        @JsonProperty("reporting_metadata")
        ReportingMetadata reportingMetadata
) {
    public GovernanceAdvisoryAnalyticsResponse(
            String status,
            String reason,
            Window window,
            Totals totals,
            Map<GovernanceAuditDecision, Integer> decisionDistribution,
            Map<GovernanceAdvisoryLifecycleStatus, Integer> lifecycleDistribution,
            ReviewTimeliness reviewTimeliness
    ) {
        this(status, reason, window, totals, decisionDistribution, lifecycleDistribution, reviewTimeliness, null);
    }

    public static GovernanceAdvisoryAnalyticsResponse empty(String status, Instant from, Instant to, int days) {
        return new GovernanceAdvisoryAnalyticsResponse(
                status,
                null,
                new Window(from, to, days),
                new Totals(0, 0, 0),
                emptyDecisionDistribution(),
                emptyLifecycleDistribution(),
                new ReviewTimeliness("LOW_CONFIDENCE", 0.0, 0.0),
                null
        );
    }

    public GovernanceAdvisoryAnalyticsResponse withReason(String reason) {
        return new GovernanceAdvisoryAnalyticsResponse(
                status,
                reason,
                window,
                totals,
                decisionDistribution,
                lifecycleDistribution,
                reviewTimeliness,
                reportingMetadata
        );
    }

    public GovernanceAdvisoryAnalyticsResponse withReportingMetadata(ReportingMetadata metadata) {
        return new GovernanceAdvisoryAnalyticsResponse(
                status,
                reason,
                window,
                totals,
                decisionDistribution,
                lifecycleDistribution,
                reviewTimeliness,
                metadata
        );
    }

    public static Map<GovernanceAuditDecision, Integer> emptyDecisionDistribution() {
        EnumMap<GovernanceAuditDecision, Integer> distribution = new EnumMap<>(GovernanceAuditDecision.class);
        for (GovernanceAuditDecision decision : GovernanceAuditDecision.values()) {
            distribution.put(decision, 0);
        }
        return distribution;
    }

    public static Map<GovernanceAdvisoryLifecycleStatus, Integer> emptyLifecycleDistribution() {
        EnumMap<GovernanceAdvisoryLifecycleStatus, Integer> distribution = new EnumMap<>(GovernanceAdvisoryLifecycleStatus.class);
        for (GovernanceAdvisoryLifecycleStatus status : GovernanceAdvisoryLifecycleStatus.values()) {
            distribution.put(status, 0);
        }
        return distribution;
    }

    public record Window(
            @JsonProperty("from")
            Instant from,

            @JsonProperty("to")
            Instant to,

            @JsonProperty("days")
            int days
    ) {
    }

    public record Totals(
            @JsonProperty("advisories")
            int advisories,

            @JsonProperty("reviewed")
            int reviewed,

            @JsonProperty("open")
            int open,

            @JsonProperty("resolved")
            int resolved,

            @JsonProperty("unknown")
            int unknown
    ) {
        public Totals(int advisories, int reviewed, int open) {
            this(advisories, reviewed, open, reviewed, 0);
        }
    }

    public record ReviewTimeliness(
            @JsonProperty("status")
            String status,

            @JsonProperty("time_to_first_review_p50_minutes")
            double timeToFirstReviewP50Minutes,

            @JsonProperty("time_to_first_review_p95_minutes")
            double timeToFirstReviewP95Minutes
    ) {
    }

    public record ReportingMetadata(
            @JsonProperty("generated_at")
            Instant generatedAt,

            @JsonProperty("advisory_sample_count")
            int advisorySampleCount,

            @JsonProperty("audit_sample_count")
            int auditSampleCount,

            @JsonProperty("review_timeliness_sample_count")
            int reviewTimelinessSampleCount,

            @JsonProperty("interval_semantics")
            String intervalSemantics,

            @JsonProperty("display_timezone")
            String displayTimezone,

            @JsonProperty("source_freshness")
            String sourceFreshness,

            @JsonProperty("freshness_reason_code")
            String freshnessReasonCode
    ) {
    }
}
