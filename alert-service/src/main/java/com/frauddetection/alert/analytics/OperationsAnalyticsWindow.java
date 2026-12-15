package com.frauddetection.alert.analytics;

import java.time.Duration;
import java.time.Instant;
import java.util.Set;

public record OperationsAnalyticsWindow(Instant from, Instant to, int bucketSeconds) {

    public static final String INTERVAL_SEMANTICS = "UTC_HALF_OPEN";
    public static final String TIMEZONE = "UTC";
    public static final String COMPLETENESS_SEMANTICS = "COMPLETE_CLOSED_BUCKETS_ONLY";
    public static final Duration MAX_RANGE = Duration.ofDays(30);
    public static final int MAX_BUCKETS = 300;
    public static final Set<Integer> SUPPORTED_BUCKET_SECONDS = Set.of(300, 3_600, 21_600, 86_400);

    public OperationsAnalyticsWindow {
        if (from == null || to == null || !from.isBefore(to)) {
            throw new InvalidOperationsAnalyticsWindowException("from must be earlier than to");
        }
        if (!SUPPORTED_BUCKET_SECONDS.contains(bucketSeconds)) {
            throw new InvalidOperationsAnalyticsWindowException("bucketSeconds is not supported");
        }
        Duration range = Duration.between(from, to);
        if (range.compareTo(MAX_RANGE) > 0 || range.getNano() != 0
                || range.getSeconds() % bucketSeconds != 0
                || from.getNano() != 0 || to.getNano() != 0
                || Math.floorMod(from.getEpochSecond(), bucketSeconds) != 0
                || Math.floorMod(to.getEpochSecond(), bucketSeconds) != 0
                || range.getSeconds() / bucketSeconds > MAX_BUCKETS) {
            throw new InvalidOperationsAnalyticsWindowException("window must be UTC bucket-aligned and no longer than 30 days");
        }
    }

    public void requireCompletedBucketsAt(Instant now) {
        if (now == null) {
            throw new IllegalArgumentException("Current time is required to validate analytics completeness");
        }
        long latestCompleteBoundary = Math.floorDiv(now.getEpochSecond(), bucketSeconds) * bucketSeconds;
        if (to.getEpochSecond() > latestCompleteBoundary) {
            throw new InvalidOperationsAnalyticsWindowException("to must not include an open or future bucket");
        }
    }
}
